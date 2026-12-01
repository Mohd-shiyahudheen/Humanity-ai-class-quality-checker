import { afterEach, describe, expect, it, vi } from "vitest";
import { GroqClient, parseReset, strictJsonSchema } from "../src/ai/groq.js";
import { labelRoles } from "../src/ai/roles.js";
import { locateQuote, scoreRubric, windows } from "../src/ai/rubric.js";
import { loadConfig } from "../src/config.js";
import { buildReport } from "../src/report/build.js";
import { keepSegment, talkSignals, type Segment, type Transcript } from "../src/signals/transcript.js";
import { z } from "zod";

const cfg = loadConfig({});

const seg = (id: number, start: number, end: number, text: string, role: Segment["role"] = "unclear"): Segment => ({ id, start, end, text, conf: 0.8, role });

const transcript = (): Transcript => ({
  language: "en",
  totalSec: 600,
  coveredSec: 600,
  recognitionConf: 0.8,
  segments: [
    seg(0, 0, 8, "Good morning everyone, today we will learn to compare fractions.", "teacher"),
    seg(1, 9, 14, "Why do you think the pieces have to be equal?", "teacher"),
    seg(2, 16, 18, "Because otherwise some pieces are bigger.", "student"),
    seg(3, 19, 26, "Great thinking, you noticed the sizes must match.", "teacher"),
    seg(4, 30, 400, "Now listen carefully while I explain all of the rules in detail for a long time.", "teacher"),
    seg(5, 401, 404, "One fourth!", "student"),
    seg(6, 405, 420, "Let's recap: what did we learn today?", "teacher"),
  ],
});

function chatResponse(content: unknown) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200 });
}

afterEach(() => vi.unstubAllGlobals());

describe("Groq client", () => {
  it("parses reset headers", () => {
    expect(parseReset("7.66s")).toBeCloseTo(7.66);
    expect(parseReset("2m59.56s")).toBeCloseTo(179.56);
    expect(parseReset("12")).toBe(12);
    expect(parseReset(null)).toBeNull();
  });

  it("makes schemas strict: every property required, no extras, no range keywords", () => {
    const s = strictJsonSchema(z.toJSONSchema(z.object({ a: z.number().min(0).max(5), b: z.object({ c: z.string().optional() }) }))) as any;
    expect(s.required).toEqual(["a", "b"]);
    expect(s.additionalProperties).toBe(false);
    expect(s.properties.a.minimum).toBeUndefined();
    expect(s.properties.b.required).toEqual(["c"]);
  });

  it("waits for retry-after on 429 and reports the wait", async () => {
    vi.useFakeTimers();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 429, headers: { "retry-after": "2" } }))
      .mockResolvedValueOnce(chatResponse({ labels: [] }));
    vi.stubGlobal("fetch", fetch);
    const waits: number[] = [];
    const client = new GroqClient("k", (s) => waits.push(s));
    const p = client.json({ model: "m", system: "s", user: "u", schema: z.object({ labels: z.array(z.number()) }), name: "n", maxTokens: 10 });
    await vi.advanceTimersByTimeAsync(4000);
    await expect(p).resolves.toEqual({ labels: [] });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([3, 0]);
    vi.useRealTimers();
  });

  it("rejects model output that does not match the schema", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(chatResponse({ wrong: true })));
    const client = new GroqClient("k");
    await expect(client.json({ model: "m", system: "s", user: "u", schema: z.object({ labels: z.array(z.number()) }), name: "n", maxTokens: 10 })).rejects.toMatchObject({ code: "AI_SCHEMA_MISMATCH" });
  });
});

