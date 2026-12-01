"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ReportView } from "@/components/ReportView";
import { ApiError, getHealth, getJob, submitLink, uploadFile } from "@/lib/api";
import type { Health, JobStatus, Report } from "@/lib/schemas";

type Server = { state: "checking" } | { state: "waking" } | { state: "ready"; health: Health } | { state: "down" };
type Run =
  | { state: "idle" }
  | { state: "uploading"; fraction: number }
  | { state: "processing"; job: JobStatus | null }
  | { state: "done"; report: Report }
  | { state: "error"; message: string; lost?: boolean };

const STAGE_TEXT: Record<string, string> = {
  receiving: "Receiving the upload",
  downloading: "Downloading from the link",
  probing: "Checking the file",
  analysing_sound: "Listening: speech, silence and noise",
  transcribing: "Transcribing what is said",
  labelling_speakers: "Working out who is speaking",
  analysing_screen: "Looking at the screen",
  scoring_rubric: "Scoring teaching practices",
  building_report: "Writing the report",
};

const CODE_KEY = "cq-access-code";

export default function Home() {
  const [server, setServer] = useState<Server>({ state: "checking" });
  const [code, setCode] = useState("");
  const [mode, setMode] = useState<"file" | "link">("file");
  const [file, setFile] = useState<File | null>(null);
  const [link, setLink] = useState("");
  const [run, setRun] = useState<Run>({ state: "idle" });
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => setCode(sessionStorage.getItem(CODE_KEY) ?? ""), []);

  // Wake the free-tier server as soon as the page opens; it sleeps after 15 idle minutes.
  useEffect(() => {
    let cancelled = false;
    const slow = setTimeout(() => !cancelled && setServer((s) => (s.state === "checking" ? { state: "waking" } : s)), 2500);
    (async () => {
      const deadline = Date.now() + 180_000;
      while (!cancelled && Date.now() < deadline) {
        try {
          const health = await getHealth(AbortSignal.timeout(70_000));
          if (!cancelled) setServer({ state: "ready", health });
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 4000));
        }
      }
      if (!cancelled) setServer({ state: "down" });
    })();
    return () => {
      cancelled = true;
      clearTimeout(slow);
    };
  }, []);

  useEffect(() => () => void (pollRef.current && clearTimeout(pollRef.current)), []);

  const poll = useCallback(
    (id: string) => {
      const tick = async () => {
        try {
          const job = await getJob(id, code);
          if (job.stage === "done" && job.result) return setRun({ state: "done", report: job.result });
          if (job.stage === "failed") return setRun({ state: "error", message: job.error?.message ?? "Processing failed." });
          setRun({ state: "processing", job });
          pollRef.current = setTimeout(tick, 2000);
        } catch (err) {
          if (err instanceof ApiError && err.code === "JOB_NOT_FOUND")
            return setRun({ state: "error", message: err.message, lost: true });
          if (err instanceof ApiError && err.code === "RATE_LIMITED") {
            pollRef.current = setTimeout(tick, 10_000);
            return;
          }
          // Brief network blips: keep polling.
          pollRef.current = setTimeout(tick, 5000);
        }
      };
      void tick();
    },
    [code],
  );

  async function submit() {
    if (!code) return setRun({ state: "error", message: "Enter the access code first." });
    sessionStorage.setItem(CODE_KEY, code);
    try {
      let id: string;
      if (mode === "file") {
        if (!file) return setRun({ state: "error", message: "Choose a recording to upload." });
        setRun({ state: "uploading", fraction: 0 });
        id = await uploadFile(file, code, (fraction) => setRun({ state: "uploading", fraction }));
      } else {
        if (!link.trim()) return setRun({ state: "error", message: "Paste a link to a recording." });
        setRun({ state: "processing", job: null });
        id = await submitLink(link.trim(), code);
      }
      setRun({ state: "processing", job: null });
      poll(id);
    } catch (err) {
      setRun({ state: "error", message: err instanceof ApiError ? err.message : "Something went wrong. Try again." });
    }
  }

  const busy = run.state === "uploading" || run.state === "processing";
  const limits = server.state === "ready" ? server.health.limits : null;

  return (
    <main className="mx-auto max-w-3xl px-5 pb-24 pt-12 sm:pl-24 sm:pr-8 relative">
      <div aria-hidden className="absolute bottom-0 left-16 top-0 hidden w-px bg-redpen/40 sm:block" />

      <header className="mb-10 max-w-[62ch]">
        <h1 className="text-3xl font-bold leading-tight sm:text-4xl">How good was this class?</h1>
        <p className="mt-3 text-pencil">
          Give it a recording of an online class for children. It listens to the class, reads what was said and
          looks at the screen, then rates it Poor, Average, Good or Excellent and shows the evidence.
        </p>
        <ServerNote server={server} />
      </header>

      <section aria-labelledby="submit-heading" className="max-w-[62ch]">
        <h2 id="submit-heading" className="sr-only">Submit a recording</h2>

        <label className="block font-bold" htmlFor="code">
          Access code
        </label>
        <input
          id="code"
          type="password"
          autoComplete="off"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className="mt-1 w-full max-w-xs border-b-2 border-ink/30 bg-transparent py-1.5 focus:border-ink"
        />

        <fieldset className="mt-8" disabled={busy}>
          <legend className="font-bold">Recording</legend>
          <div className="mt-2 flex gap-6" role="radiogroup">
            {(["file", "link"] as const).map((m) => (
              <label key={m} className="flex cursor-pointer items-center gap-2">
                <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} className="accent-ink" />
                {m === "file" ? "Upload a file" : "Paste a link"}
              </label>
            ))}
          </div>

          {mode === "file" ? (
            <div className="mt-4">
              <input
                type="file"
                accept="video/*,audio/*"
                aria-label="Recording file"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="block w-full text-pencil file:mr-4 file:border-2 file:border-ink file:bg-paper file:px-4 file:py-2 file:font-bold file:text-ink hover:file:bg-highlight"
              />
            </div>
          ) : (
            <div className="mt-4">
              <input
                type="url"
                inputMode="url"
                placeholder="https://drive.google.com/file/d/…"
                aria-label="Link to recording"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                className="w-full border-b-2 border-ink/30 bg-transparent py-1.5 focus:border-ink"
              />
              <p className="mt-2 text-sm text-pencil">
                A direct https link to a video or audio file, or a Google Drive file shared with &ldquo;Anyone with the
                link&rdquo;.
              </p>
            </div>
          )}
          <p className="mt-3 text-sm text-pencil">
            {limits
              ? `Up to ${limits.maxUploadMb} MB and ${limits.maxDurationMin} minutes. The file is deleted as soon as the assessment ends.`
              : "The file is deleted as soon as the assessment ends."}
          </p>
        </fieldset>

        <button
          type="button"
          onClick={submit}
          disabled={busy || server.state !== "ready"}
          className="mt-8 border-2 border-ink bg-ink px-6 py-2.5 font-bold text-paper hover:bg-paper hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
        >
          Assess this class
        </button>
      </section>

      <section aria-live="polite" className="mt-12">
        <Progress run={run} onRetry={submit} />
        {run.state === "done" && <ReportView report={run.report} />}
      </section>
    </main>
  );
}

