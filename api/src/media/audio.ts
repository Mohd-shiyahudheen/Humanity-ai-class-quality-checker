import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { run } from "./run.js";

export interface AudioPass {
  /** Per-window RMS and peak level in dBFS (-Infinity for digital silence). */
  rmsDb: number[];
  peakDb: number[];
  windowSec: number;
  /** 16 kHz mono Opus chunks for transcription, in order. */
  chunks: { file: string; startSec: number }[];
}

export const CHUNK_SEC = 600;

/**
 * One ffmpeg pass over the audio track: downmix to 16 kHz mono, write per-window
 * levels to a text file, and encode Opus chunks for transcription. Video is never
 * decoded (-vn is implied by mapping only the audio stream).
 */
export async function audioPass(
  input: string,
  workDir: string,
  durationSec: number,
  windowSec: number,
  onProgress: (fraction: number) => void,
): Promise<AudioPass> {
  const levelsFile = path.join(workDir, "levels.txt");
  const chunkDir = path.join(workDir, "chunks");
  await mkdir(chunkDir, { recursive: true });
  const samples = Math.round(16000 * windowSec);
  const filter =
    `[0:a:0]aformat=sample_fmts=fltp:sample_rates=16000:channel_layouts=mono,asplit=2[enc][an];` +
    `[an]asetnsamples=n=${samples}:p=0,` +
    `astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=RMS_level+Peak_level,` +
    `ametadata=mode=print:file=${escapeFilterPath(levelsFile)},anullsink`;

  const args = [
    "-hide_banner", "-nostdin", "-v", "error", "-nostats",
    "-progress", "pipe:2", "-stats_period", "2",
    "-i", input,
    "-filter_complex", filter,
    "-map", "[enc]",
    "-c:a", "libopus", "-b:a", "24k", "-application", "voip", "-compression_level", "0", "-frame_duration", "60",
    "-f", "segment", "-segment_time", String(CHUNK_SEC), "-reset_timestamps", "1",
    path.join(chunkDir, "chunk_%03d.ogg"),
  ];

  const res = await run("ffmpeg", args, {
    // Allow slow CPUs: up to 1.5x real time plus a margin.
    timeoutMs: Math.max(120_000, durationSec * 1500 + 60_000),
    onStderrLine: (line) => {
      const m = /^out_time_us=(\d+)/.exec(line);
      if (m && durationSec > 0) onProgress(Math.min(1, Number(m[1]) / 1e6 / durationSec));
    },
  });
  if (res.code !== 0) throw new Error("ffmpeg audio pass failed");

  const { rmsDb, peakDb } = parseLevels(await readFile(levelsFile, "utf8"));
  const files = (await readdir(chunkDir)).filter((f) => f.endsWith(".ogg")).sort();
  return {
    rmsDb,
    peakDb,
    windowSec,
    chunks: files.map((f, i) => ({ file: path.join(chunkDir, f), startSec: i * CHUNK_SEC })),
  };
}

const toDb = (v: string) => (v.trim() === "-inf" ? -Infinity : Number(v));

export function parseLevels(text: string) {
  const rmsDb: number[] = [];
  const peakDb: number[] = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("lavfi.astats.Overall.RMS_level=")) rmsDb.push(toDb(line.split("=")[1] ?? ""));
    else if (line.startsWith("lavfi.astats.Overall.Peak_level=")) peakDb.push(toDb(line.split("=")[1] ?? ""));
  }
  return { rmsDb, peakDb };
}

/** Escape a path for use inside an ffmpeg filtergraph option value. */
function escapeFilterPath(p: string) {
  return p.replace(/\\/g, "/").replace(/([:'\\,;[\]])/g, "\\$1");
}
