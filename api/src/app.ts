import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { createHash, timingSafeEqual } from "node:crypto";
import { rm } from "node:fs/promises";
import type { Config } from "./config.js";
import { AppError } from "./errors.js";
import { normaliseLink } from "./ingest/link.js";
import { receiveUpload } from "./ingest/upload.js";
import { inputPath, jobDir, prepareJobDir, runJob, type Source } from "./jobs/runner.js";
import { JobStore } from "./jobs/store.js";
import { log } from "./log.js";
import { LinkRequestSchema, type Health } from "./schemas.js";

const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

export function createApp(cfg: Config, store = new JobStore(cfg.resultTtlMs)) {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  const originAllowed = (origin: string) => cfg.allowedOrigins.includes(origin) || LOCAL_ORIGIN.test(origin);

  // Browsers enforce CORS; this also rejects server-side callers that send a foreign Origin.
  app.use((req, _res, next) => {
    const origin = req.headers.origin;
    if (origin && !originAllowed(origin)) return next(new AppError("ORIGIN_NOT_ALLOWED", "This site is not allowed to use the API.", 403));
    next();
  });
  app.use(cors({ origin: (o, cb) => cb(null, !o || originAllowed(o)), allowedHeaders: ["content-type", "x-access-code"], maxAge: 600 }));

  app.get("/health", (_req, res) => {
    const body: Health = {
      ok: true,
      busy: store.busy,
      limits: { maxUploadMb: Math.round(cfg.maxUploadBytes / 1048576), maxDurationMin: Math.round(cfg.maxDurationSec / 60) },
      cloudAi: cfg.allowCloudAi && Boolean(cfg.groqApiKey),
      cloudVision: cfg.allowCloudVision && Boolean(cfg.groqApiKey),
    };
    res.json(body);
  });

  const limited = (limit: number, windowMs: number) =>
    rateLimit({
      windowMs,
      limit,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      handler: (_req, _res, next) => next(new AppError("RATE_LIMITED", "Too many requests. Wait a minute and try again.", 429)),
    });

  const requireAccessCode = (req: Request, _res: Response, next: NextFunction) => {
    if (!cfg.accessCode) return next(new AppError("NOT_CONFIGURED", "The server has no access code configured.", 503));
    const given = String(req.headers["x-access-code"] ?? "");
    const a = createHash("sha256").update(given).digest();
    const b = createHash("sha256").update(cfg.accessCode).digest();
    if (!given || !timingSafeEqual(a, b)) return next(new AppError("BAD_ACCESS_CODE", "The access code is wrong.", 401));
    next();
  };

  app.post("/analyses", limited(10, 10 * 60_000), requireAccessCode, async (req, res, next) => {
    const isMultipart = (req.headers["content-type"] ?? "").startsWith("multipart/form-data");
    let source: Source;
    try {
      if (isMultipart) source = { kind: "upload" };
      else {
        const body = await readSmallJson(req);
        const parsed = LinkRequestSchema.safeParse(body);
        if (!parsed.success) throw new AppError("LINK_INVALID", "Send a JSON body like {\"link\": \"https://...\"}.");
        normaliseLink(parsed.data.link); // reject unsafe links before taking the job slot
        source = { kind: "link", link: parsed.data.link };
      }
    } catch (err) {
      req.resume();
      return next(err);
    }

    const id = store.start(isMultipart ? "receiving" : "downloading");
    if (!id) {
      req.resume();
      return next(new AppError("BUSY", "Another recording is being assessed. Try again in a few minutes.", 409));
    }
    log("job_created", { job: id, source: source.kind });
    await prepareJobDir(cfg, id);

    if (isMultipart) {
      try {
        store.update(id, { message: "Receiving upload" });
        const bytes = await receiveUpload(req, inputPath(cfg, id), cfg.maxUploadBytes);
        log("upload_received", { job: id, mb: Math.round(bytes / 1048576) });
      } catch (err) {
        const e = err instanceof AppError ? err : new AppError("BAD_UPLOAD", "The upload failed.");
        store.fail(id, e.code, e.message);
        log("job_failed", { job: id, code: e.code });
        await rm(jobDir(cfg, id), { recursive: true, force: true });
        return next(e);
      }
    }

    res.status(202).json({ id });
    void runJob(id, source, store, cfg);
  });

  app.get("/analyses/:id", limited(120, 60_000), requireAccessCode, (req, res, next) => {
    const job = store.get(String(req.params.id));
    if (!job)
      return next(
        new AppError("JOB_NOT_FOUND", "This job no longer exists. The server may have restarted or the result expired. Please submit the recording again.", 404),
      );
    res.json(job);
  });

  app.use((_req, _res, next) => next(new AppError("NOT_FOUND", "Not found.", 404)));
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const e = err instanceof AppError ? err : new AppError("INTERNAL", "Something went wrong.", 500);
    if (e.code === "INTERNAL") log("request_error", { code: e.code });
    res.status(e.status).json({ error: { code: e.code, message: e.message } });
  });

  return app;
}

/** Read a small JSON body (max 4 KB) without a global body parser. */
async function readSmallJson(req: Request): Promise<unknown> {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 4096) throw new AppError("BODY_TOO_LARGE", "Request body too large.", 413);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new AppError("LINK_INVALID", "Send a JSON body like {\"link\": \"https://...\"}.");
  }
}
