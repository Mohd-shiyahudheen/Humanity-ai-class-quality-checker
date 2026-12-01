import { AiError, type GroqClient, type WhisperSegment } from "../ai/groq.js";

export type Role = "teacher" | "student" | "unclear";

export interface Segment {
  id: number;
  start: number;
  end: number;
  text: string;
  /** exp(avg_logprob): rough recognition confidence, 0-1. */
  conf: number;
  role: Role;
}

export interface Transcript {
  language: string;
  segments: Segment[];
  /** Seconds of audio that were sent and transcribed. */
  coveredSec: number;
  /** Seconds of audio in the recording. */
  totalSec: number;
  /** Duration-weighted recognition confidence, 0-1. */
  recognitionConf: number;
  /** Set when transcription stopped early (rate limit, error). */
  stoppedReason?: string;
}

// Whisper invents these on silence or music.
const HALLUCINATIONS = [/^thanks? (you )?for watching/i, /^subtitles? by/i, /^please subscribe/i, /^\W*$/];

export function keepSegment(s: WhisperSegment) {
  const text = s.text.trim();
  if (HALLUCINATIONS.some((re) => re.test(text))) return false;
  if ((s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -1) return false;
  if ((s.compression_ratio ?? 0) > 2.6) return false; // repetitive loops
  return true;
}

/**
 * Transcribe the Opus chunks in order and restore absolute timestamps. If the service
 * refuses part-way (daily limit), keep what was transcribed and record the coverage gap.
 */
export async function transcribeChunks(
  client: GroqClient,
  chunks: { file: string; startSec: number }[],
  totalSec: number,
  chunkSec: number,
  onProgress: (fraction: number) => void,
): Promise<Transcript> {
  const segments: Segment[] = [];
  const languages = new Map<string, number>();
  let coveredSec = 0;
  let stoppedReason: string | undefined;

  for (const [i, chunk] of chunks.entries()) {
    try {
      const t = await client.transcribe(chunk.file);
      const chunkLen = Math.min(chunkSec, totalSec - chunk.startSec);
      coveredSec += chunkLen;
      if (t.language) languages.set(t.language, (languages.get(t.language) ?? 0) + chunkLen);
      for (const s of t.segments.filter(keepSegment)) {
        segments.push({
          id: segments.length,
          start: s.start + chunk.startSec,
          end: s.end + chunk.startSec,
          text: s.text.trim(),
          conf: Math.exp(s.avg_logprob ?? -0.5),
          role: "unclear",
        });
      }
    } catch (err) {
      if (i === 0 || !(err instanceof AiError)) throw err;
      stoppedReason = err.code;
      break;
    }
    onProgress((i + 1) / chunks.length);
  }

  const dur = (s: Segment) => Math.max(0, s.end - s.start);
  const total = segments.reduce((a, s) => a + dur(s), 0);
  const language = [...languages.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "unknown";
  return {
    language,
    segments,
    coveredSec,
    totalSec,
    recognitionConf: total > 0 ? segments.reduce((a, s) => a + s.conf * dur(s), 0) / total : 0,
    stoppedReason,
  };
}

export interface TalkSignals {
  teacherShare: number;
  studentShare: number;
  unclearShare: number;
  studentTurns: number;
  studentTurnsPer10Min: number;
  longestTeacherRunSec: number;
  longestTeacherRunAt: number;
  teacherQuestions: number;
  questionsPer10Min: number;
  /** Median seconds from a teacher question to the next student speech. */
  medianResponseGapSec: number | null;
  teacherWpm: number;
  words: number;
}

/** Interaction measures from role-labelled, timestamped segments. All are estimates. */
export function talkSignals(t: Transcript): TalkSignals {
  const segs = t.segments;
  const dur = (s: Segment) => Math.max(0, s.end - s.start);
  const sum = (r: Role) => segs.filter((s) => s.role === r).reduce((a, s) => a + dur(s), 0);
  const speech = Math.max(1e-9, segs.reduce((a, s) => a + dur(s), 0));
  const minutes10 = Math.max(1 / 6, t.coveredSec / 600);

  let studentTurns = 0;
  let longest = 0;
  let longestAt = 0;
  let runStart: number | null = null;
  let prevRole: Role | null = null;
  for (const s of segs) {
    if (s.role === "student" && prevRole !== "student") studentTurns++;
    if (s.role === "teacher") {
      if (runStart === null) runStart = s.start;
      if (s.end - runStart > longest) {
        longest = s.end - runStart;
        longestAt = runStart;
      }
    } else if (s.role === "student") runStart = null;
    if (s.role !== "unclear") prevRole = s.role;
  }

  const questions = segs.filter((s) => s.role === "teacher" && s.text.includes("?"));
  const gaps: number[] = [];
  for (const q of questions) {
    const next = segs.find((s) => s.start >= q.end - 0.1 && s.role === "student");
    const nextTeacher = segs.find((s) => s.start >= q.end - 0.1 && s.role === "teacher");
    if (next && (!nextTeacher || next.start <= nextTeacher.start)) gaps.push(Math.max(0, next.start - q.end));
  }
  gaps.sort((a, b) => a - b);

  const teacherWords = segs.filter((s) => s.role === "teacher").reduce((a, s) => a + wordCount(s.text), 0);
  const teacherMin = sum("teacher") / 60;
  return {
    teacherShare: sum("teacher") / speech,
    studentShare: sum("student") / speech,
    unclearShare: sum("unclear") / speech,
    studentTurns,
    studentTurnsPer10Min: studentTurns / minutes10,
    longestTeacherRunSec: longest,
    longestTeacherRunAt: longestAt,
    teacherQuestions: questions.length,
    questionsPer10Min: questions.length / minutes10,
    medianResponseGapSec: gaps.length ? (gaps[Math.floor(gaps.length / 2)] ?? null) : null,
    teacherWpm: teacherMin > 0.2 ? teacherWords / teacherMin : 0,
    words: segs.reduce((a, s) => a + wordCount(s.text), 0),
  };
}

export const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;