describe("transcript signals", () => {
  it("drops Whisper hallucinations and repetitive loops", () => {
    expect(keepSegment({ start: 0, end: 1, text: "Thank you for watching!" })).toBe(false);
    expect(keepSegment({ start: 0, end: 1, text: "hello", no_speech_prob: 0.9, avg_logprob: -1.5 })).toBe(false);
    expect(keepSegment({ start: 0, end: 1, text: "la la la", compression_ratio: 3 })).toBe(false);
    expect(keepSegment({ start: 0, end: 1, text: "Why are the parts equal?" })).toBe(true);
  });

  it("measures turns, questions and the longest teacher run", () => {
    const t = talkSignals(transcript());
    expect(t.studentTurns).toBe(2);
    expect(t.teacherQuestions).toBe(2);
    expect(t.longestTeacherRunSec).toBeCloseTo(400 - 19);
    expect(t.longestTeacherRunAt).toBe(19);
    expect(t.medianResponseGapSec).toBeCloseTo(2);
  });

  it("labels roles and leaves unknown ids unclear", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(chatResponse({ labels: [{ id: 0, role: "teacher" }, { id: 2, role: "student" }] })));
    const t = transcript();
    t.segments.forEach((s) => (s.role = "unclear"));
    await labelRoles(new GroqClient("k"), t.segments, () => {});
    expect(t.segments.map((s) => s.role).slice(0, 3)).toEqual(["teacher", "unclear", "student"]);
  });
});

describe("rubric", () => {
  it("verifies quotes against the transcript", () => {
    const segs = transcript().segments;
    expect(locateQuote("why do you think the pieces", segs)?.atSec).toBe(9);
    expect(locateQuote("Why do you think the pieces have to be EQUAL", segs)?.atSec).toBe(9);
    expect(locateQuote("the teacher said something invented here", segs)).toBeNull();
    expect(locateQuote("one", segs)).toBeNull();
  });

  it("splits long transcripts into windows", () => {
    const segs = Array.from({ length: 50 }, (_, i) => seg(i, i * 10, i * 10 + 9, "word ".repeat(100)));
    expect(windows(segs, 2200).length).toBe(3);
  });

  it("discards rubric items whose quotes are invented", async () => {
    const items = [
      { criterion: "open_questions", score: 5, evidence: [{ quote: "Why do you think the pieces have to be equal", time: "0:09" }], comment: "Asks why the parts must be equal." },
      { criterion: "specific_praise", score: 5, evidence: [{ quote: "You are the best student in the whole world", time: "0:19" }], comment: "Invented." },
      { criterion: "opening", score: 4, evidence: [{ quote: "today we will learn to compare fractions", time: "0:00" }], comment: "States the goal." },
    ];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(chatResponse({ items })));
    const r = await scoreRubric(new GroqClient("k"), transcript(), () => {});
    expect(r.criteria.open_questions.score).toBe(5);
    expect(r.criteria.specific_praise.score).toBeNull();
    expect(r.criteria.specific_praise.rejectedQuotes).toBe(1);
    expect(r.acceptedQuotes).toBe(2);
  });
});

describe("full report", () => {
  it("every observation has a measured value or timestamp, and rebuilding gives the same label", async () => {
    const items = [
      { criterion: "open_questions", score: 5, evidence: [{ quote: "Why do you think the pieces have to be equal", time: "0:09" }], comment: "Asks children to reason about equal parts." },
      { criterion: "specific_praise", score: 4, evidence: [{ quote: "you noticed the sizes must match", time: "0:19" }], comment: "Praise names what the child noticed." },
      { criterion: "structure_recap", score: 2, evidence: [{ quote: "what did we learn today", time: "6:45" }], comment: "Recap is a single question." },
    ];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(chatResponse({ items })));
    const t = transcript();
    const rubric = await scoreRubric(new GroqClient("k"), t, () => {});
    const ev = {
      media: { durationSec: 600, hasAudio: true, hasVideo: false, container: "mov" },
      sound: { windows: 600, activeShare: 0.7, noiseFloorDb: -60, snrDb: 25, clippedShare: 0, levelVariationDb: 4, longGaps: [], longGapShare: 0, digitalSilence: false },
      transcript: t,
      talk: talkSignals(t),
      rubric,
      gaps: { vision: "Audio-only recording." },
    };
    const a = buildReport(ev, cfg);
    const b = buildReport(structuredClone(ev), cfg);
    expect(a.verdict).toEqual(b.verdict);
    expect(a.dimensions).toEqual(b.dimensions);
    for (const o of [...a.strengths, ...a.improvements, ...a.dimensions.flatMap((d) => d.evidence)]) expect(o.measure.trim().length).toBeGreaterThan(0);
    expect(a.improvements.some((i) => i.text.includes("uninterrupted teacher talk"))).toBe(true);
    expect(a.strengths.length).toBeGreaterThan(0);
    expect(a.confidence.level).not.toBe("high"); // uncalibrated rubric caps confidence
  });
});
