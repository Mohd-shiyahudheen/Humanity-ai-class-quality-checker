import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { AiError, GroqClient } from "../ai/groq.js";
import { labelRoles } from "../ai/roles.js";
import { scoreRubric } from "../ai/rubric.js";
import { describeFrames } from "../ai/vision.js";
import type { Config } from "../config.js";
import { AppError, CannotAssess } from "../errors.js";
import { downloadLink } from "../ingest/link.js";
import { log } from "../log.js";
import { audioPass, CHUNK_SEC } from "../media/audio.js";
import { grabJpegs, screenSignals } from "../media/frames.js";
import { probe, type MediaInfo } from "../media/probe.js";
import { buildReport, cannotAssessReport, type Evidence } from "../report/build.js";
import type { Stage } from "../schemas.js";
import { analyseSound } from "../signals/sound.js";
import { talkSignals, transcribeChunks, wordCount } from "../signals/transcript.js";
import type { JobStore } from "./store.js";

export type Source = { kind: "upload" } | { kind: "link"; link: string };

export const jobDir = (cfg: Config, id: string) => path.join(cfg.runtimeDir, id);
export const inputPath = (cfg: Config, id: string) => path.join(jobDir(cfg, id), "input");

export async function prepareJobDir(cfg: Config, id: string) {
  await mkdir(jobDir(cfg, id), { recursive: true });
}

const OFF = "Cloud AI is switched off on this server (it stays off until the organiser permits the AI service), so this was not run.";
const aiGap = (what: string, err: unknown) =>
  err instanceof AiError
    ? `${what} failed (${err.code}${err.code === "AI_DAILY_LIMIT" ? ": the free AI quota is used up for now" : ""}).`
    : `${what} failed unexpectedly.`;

export interface Hooks {
  stage: (s: Stage, message: string) => void;
  progress: (fraction: number) => void;
  ai: GroqClient | null;
  vision: boolean;
}

export const makeClient = (cfg: Config, onWait: (s: number) => void = () => {}, id = "") =>
  cfg.allowCloudAi && cfg.groqApiKey ? new GroqClient(cfg.groqApiKey, onWait, id) : null;

/**
 * Measure everything about one recording. Throws CannotAssess for unusable input.
 * AI failures do not fail the job: they become named gaps that lower confidence.
 */
