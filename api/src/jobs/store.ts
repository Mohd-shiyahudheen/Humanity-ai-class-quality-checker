import { randomBytes } from "node:crypto";
import type { JobStatus, Report, Stage } from "../schemas.js";

interface Job extends JobStatus {
  finishedAt?: number;
}

/**
 * In-memory job store. Holds at most one running job; finished results expire after `ttlMs`.
 * A server restart loses everything, which the UI reports as "job not found".
 */
export class JobStore {
  private jobs = new Map<string, Job>();
  private running: string | null = null;

  constructor(private ttlMs: number) {}

  get busy() {
    this.sweep();
    return this.running !== null;
  }

  /** Reserve the single job slot. Returns null if another job is running. */
  start(stage: Stage): string | null {
    if (this.busy) return null;
    const id = `job_${randomBytes(9).toString("base64url")}`;
    this.jobs.set(id, { id, stage, progress: null, message: "" });
    this.running = id;
    return id;
  }

  update(id: string, patch: Partial<Pick<Job, "stage" | "progress" | "message" | "waitSec">>) {
    const job = this.jobs.get(id);
    if (!job) return;
    Object.assign(job, patch);
    if (patch.stage && patch.waitSec === undefined) delete job.waitSec;
  }

  finish(id: string, result: Report) {
    this.end(id, { stage: "done", progress: 1, message: "Assessment ready", result });
  }

  fail(id: string, code: string, message: string) {
    this.end(id, { stage: "failed", progress: null, message, error: { code, message } });
  }

  get(id: string): JobStatus | undefined {
    this.sweep();
    const job = this.jobs.get(id);
    if (!job) return undefined;
    const { finishedAt: _f, ...status } = job;
    return status;
  }

  private end(id: string, patch: Partial<Job>) {
    const job = this.jobs.get(id);
    if (job) {
      Object.assign(job, patch, { finishedAt: Date.now() });
      delete job.waitSec;
    }
    if (this.running === id) this.running = null;
  }

  private sweep() {
    const now = Date.now();
    for (const [id, job] of this.jobs) {
      if (job.finishedAt && now - job.finishedAt > this.ttlMs) this.jobs.delete(id);
    }
  }
}
