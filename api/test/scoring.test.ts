import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { combine, labelFor } from "../src/scoring/score.js";
import { analyseSound, deliveryScore } from "../src/signals/sound.js";

const cfg = loadConfig({});

describe("scoring", () => {
  it("maps scores to bands from the rubric config", () => {
    expect(labelFor(90, cfg.rubric.bands)).toBe("Excellent");
    expect(labelFor(cfg.rubric.bands.Good, cfg.rubric.bands)).toBe("Good");
    expect(labelFor(50, cfg.rubric.bands)).toBe("Average");
    expect(labelFor(10, cfg.rubric.bands)).toBe("Poor");
  });

  it("is deterministic and reweights missing dimensions", () => {
    const inputs = {
      participation: { score: 80, evidence: [] },
      delivery_conditions: { score: 40, evidence: [] },
    };
    const a = combine(inputs, cfg.rubric);
    const b = combine(structuredClone(inputs), cfg.rubric);
    expect(a).toEqual(b);
    // 0.25 and 0.10 rescale to 0.714 and 0.286
    expect(a.score).toBe(Math.round(80 * 0.714 + 40 * 0.286));
    expect(a.weightCoverage).toBeCloseTo(0.35);
    expect(a.dimensions.find((d) => d.key === "visual_aids")?.score).toBeNull();
  });
});

describe("sound signals", () => {
  // 1 s windows: speech at -20 dB, pauses at -60 dB, one long gap of 30 s.
  const rms = [...Array(60).fill(-20), ...Array(30).fill(-60), ...Array(60).fill(-20), ...Array(5).fill(-60)];
  const peak = rms.map((v) => v + 10);

  it("measures activity, gaps and SNR", () => {
    const s = analyseSound(rms, peak, 1, cfg.rubric.sound);
    expect(s.activeShare).toBeCloseTo(120 / 155);
    expect(s.longGaps).toEqual([{ startSec: 60, durationSec: 30 }]);
    expect(s.snrDb).toBeCloseTo(40);
    expect(s.digitalSilence).toBe(false);
  });

  it("does not change with overall loudness", () => {
    const loud = analyseSound(rms, peak, 1, cfg.rubric.sound);
    const quiet = analyseSound(rms.map((v) => v - 12), peak.map((v) => v - 12), 1, cfg.rubric.sound);
    expect(quiet.activeShare).toBe(loud.activeShare);
    expect(quiet.snrDb).toBe(loud.snrDb);
    expect(deliveryScore(quiet)).toBe(deliveryScore(loud));
  });

  it("flags digital silence", () => {
    expect(analyseSound(Array(100).fill(-Infinity), Array(100).fill(-Infinity), 1, cfg.rubric.sound).digitalSilence).toBe(true);
  });
});
