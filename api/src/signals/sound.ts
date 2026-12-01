import type { Rubric } from "../config.js";

export interface Gap {
  startSec: number;
  durationSec: number;
}

export interface SoundSignals {
  windows: number;
  /** Share of windows with sound clearly above the noise floor (speech or other sound). */
  activeShare: number;
  noiseFloorDb: number;
  /** Median active level minus noise floor: a loudness-independent audibility estimate. */
  snrDb: number;
  clippedShare: number;
  /** Standard deviation of active-window level in dB. Report-only. */
  levelVariationDb: number;
  longGaps: Gap[];
  longGapShare: number;
  digitalSilence: boolean;
}

const SILENT_DB = -120;

function percentile(sorted: number[], p: number) {
  if (sorted.length === 0) return SILENT_DB;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[i] ?? SILENT_DB;
}

/**
 * Turn per-window levels into sound signals. The speech threshold is relative to the
 * recording's own noise floor, so absolute loudness never changes the result.
 */
export function analyseSound(rmsDb: number[], peakDb: number[], windowSec: number, cfg: Rubric["sound"]): SoundSignals {
  const rms = rmsDb.map((v) => (Number.isFinite(v) ? Math.max(v, SILENT_DB) : SILENT_DB));
  const sorted = [...rms].sort((a, b) => a - b);
  const loudest = sorted[sorted.length - 1] ?? SILENT_DB;
  const noiseFloorDb = percentile(sorted, 0.1);
  const threshold = Math.max(noiseFloorDb + cfg.speechMarginDb, cfg.speechFloorDb);
  const active = rms.map((v) => v > threshold);
  const activeLevels = rms.filter((_, i) => active[i]).sort((a, b) => a - b);

  const longGaps: Gap[] = [];
  let runStart = -1;
  for (let i = 0; i <= active.length; i++) {
    const quiet = i < active.length && !active[i];
    if (quiet && runStart < 0) runStart = i;
    if (!quiet && runStart >= 0) {
      const durationSec = (i - runStart) * windowSec;
      if (durationSec >= cfg.longGapSec) longGaps.push({ startSec: runStart * windowSec, durationSec });
      runStart = -1;
    }
  }

  const mean = activeLevels.reduce((s, v) => s + v, 0) / Math.max(1, activeLevels.length);
  const variance = activeLevels.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, activeLevels.length);
  const clipped = peakDb.filter((p) => Number.isFinite(p) && p >= cfg.clipPeakDb).length;
  const n = Math.max(1, rms.length);

  return {
    windows: rms.length,
    activeShare: activeLevels.length / n,
    noiseFloorDb,
    snrDb: activeLevels.length ? percentile(activeLevels, 0.5) - noiseFloorDb : 0,
    clippedShare: clipped / Math.max(1, peakDb.length),
    levelVariationDb: Math.sqrt(variance),
    longGaps,
    longGapShare: longGaps.reduce((s, g) => s + g.durationSec, 0) / (n * windowSec),
    digitalSilence: loudest < -60,
  };
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * Delivery conditions, 0-100: can a child hear the class clearly? Uses only relative
 * measures (signal-to-noise and clipping), never absolute loudness.
 */
export function deliveryScore(s: SoundSignals) {
  const snrPart = clamp01((s.snrDb - 6) / (24 - 6));
  const clipPart = 1 - clamp01((s.clippedShare - 0.005) / (0.05 - 0.005));
  return Math.round(100 * (0.7 * snrPart + 0.3 * clipPart));
}
