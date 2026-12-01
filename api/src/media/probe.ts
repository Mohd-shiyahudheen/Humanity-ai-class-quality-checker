import { z } from "zod";
import { CannotAssess } from "../errors.js";
import { run } from "./run.js";

const ProbeSchema = z.object({
  streams: z
    .array(
      z.object({
        codec_type: z.string().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        disposition: z.object({ attached_pic: z.number().optional() }).partial().optional(),
      }),
    )
    .default([]),
  format: z.object({ format_name: z.string().optional(), duration: z.string().optional() }).optional(),
});

export interface MediaInfo {
  durationSec: number;
  hasAudio: boolean;
  hasVideo: boolean;
  container: string;
  width?: number;
  height?: number;
}

/** Validate the file with ffprobe. Anything ffprobe cannot read is "Cannot assess", not a crash. */
export async function probe(file: string): Promise<MediaInfo> {
  const res = await run(
    "ffprobe",
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file],
    { timeoutMs: 60_000 },
  ).catch(() => null);
  if (!res || res.code !== 0) throw new CannotAssess("The file could not be read as audio or video. It may be corrupt or in an unsupported format.");

  const parsed = ProbeSchema.safeParse(JSON.parse(res.stdout || "{}"));
  if (!parsed.success) throw new CannotAssess("The file could not be read as audio or video.");
  const { streams, format } = parsed.data;
  // Cover art in audio files shows up as a video stream; ignore it.
  const video = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const audio = streams.find((s) => s.codec_type === "audio");
  const durationSec = Number(format?.duration ?? NaN);
  if (!audio && !video) throw new CannotAssess("The file contains no audio or video stream.");
  if (!Number.isFinite(durationSec) || durationSec <= 0)
    throw new CannotAssess("The recording has no readable duration. It may be corrupt or still uploading.");

  return {
    durationSec,
    hasAudio: Boolean(audio),
    hasVideo: Boolean(video),
    container: (format?.format_name ?? "unknown").split(",")[0] ?? "unknown",
    width: video?.width,
    height: video?.height,
  };
}