export async function analyse(input: string, workDir: string, media: MediaInfo, cfg: Config, h: Hooks): Promise<Evidence> {
  if (media.durationSec < cfg.rubric.limits.minDurationSec)
    throw new CannotAssess(`The recording is ${Math.round(media.durationSec)} s long. At least ${cfg.rubric.limits.minDurationSec} s is needed to judge a class.`);
  if (media.durationSec > cfg.maxDurationSec)
    throw new CannotAssess(`The recording is longer than the ${Math.round(cfg.maxDurationSec / 60)}-minute limit of this free-tier server.`);
  if (!media.hasAudio)
    throw new CannotAssess("The recording has no audio track. Teaching cannot be judged from pictures alone, so no label is given.");

  const ev: Evidence = { media, gaps: {} };
  const { ai } = h;

  // 1. Sound (local, no AI).
  h.stage("analysing_sound", "Measuring sound: speech, silence, noise");
  const pass = await audioPass(input, workDir, media.durationSec, cfg.rubric.sound.windowSec, h.progress);
  ev.sound = analyseSound(pass.rmsDb, pass.peakDb, pass.windowSec, cfg.rubric.sound);
  if (ev.sound.digitalSilence) throw new CannotAssess("The audio track is silent, so there is nothing to assess.");
  if (ev.sound.activeShare < cfg.rubric.limits.minSpeechShare)
    throw new CannotAssess("The recording has almost no sound above the background, so no teaching can be heard.");

  // 2. Transcript and speaker roles (Groq).
  if (!ai) ev.gaps.transcript = OFF;
  else {
    h.stage("transcribing", "Transcribing what is said");
    try {
      ev.transcript = await transcribeChunks(ai, pass.chunks, media.durationSec, CHUNK_SEC, h.progress);
    } catch (err) {
      ev.gaps.transcript = aiGap("Transcription", err);
    }
    if (ev.transcript && ev.transcript.segments.reduce((a, s) => a + wordCount(s.text), 0) < 25)
      throw new CannotAssess("No intelligible speech was found in the recording, so the teaching cannot be assessed.");
    if (ev.transcript) {
      h.stage("labelling_speakers", "Working out who is speaking");
      try {
        await labelRoles(ai, ev.transcript.segments, h.progress);
        ev.talk = talkSignals(ev.transcript);
      } catch (err) {
        ev.gaps.roles = aiGap("Speaker labelling", err);
      }
    }
  }

  // 3. Screen (local) and, if permitted, a few frames to the vision model.
  if (!media.hasVideo) ev.gaps.screen = ev.gaps.vision = "Audio-only recording: nothing on screen to assess.";
  else {
    h.stage("analysing_screen", "Looking at the screen");
    ev.screen = (await screenSignals(input, media.durationSec, h.progress)) ?? undefined;
    if (!ev.screen) ev.gaps.screen = "Video frames could not be decoded.";
    if (!ai || !h.vision)
      ev.gaps.vision = "Sending frames to a vision model is switched off until the organiser permits it, so visual teaching aids were not scored.";
    else {
      try {
        const n = 6;
        const times = Array.from({ length: n }, (_, i) => (media.durationSec * (i + 0.5)) / n);
        ev.vision = await describeFrames(ai, await grabJpegs(input, times, workDir));
        if (ev.vision.length === 0) {
          ev.vision = undefined;
          ev.gaps.vision = "The vision model returned no usable frame descriptions.";
        }
      } catch (err) {
        ev.gaps.vision = aiGap("Frame description", err);
      }
    }
  }

  // 4. Teaching rubric (Groq), grounded in verified quotes.
  if (ai && ev.transcript) {
    h.stage("scoring_rubric", "Scoring teaching practices");
    try {
      ev.rubric = await scoreRubric(ai, ev.transcript, h.progress);
    } catch (err) {
      ev.gaps.rubric = aiGap("Rubric scoring", err);
    }
  }
  return ev;
}

/** Run the whole pipeline for one job. Always deletes the job folder, on success or failure. */
export async function runJob(id: string, source: Source, store: JobStore, cfg: Config) {
  const started = Date.now();
  let stageStart = started;
  let media: MediaInfo | undefined;
  const stage = (s: Stage, message: string) => {
    const now = Date.now();
    log("stage", { job: id, stage: s, prevStageMs: now - stageStart });
    stageStart = now;
    store.update(id, { stage: s, progress: null, message });
  };
  const progress = (f: number) => store.update(id, { progress: f });
  const ai = makeClient(cfg, (waitSec) => store.update(id, { waitSec }), id);

  try {
    const input = inputPath(cfg, id);
    if (source.kind === "link") {
      stage("downloading", "Downloading the recording");
      await downloadLink(source.link, input, cfg.maxUploadBytes, (bytes, total) =>
        store.update(id, {
          progress: total ? Math.min(1, bytes / total) : null,
          message: `Downloaded ${Math.round(bytes / 1048576)} MB${total ? ` of ${Math.round(total / 1048576)} MB` : ""}`,
        }),
      );
    }
    stage("probing", "Checking the file");
    media = await probe(input);
    const ev = await analyse(input, jobDir(cfg, id), media, cfg, { stage, progress, ai, vision: cfg.allowCloudVision });
    stage("building_report", "Writing the report");
    store.finish(id, buildReport(ev, cfg));
    log("job_done", { job: id, totalMs: Date.now() - started, durationSec: Math.round(media.durationSec) });
  } catch (err) {
    if (err instanceof CannotAssess) {
      store.finish(id, cannotAssessReport(err.message, media, cfg));
      log("job_cannot_assess", { job: id, totalMs: Date.now() - started });
    } else if (err instanceof AppError) {
      store.fail(id, err.code, err.message);
      log("job_failed", { job: id, code: err.code, totalMs: Date.now() - started });
    } else {
      store.fail(id, "INTERNAL", "Processing failed unexpectedly. Please try again.");
      log("job_failed", { job: id, code: "INTERNAL", kind: err instanceof Error ? err.name : "unknown", totalMs: Date.now() - started });
    }
  } finally {
    await rm(jobDir(cfg, id), { recursive: true, force: true });
  }
}
