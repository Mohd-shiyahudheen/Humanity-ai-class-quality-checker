import type { Label } from "./schemas";

/** 754 -> "12:34", 3723 -> "1:02:03" */
export function fmt(sec: number) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

export const BAND_COLOR: Record<Label, string> = {
  Poor: "var(--color-poor)",
  Average: "var(--color-average)",
  Good: "var(--color-good)",
  Excellent: "var(--color-excellent)",
};
