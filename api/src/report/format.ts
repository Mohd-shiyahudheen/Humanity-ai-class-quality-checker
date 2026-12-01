/** 754.2 -> "12:34", 3723 -> "1:02:03" */
export function ts(sec: number) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const db = (x: number) => `${x.toFixed(1)} dB`;
export const mins = (sec: number) => `${(sec / 60).toFixed(1)} min`;
