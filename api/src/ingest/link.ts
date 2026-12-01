import { createWriteStream } from "node:fs";
import type { IncomingMessage } from "node:http";
import { get } from "node:https";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AppError } from "../errors.js";
import { assertSafeUrl, safeLookup } from "./netguard.js";

const MAX_REDIRECTS = 5;

/** Google Drive share links become direct-download links; everything else is used as given. */
export function normaliseLink(raw: string): URL {
  const url = assertSafeUrl(raw);
  if (url.hostname === "drive.google.com") {
    if (url.pathname.includes("/folders/"))
      throw new AppError("LINK_FOLDER", "That is a Google Drive folder. Share a link to a single video file instead.");
    const id = /\/file\/d\/([\w-]+)/.exec(url.pathname)?.[1] ?? url.searchParams.get("id");
    if (!id) throw new AppError("LINK_INVALID", "Could not find a file ID in that Google Drive link.");
    return new URL(`https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`);
  }
  return url;
}

function request(url: URL): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = get(url, { lookup: safeLookup, timeout: 30_000, headers: { "user-agent": "class-quality-checker/0.1" } }, resolve);
    req.on("timeout", () => req.destroy(new AppError("LINK_TIMEOUT", "The link stopped responding.")));
    req.on("error", reject);
  });
}

/**
 * Stream a public https media link to `dest`. Every redirect hop is re-validated and
 * re-resolved through the private-address guard. Memory use is constant.
 */
export async function downloadLink(
  raw: string,
  dest: string,
  maxBytes: number,
  onProgress: (bytes: number, total: number | null) => void,
): Promise<number> {
  let url = normaliseLink(raw);
  for (let hop = 0; ; hop++) {
    const res = await request(url).catch((err: unknown) => {
      if (err instanceof AppError) throw err;
      throw new AppError("LINK_UNREACHABLE", "Could not connect to that link.");
    });
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      if (hop >= MAX_REDIRECTS) throw new AppError("LINK_REDIRECTS", "The link redirected too many times.");
      url = assertSafeUrl(new URL(res.headers.location, url));
      continue;
    }
    if (status !== 200) {
      res.resume();
      throw new AppError("LINK_HTTP_ERROR", `The link returned HTTP ${status}. Check that it is shared publicly.`);
    }
    const type = String(res.headers["content-type"] ?? "");
    if (type.includes("text/html")) {
      res.resume();
      throw new AppError(
        "LINK_NOT_MEDIA",
        "The link opened a web page, not a media file. For Google Drive, set sharing to 'Anyone with the link'.",
      );
    }
    const total = Number(res.headers["content-length"]) || null;
    if (total && total > maxBytes) {
      res.resume();
      throw new AppError("TOO_LARGE", `The file is larger than the ${Math.round(maxBytes / 1048576)} MB limit.`);
    }

    let bytes = 0;
    let lastReport = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        bytes += chunk.length;
        if (bytes > maxBytes) return cb(new AppError("TOO_LARGE", `The file is larger than the ${Math.round(maxBytes / 1048576)} MB limit.`));
        if (bytes - lastReport > 2 * 1048576) {
          lastReport = bytes;
          onProgress(bytes, total);
        }
        cb(null, chunk);
      },
    });
    await pipeline(res, counter, createWriteStream(dest));
    onProgress(bytes, total);
    return bytes;
  }
}
