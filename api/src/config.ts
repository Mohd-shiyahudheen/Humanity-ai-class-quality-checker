import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

const RubricSchema = z.object({
  version: z.string(),
  calibrated: z.boolean(),
  bands: z.object({ Excellent: z.number(), Good: z.number(), Average: z.number() }),
  dimensions: z.record(z.string(), z.object({ label: z.string(), weight: z.number().min(0) })),
  sound: z.object({
    windowSec: z.number().positive(),
    speechMarginDb: z.number(),
    speechFloorDb: z.number(),
    longGapSec: z.number().positive(),
    clipPeakDb: z.number(),
  }),
  limits: z.object({ minDurationSec: z.number(), minSpeechShare: z.number() }),
});
export type Rubric = z.infer<typeof RubricSchema>;

const bool = (v: string | undefined, fallback: boolean) =>
  v === undefined ? fallback : ["1", "true", "yes"].includes(v.toLowerCase());

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v !== undefined && Number.isFinite(n) && n > 0 ? n : fallback;
};

export function loadConfig(rawEnv: NodeJS.ProcessEnv = process.env) {
  // Trim values: .env files saved on Windows can leave a trailing \r on each value.
  const env = Object.fromEntries(Object.entries(rawEnv).map(([k, v]) => [k, v?.trim()])) as NodeJS.ProcessEnv;
  // src/ and dist/ both sit one level below api/, so this path works in both.
  const rubricPath = path.join(import.meta.dirname, "..", "config", "rubric.json");
  const rubric = RubricSchema.parse(JSON.parse(readFileSync(rubricPath, "utf8")));
  return {
    port: num(env.PORT, 8080),
    accessCode: env.APP_ACCESS_CODE ?? "",
    allowedOrigins: (env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    runtimeDir: path.resolve(env.RUNTIME_DIR ?? path.join(process.cwd(), "runtime")),
    maxUploadBytes: num(env.MAX_UPLOAD_MB, 500) * 1024 * 1024,
    maxDurationSec: num(env.MAX_DURATION_MIN, 90) * 60,
    resultTtlMs: num(env.RESULT_TTL_MIN, 30) * 60_000,
    allowCloudAi: bool(env.ALLOW_CLOUD_AI, false),
    allowCloudVision: bool(env.ALLOW_CLOUD_VISION, false),
    groqApiKey: env.GROQ_API_KEY ?? "",
    rubric,
  };
}
export type Config = ReturnType<typeof loadConfig>;