function ServerNote({ server }: { server: Server }) {
  if (server.state === "ready") {
    if (server.health.cloudAi) return null;
    return (
      <p role="status" className="mt-5 border-l-4 border-redpen pl-3 text-sm">
        Transcript analysis is switched off on this server, so results cover sound and screen only and confidence is low.
      </p>
    );
  }
  const text = {
    checking: "Connecting to the server…",
    waking: "Waking the server. Free hosting sleeps when idle, so this takes about a minute.",
    down: "The server did not respond after three minutes. Reload the page to try again.",
  }[server.state];
  return (
    <p role="status" className="mt-5 inline-block bg-highlight px-2 py-1">
      {text}
    </p>
  );
}

function Progress({ run, onRetry }: { run: Run; onRetry: () => void }) {
  if (run.state === "uploading")
    return (
      <Bar label={`Uploading: ${Math.round(run.fraction * 100)}%`} fraction={run.fraction} note="Keep this tab open until the upload finishes." />
    );
  if (run.state === "processing") {
    const job = run.job;
    const label = job ? STAGE_TEXT[job.stage] ?? job.stage : "Starting";
    const note = job?.waitSec ? `Waiting ${Math.ceil(job.waitSec)} s for the transcription service's rate limit.` : job?.message;
    return <Bar label={label} fraction={job?.progress ?? null} note={note} />;
  }
  if (run.state === "error")
    return (
      <div role="alert" className="max-w-[62ch] border-l-4 border-redpen pl-4">
        <p className="font-bold text-redpen">{run.message}</p>
        {run.lost && (
          <button type="button" onClick={onRetry} className="mt-3 border-2 border-ink px-4 py-1.5 font-bold hover:bg-highlight">
            Submit again
          </button>
        )}
      </div>
    );
  return null;
}

function Bar({ label, fraction, note }: { label: string; fraction: number | null; note?: string }) {
  return (
    <div className="max-w-[62ch]">
      <p className="font-bold">{label}</p>
      <div className="mt-2 h-2 w-full overflow-hidden bg-rule" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={fraction === null ? undefined : Math.round(fraction * 100)}>
        <div
          className={`h-full bg-ink ${fraction === null ? "w-1/3 animate-pulse" : "transition-[width] duration-500"}`}
          style={fraction === null ? undefined : { width: `${Math.max(2, fraction * 100)}%` }}
        />
      </div>
      {note && <p className="mt-2 text-sm text-pencil">{note}</p>}
    </div>
  );
}
