import busboy from "busboy";
import type { Request } from "express";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { AppError } from "../errors.js";

/**
 * Stream a multipart upload (single field "file") straight to disk. Nothing is buffered
 * in memory; the size limit is enforced while streaming.
 */
export function receiveUpload(req: Request, dest: string, maxBytes: number): Promise<number> {
  const tooLarge = () => new AppError("TOO_LARGE", `The file is larger than the ${Math.round(maxBytes / 1048576)} MB limit.`, 413);
  const declared = Number(req.headers["content-length"]);
  if (declared && declared > maxBytes + 1024 * 1024) return Promise.reject(tooLarge());

  return new Promise((resolve, reject) => {
    let bb: busboy.Busboy;
    try {
      bb = busboy({ headers: req.headers, limits: { files: 1, fileSize: maxBytes, fields: 2, fieldSize: 1024 } });
    } catch {
      return reject(new AppError("BAD_UPLOAD", "Expected a multipart form upload."));
    }
    let gotFile = false;
    let written: Promise<number> | null = null;

    bb.on("file", (name, stream) => {
      if (name !== "file" || gotFile) {
        stream.resume();
        return;
      }
      gotFile = true;
      let bytes = 0;
      let truncated = false;
      stream.on("data", (c: Buffer) => (bytes += c.length));
      stream.on("limit", () => (truncated = true));
      written = pipeline(stream, createWriteStream(dest)).then(() => {
        if (truncated) throw tooLarge();
        return bytes;
      });
    });
    bb.on("error", () => reject(new AppError("BAD_UPLOAD", "The upload was interrupted.")));
    bb.on("close", () => {
      if (!written) return reject(new AppError("NO_FILE", "No file was attached."));
      written.then(resolve, reject);
    });
    req.on("aborted", () => reject(new AppError("UPLOAD_ABORTED", "The upload was cancelled.")));
    req.pipe(bb);
  });
}
