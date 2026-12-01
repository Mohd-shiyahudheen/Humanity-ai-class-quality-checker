/**
 * Logs hold job IDs, stages, timings and error codes only. Never pass file names,
 * URLs, transcript text or model output here.
 */
type Field = string | number | boolean | undefined;

export function log(event: string, fields: Record<string, Field> = {}) {
  const parts = Object.entries(fields)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${v}`);
  console.log(`[${new Date().toISOString()}] ${event} ${parts.join(" ")}`.trim());
}
