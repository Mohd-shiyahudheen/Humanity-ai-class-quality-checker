import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { run } from "./run.js";

const W = 64;
const H = 36;

/** Grab one tiny greyscale frame at `t` seconds. Seeks before decoding, so the whole video is never decoded. */
function grabGray(input: string, t: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const child = spawn(
      "ffmpeg",
      ["-nostdin", "-v", "error", "-ss", t.toFixed(2), "-i", input, "-frames:v", "1", "-an",
       "-vf", `scale=${W}:${H},format=gray`, "-f", "rawvideo", "pipe:1"],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    const parts: Buffer[] = [];
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.stdout.on("data", (d: Buffer) => parts.push(d));
    child.on("error", () => resolve(null));
    child.on("close", () => {
      clearTimeout(timer);
      const buf = Buffer.concat(parts);
      resolve(buf.length === W * H ? buf : null);
    });
  });
}

export interface ScreenSignals {
  samples: number;
  intervalSec: number;
  /** Share of sampled intervals where the picture changed a lot (new slide, page, scene). */
  bigChangeShare: number;
  /** Share of intervals with no visible change at all. */
  frozenShare: number;
  /** Share of samples that are black or nearly black. */
  blackShare: number;
  /** Timestamps of large changes. */
  bigChanges: number[];
  /** Longest run with no change, in seconds, and where it starts. */
  longestStillSec: number;
  longestStillAt: number;
  times: number[];
}

/**
 * Sample evenly spaced frames and measure how the screen changes. A large mean pixel
 * difference marks a slide or scene change; zero difference marks a frozen picture.
 */
export async function screenSignals(input: string, durationSec: number, onProgress: (f: number) => void): Promise<ScreenSignals | null> {
  const n = Math.max(8, Math.min(48, Math.round(durationSec / 45)));
  const times = Array.from({ length: n }, (_, i) => (durationSec * (i + 0.5)) / n);
  const frames: (Buffer | null)[] = [];
  for (const [i, t] of times.entries()) {
    frames.push(await grabGray(input, t));
    onProgress((i + 1) / n);
  }
  const ok = frames.filter((f): f is Buffer => f !== null);
  if (ok.length < Math.max(3, n / 2)) return null;

  const mean = (f: Buffer) => f.reduce((a, v) => a + v, 0) / f.length;
  const diff = (a: Buffer, b: Buffer) => {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
    return s / a.length;
  };

  let big = 0;
  let frozen = 0;
  let pairs = 0;
  const bigChanges: number[] = [];
  let stillStart: number | null = null;
  let longestStill = 0;
  let longestStillAt = 0;
  const intervalSec = durationSec / n;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1];
    const b = frames[i];
    if (!a || !b) continue;
    pairs++;
    const d = diff(a, b);
    if (d > 12) {
      big++;
      bigChanges.push(times[i] ?? 0);
    }
    if (d < 0.5) {
      frozen++;
      if (stillStart === null) stillStart = times[i - 1] ?? 0;
      const len = (times[i] ?? 0) - stillStart;
      if (len > longestStill) {
        longestStill = len;
        longestStillAt = stillStart;
      }
    } else stillStart = null;
  }

  return {
    samples: ok.length,
    intervalSec,
    bigChangeShare: pairs ? big / pairs : 0,
    frozenShare: pairs ? frozen / pairs : 0,
    blackShare: ok.filter((f) => mean(f) < 12).length / ok.length,
    bigChanges,
    longestStillSec: longestStill,
    longestStillAt,
    times,
  };
}

/** Save a few small JPEG frames for the vision model. Only called when vision is allowed. */
export async function grabJpegs(input: string, times: number[], dir: string): Promise<{ t: number; dataUrl: string }[]> {
  const out: { t: number; dataUrl: string }[] = [];
  for (const [i, t] of times.entries()) {
    const file = path.join(dir, `frame_${i}.jpg`);
    const res = await run(
      "ffmpeg",
      ["-nostdin", "-v", "error", "-ss", t.toFixed(2), "-i", input, "-frames:v", "1", "-an", "-vf", "scale=768:-2", "-q:v", "6", "-y", file],
      { timeoutMs: 60_000 },
    ).catch(() => null);
    if (!res || res.code !== 0) continue;
    out.push({ t, dataUrl: `data:image/jpeg;base64,${(await readFile(file)).toString("base64")}` });
  }
  return out;
}
