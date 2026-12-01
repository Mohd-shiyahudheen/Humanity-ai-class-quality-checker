// Runs the real pipeline on synthetic fixtures. Needs ffmpeg and `npm run fixtures`,
// so it runs inside the dev Docker image and is skipped elsewhere.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { inputPath, prepareJobDir, runJob } from "../src/jobs/runner.js";
import { JobStore } from "../src/jobs/store.js";
import type { Report } from "../src/schemas.js";

const FIX = path.join(import.meta.dirname, "..", ".fixtures");
const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return existsSync(path.join(FIX, "class_good.mp4"));
  } catch {
    return false;
  }
})();

const cfg = { ...loadConfig({}), runtimeDir: mkdtempSync(path.join(tmpdir(), "cq-runtime-")) };

async function assess(fixture: string): Promise<Report> {
  const store = new JobStore(60_000);
  const id = store.start("receiving")!;
  await prepareJobDir(cfg, id);
  copyFileSync(path.join(FIX, fixture), inputPath(cfg, id));
  await runJob(id, { kind: "upload" }, store, cfg);
  const job = store.get(id)!;
  expect(job.error, `${fixture}: ${job.error?.code}`).toBeUndefined();
  expect(readdirSync(cfg.runtimeDir)).toEqual([]); // job folder deleted
  return job.result!;
}

describe.skipIf(!hasFfmpeg)("pipeline on synthetic recordings", () => {
  it("labels both synthetic classes and measures them differently", async () => {
    const good = await assess("class_good.mp4");
    const poor = await assess("class_poor.mp4");
    expect(good.verdict.kind).toBe("label");
    expect(poor.verdict.kind).toBe("label");
    expect(good.measuredNotScored).not.toEqual(poor.measuredNotScored);
    expect(good.timeline).not.toEqual(poor.timeline);
    // Screen signals: the good fixture changes slides, the poor one is a still grey frame.
    const changes = (r: Report) => r.measuredNotScored.find((m) => m.name.startsWith("Screen changes"))?.value;
    expect(changes(good)).not.toBe(changes(poor));
    expect(changes(poor)).toMatch(/^0%/);
  }, 120_000);

  it("gives the same label to a quieter copy of the same class", async () => {
    const a = await assess("class_good.mp4");
    const b = await assess("class_good_quiet.mp4");
    expect(b.verdict).toEqual(a.verdict);
  }, 120_000);

  it("is repeatable", async () => {
    const a = await assess("class_poor.mp4");
    const b = await assess("class_poor.mp4");
    expect(b.verdict).toEqual(a.verdict);
    expect(b.dimensions).toEqual(a.dimensions);
  }, 120_000);

  it.each([
    ["silent.mp4", /silent/i],
    ["no_speech.mp4", /no sound|no teaching|silent/i],
    ["too_short.mp4", /at least/i],
    ["corrupt.mp4", /could not be read/i],
    ["video_no_audio.mp4", /no audio/i],
  ])("returns Cannot assess for %s", async (fixture, reason) => {
    const r = await assess(fixture);
    expect(r.verdict.kind).toBe("cannot_assess");
    if (r.verdict.kind === "cannot_assess") expect(r.verdict.reason).toMatch(reason);
  }, 60_000);

  it("handles audio-only input and discloses the missing screen signal", async () => {
    const r = await assess("audio_only.m4a");
    expect(r.verdict.kind).toBe("label");
    expect(r.media.hasVideo).toBe(false);
    expect(r.coverage.find((c) => c.signal === "Screen changes")?.status).toBe("not_assessed");
    expect(r.coverage.find((c) => c.signal === "Transcript")?.note).toMatch(/switched off/);
  }, 60_000);

  it("every displayed observation carries a measured value", async () => {
    const r = await assess("class_good.mp4");
    for (const o of [...r.strengths, ...r.improvements, ...r.dimensions.flatMap((d) => d.evidence)]) {
      expect(o.measure.trim()).not.toBe("");
    }
  }, 60_000);
});
