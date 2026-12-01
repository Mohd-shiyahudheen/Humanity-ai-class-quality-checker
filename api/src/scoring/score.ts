import type { Rubric } from "../config.js";
import type { DimensionResult, Label, Observation } from "../schemas.js";

export interface DimensionInput {
  score: number | null;
  evidence: Observation[];
  missingReason?: string;
}

export interface ScoreResult {
  score: number;
  label: Label;
  dimensions: DimensionResult[];
  /** Share of total rubric weight that had a measured score (0-1). */
  weightCoverage: number;
}

export function labelFor(score: number, bands: Rubric["bands"]): Label {
  if (score >= bands.Excellent) return "Excellent";
  if (score >= bands.Good) return "Good";
  if (score >= bands.Average) return "Average";
  return "Poor";
}

/**
 * Deterministic: combine dimension scores with the rubric weights. Missing dimensions
 * are dropped and the remaining weights are scaled up to sum to 1. The model never picks
 * the label; this function does.
 */
export function combine(inputs: Record<string, DimensionInput>, rubric: Rubric): ScoreResult {
  const entries = Object.entries(rubric.dimensions);
  const totalWeight = entries.reduce((s, [, d]) => s + d.weight, 0);
  const presentWeight = entries.reduce((s, [k, d]) => (inputs[k]?.score != null ? s + d.weight : s), 0);

  const dimensions: DimensionResult[] = entries.map(([key, d]) => {
    const input = inputs[key];
    const score = input?.score ?? null;
    return {
      key,
      label: d.label,
      score: score === null ? null : Math.round(score),
      weight: d.weight,
      appliedWeight: score === null || presentWeight === 0 ? 0 : round3(d.weight / presentWeight),
      evidence: input?.evidence ?? [],
      missingReason: score === null ? (input?.missingReason ?? "Not measured.") : undefined,
    };
  });

  const raw = dimensions.reduce((s, d) => s + (d.score ?? 0) * d.appliedWeight, 0);
  const score = Math.round(raw);
  return {
    score,
    label: labelFor(score, rubric.bands),
    dimensions,
    weightCoverage: totalWeight > 0 ? presentWeight / totalWeight : 0,
  };
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;
