import { openAsBlob } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { log } from "../log.js";

const BASE = "https://api.groq.com/openai/v1";
export const MODELS = {
  transcribe: "whisper-large-v3",
  roles: "openai/gpt-oss-20b",
  rubric: "openai/gpt-oss-120b",
  vision: "qwen/qwen3.8-27b",
} as const;

export class AiError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

const SegmentSchema = z.object({
  start: z.number(),
  end: z.number(),
  text: z.string(),
  avg_logprob: z.number().optional(),
  no_speech_prob: z.number().optional(),
  compression_ratio: z.number().optional(),
});
const TranscriptionSchema = z.object({
  language: z.string().optional(),
  duration: z.number().optional(),
  segments: z.array(SegmentSchema).default([]),
});
export type WhisperSegment = z.infer<typeof SegmentSchema>;
export type Transcription = z.infer<typeof TranscriptionSchema>;

/** Parse Groq's reset formats: "7.66s", "2m59.56s", "1h2m". */
export function parseReset(v: string | null): number | null {
  if (!v) return null;
  const n = Number(v);
  if (Number.isFinite(n)) return n;
  const m = /^(?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?(?:([\d.]+)ms)?$/.exec(v.trim());
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) + Number(m[4] ?? 0) / 1000;
}

/**
 * Minimal Groq client on built-in fetch. Retries 429 using the server's retry-after
 * header and reports each wait so the UI can show it. Never logs request or response bodies.
 */
export class GroqClient {
  constructor(
    private apiKey: string,
    private onWait: (seconds: number) => void = () => {},
    private jobId = "",
  ) {}

  private async request(pathname: string, init: () => RequestInit): Promise<unknown> {
    for (let attempt = 0; attempt < 8; attempt++) {
      let res: Response;
      try {
        const base = init();
        res = await fetch(BASE + pathname, {
          ...base,
          headers: { authorization: `Bearer ${this.apiKey}`, ...(base.headers as Record<string, string>) },
          signal: AbortSignal.timeout(180_000),
        });
      } catch {
        if (attempt >= 2) throw new AiError("AI_NETWORK");
        await sleep(2000 * (attempt + 1));
        continue;
      }
      if (res.ok) return res.json();
      await res.body?.cancel();
      if (res.status === 429) {
        const wait = parseReset(res.headers.get("retry-after")) ?? parseReset(res.headers.get("x-ratelimit-reset-tokens")) ?? 10;
        // Daily limits can need hours; give up rather than hold the job.
        if (wait > 300) throw new AiError("AI_DAILY_LIMIT");
        log("ai_rate_limited", { job: this.jobId, endpoint: pathname, waitSec: Math.ceil(wait) });
        this.onWait(Math.ceil(wait) + 1);
        await sleep((wait + 1) * 1000);
        this.onWait(0);
        continue;
      }
      if (res.status >= 500 && attempt < 3) {
        await sleep(3000 * (attempt + 1));
        continue;
      }
      log("ai_error", { job: this.jobId, endpoint: pathname, status: res.status });
      throw new AiError(res.status === 401 ? "AI_AUTH" : res.status === 413 ? "AI_TOO_LARGE" : `AI_HTTP_${res.status}`);
    }
    throw new AiError("AI_RETRIES_EXHAUSTED");
  }

  async transcribe(file: string): Promise<Transcription> {
    const blob = await openAsBlob(file, { type: "audio/ogg" });
    const body = await this.request("/audio/transcriptions", () => {
      const form = new FormData();
      form.append("file", blob, path.basename(file));
      form.append("model", MODELS.transcribe);
      form.append("response_format", "verbose_json");
      form.append("timestamp_granularities[]", "segment");
      form.append("temperature", "0");
      return { method: "POST", body: form };
    });
    return TranscriptionSchema.parse(body);
  }

  /** Chat completion constrained to a JSON schema (strict mode), validated again with Zod. */
  async json<T>(opts: {
    model: string;
    system: string;
    user: string | ChatContent[];
    schema: z.ZodType<T>;
    name: string;
    maxTokens: number;
    strict?: boolean;
  }): Promise<T> {
    const jsonSchema = strictJsonSchema(z.toJSONSchema(opts.schema));
    const body = await this.request("/chat/completions", () => ({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: opts.model,
        temperature: 0,
        seed: 7, // with temperature 0, a fixed seed reduces run-to-run variation
        max_completion_tokens: opts.maxTokens,
        ...(opts.model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {}),
        response_format: {
          type: "json_schema",
          json_schema: { name: opts.name, strict: opts.strict ?? true, schema: jsonSchema },
        },
        messages: [
          { role: "system", content: opts.system },
          { role: "user", content: opts.user },
        ],
      }),
    }));
    const content = (body as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content;
    if (!content) throw new AiError("AI_EMPTY");
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new AiError("AI_BAD_JSON");
    }
    const result = opts.schema.safeParse(parsed);
    if (!result.success) throw new AiError("AI_SCHEMA_MISMATCH");
    return result.data;
  }
}

export type ChatContent = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

// Range and format keywords are not reliably supported in strict mode; Zod re-checks them after parsing.
const DROP_KEYS = new Set(["$schema", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "pattern", "format", "minItems", "maxItems"]);

/** Strict structured outputs need every property required and no extra properties. */
export function strictJsonSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictJsonSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) if (!DROP_KEYS.has(k)) out[k] = strictJsonSchema(v);
  if (out.type === "object" && out.properties && typeof out.properties === "object") {
    out.required = Object.keys(out.properties);
    out.additionalProperties = false;
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
