import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type { Config } from "../config.js";
import { AppError, CannotAssess } from "../errors.js";
import { downloadLink } from "../ingest/link.js";
import { log } from "../log.js";
import { audioPass } from "../media/audio.js";
import { probe, type MediaInfo } from "../media/probe.js";
import { buildReport, cannotAssessReport } from "../report/build.js";
import type { Stage } from "../schemas.js";
import { analyseSound, type SoundSignals } from "../signals/sound.js";
import type { JobStore } from "./store.js";

export type Source = { kind: "upload" } | { kind: "link"; link: string };

export const jobDir = (cfg: Config, id: string) => path.join(cfg.runtimeDir, id);
export const inputPath = (cfg: Config, id: string) => path.join(jobDir(cfg, id), "input");

export async function prepareJobDir(cfg: Config, id: string) {
  await mkdir(jobDir(cfg, id), { recursive: true });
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
    if (media.durationSec < cfg.rubric.limits.minDurationSec)
      throw new CannotAssess(
        `The recording is ${Math.round(media.durationSec)} s long. At least ${cfg.rubric.limits.minDurationSec} s is needed to judge a class.`,
      );
    if (media.durationSec > cfg.maxDurationSec)
      throw new CannotAssess(`The recording is longer than the ${Math.round(cfg.maxDurationSec / 60)}-minute limit of this free-tier server.`);

    let sound: SoundSignals | undefined;
    if (media.hasAudio) {
      stage("analysing_sound", "Measuring sound: speech, silence, noise");
      const pass = await audioPass(input, jobDir(cfg, id), media.durationSec, cfg.rubric.sound.windowSec, (f) =>
        store.update(id, { progress: f }),
      );
      sound = analyseSound(pass.rmsDb, pass.peakDb, pass.windowSec, cfg.rubric.sound);
      if (sound.digitalSilence) throw new CannotAssess("The audio track is silent, so there is nothing to assess.");
      if (sound.activeShare < cfg.rubric.limits.minSpeechShare)
        throw new CannotAssess("The recording has almost no sound above the background, so no teaching can be heard.");
    }
    if (!sound) throw new CannotAssess("The recording has no audio track, and this version needs audio to assess a class.");

    stage("building_report", "Writing the report");
    store.finish(id, buildReport({ media, sound }, cfg));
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
      log("job_failed", { job: id, code: "INTERNAL", totalMs: Date.now() - started });
    }
  } finally {
    await rm(jobDir(cfg, id), { recursive: true, force: true });
  }
}
