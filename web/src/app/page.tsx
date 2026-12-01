"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Margin } from "@/components/Margin";
import { ReportView } from "@/components/ReportView";
import { ApiError, getHealth, getJob, submitLink, uploadFile } from "@/lib/api";
import type { Health, JobStatus, Report, Stage } from "@/lib/schemas";

type Server = { state: "checking" } | { state: "waking" } | { state: "ready"; health: Health } | { state: "down" };
type Run =
  | { state: "idle" }
  | { state: "uploading"; fraction: number }
  | { state: "processing"; job: JobStatus | null }
  | { state: "done"; report: Report }
  | { state: "error"; message: string; lost?: boolean };

const STEPS: { stage: Stage; text: string; ai?: boolean }[] = [
  { stage: "receiving", text: "Receive the upload" },
  { stage: "downloading", text: "Download from the link" },
  { stage: "probing", text: "Check the file" },
  { stage: "analysing_sound", text: "Listen: speech, pauses and noise" },
  { stage: "transcribing", text: "Transcribe what is said", ai: true },
  { stage: "labelling_speakers", text: "Work out who is speaking", ai: true },
  { stage: "analysing_screen", text: "Look at the screen" },
  { stage: "scoring_rubric", text: "Score the teaching practices", ai: true },
  { stage: "building_report", text: "Write the report" },
];

const CODE_KEY = "cq-access-code";
const mb = (bytes: number) => `${(bytes / 1048576).toFixed(bytes > 1048576 * 10 ? 0 : 1)} MB`;

export default function Home() {
  const [server, setServer] = useState<Server>({ state: "checking" });
  const [code, setCode] = useState("");
  const [mode, setMode] = useState<"file" | "link">("file");
  const [file, setFile] = useState<File | null>(null);
  const [link, setLink] = useState("");
  const [dragging, setDragging] = useState(false);
  const [run, setRun] = useState<Run>({ state: "idle" });
  const [sentMode, setSentMode] = useState<"file" | "link">("file");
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
          if (err instanceof ApiError && err.code === "JOB_NOT_FOUND") return setRun({ state: "error", message: err.message, lost: true });
          // Rate limits and brief network blips: keep polling, more slowly.
          pollRef.current = setTimeout(tick, err instanceof ApiError && err.code === "RATE_LIMITED" ? 10_000 : 5000);
        }
      };
      void tick();
    },
    [code],
  );

  async function submit() {
    if (!code) return setRun({ state: "error", message: "Enter the access code first." });
    sessionStorage.setItem(CODE_KEY, code);
    setSentMode(mode);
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
  const health = server.state === "ready" ? server.health : null;
  const steps = STEPS.filter((s) => (s.ai ? health?.cloudAi !== false : true)).filter((s) =>
    sentMode === "file" ? s.stage !== "downloading" : s.stage !== "receiving",
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[minmax(13rem,1fr)_minmax(0,42rem)_minmax(15rem,1fr)]">
      <div aria-hidden className="hidden lg:block" />

      <main className="px-5 pb-24 pt-10 sm:px-8 lg:border-l-2 lg:border-redpen/45 lg:px-12 lg:pt-16">
        <header className="max-w-[60ch]">
          <h1 className="text-[2.1rem] font-bold leading-[1.15] sm:text-[2.6rem]">How good was this class?</h1>
          <p className="mt-4 text-pencil">
            Give it a recording of an online class for children. It rates the class Poor, Average, Good or Excellent, and
            marks up the evidence: what was said, when, and why it matters for a child&rsquo;s learning.
          </p>
          <ServerNote server={server} />
        </header>

        <section aria-label="Submit a recording" className="mt-12 space-y-9">
          <div className="relative">
            <Margin>from the organiser</Margin>
            <label className="block font-bold" htmlFor="code">
              Access code
            </label>
            <input
              id="code"
              type="password"
              autoComplete="off"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="mt-2 block w-full max-w-xs border-2 border-ink/25 bg-white px-3 py-2 hover:border-ink/50 focus:border-ink"
            />
          </div>

          <fieldset className="relative" disabled={busy}>
            <Margin>{health ? `up to ${health.limits.maxUploadMb} MB, ${health.limits.maxDurationMin} min` : "video or audio"}</Margin>
            <legend className="font-bold">Recording</legend>
            <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
              {(["file", "link"] as const).map((m) => (
                <label key={m} className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} className="h-4 w-4 accent-ink" />
                  {m === "file" ? "Upload a file" : "Paste a link"}
                </label>
              ))}
            </div>

            {mode === "file" ? (
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const f = e.dataTransfer.files[0];
                  if (f) setFile(f);
                }}
                className={`mt-4 flex cursor-pointer flex-col gap-1 border-2 border-dashed px-5 py-6 focus-within:outline focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-ink ${
                  dragging ? "border-ink bg-highlight/60" : "border-ink/30 bg-white hover:border-ink/60"
                }`}
              >
                <input type="file" accept="video/*,audio/*" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                {file ? (
                  <>
                    <span className="font-bold break-all">{file.name}</span>
                    <span className="text-sm text-pencil">{mb(file.size)}. Click to choose a different file.</span>
                  </>
                ) : (
                  <>
                    <span className="font-bold">Drop a recording here, or click to choose one</span>
                    <span className="text-sm text-pencil">MP4, MOV, WebM, M4A or MP3</span>
                  </>
                )}
              </label>
            ) : (
              <div className="mt-4">
                <input
                  type="url"
                  inputMode="url"
                  placeholder="https://drive.google.com/file/d/…"
                  aria-label="Link to recording"
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                  className="block w-full border-2 border-ink/25 bg-white px-3 py-2 hover:border-ink/50 focus:border-ink"
                />
                <p className="mt-2 text-sm text-pencil">
                  A direct https link to a video or audio file, or a Google Drive file shared with &ldquo;Anyone with the link&rdquo;.
                </p>
              </div>
            )}
          </fieldset>

          <div className="relative">
            <Margin tone="pencil">usually 2 to 10 minutes</Margin>
            <button
              type="button"
              onClick={submit}
              disabled={busy || server.state !== "ready"}
              className="border-2 border-ink bg-ink px-7 py-3 font-bold text-paper hover:bg-paper hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              Assess this class
            </button>
            <p className="mt-3 text-sm text-pencil">The recording is deleted from the server as soon as the assessment ends.</p>
          </div>
        </section>

        <section aria-live="polite" className="mt-14 empty:hidden">
          {(run.state === "uploading" || run.state === "processing") && <Steps run={run} steps={steps} />}
          {run.state === "error" && (
            <div role="alert" className="max-w-[60ch] border-l-4 border-redpen pl-4">
              <p className="font-bold text-redpen">{run.message}</p>
              {run.lost && (
                <button type="button" onClick={submit} className="mt-3 border-2 border-ink px-4 py-1.5 font-bold hover:bg-highlight">
                  Submit again
                </button>
              )}
            </div>
          )}
          {run.state === "done" && <ReportView report={run.report} />}
        </section>
      </main>

      <aside className="border-t-2 border-rule px-5 py-10 sm:px-8 lg:border-t-0 lg:px-8 lg:pt-16">
        <div className="lg:sticky lg:top-10 lg:max-w-xs">
          <h2 className="font-bold">What it checks</h2>
          <dl className="mt-4 space-y-4 text-[0.95rem]">
            <div>
              <dt className="font-bold">What is said</dt>
              <dd className="text-pencil">Open questions, checks for understanding, praise, correction, recap, and how often children speak.</dd>
            </div>
            <div>
              <dt className="font-bold">How it sounds</dt>
              <dd className="text-pencil">Speech against background noise, and distortion. Volume and accent are ignored.</dd>
            </div>
            <div>
              <dt className="font-bold">What is on screen</dt>
              <dd className="text-pencil">Slides, whiteboard and worksheets, and black or frozen video.</dd>
            </div>
          </dl>
          <p className="mt-6 text-[0.95rem] text-pencil">Every mark in the report points to a timestamp, a quote or a measured value.</p>
        </div>
      </aside>
    </div>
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

/** The pipeline as a checklist: done steps get a tick, the current step shows progress. */
function Steps({ run, steps }: { run: Extract<Run, { state: "uploading" | "processing" }>; steps: typeof STEPS }) {
  const job = run.state === "processing" ? run.job : null;
  const current = run.state === "uploading" ? "receiving" : (job?.stage ?? steps[0]!.stage);
  const at = Math.max(0, steps.findIndex((s) => s.stage === current));
  const fraction = run.state === "uploading" ? run.fraction : (job?.progress ?? null);
  const note =
    run.state === "uploading"
      ? `${Math.round(run.fraction * 100)}% sent. Keep this tab open until the upload finishes.`
      : job?.waitSec
        ? `Waiting ${Math.ceil(job.waitSec)} s for the AI service's rate limit.`
        : job?.message;

  return (
    <ol className="max-w-[60ch] space-y-2 pl-8" aria-label="Progress">
      {steps.map((s, i) => {
        const done = i < at;
        const active = i === at;
        return (
          <li key={s.stage} className="relative">
            {done && (
              <span aria-hidden className="font-hand absolute -left-8 top-0 text-xl leading-none text-tick">
                ✓
              </span>
            )}
            <span className={active ? "font-bold" : done ? "" : "text-pencil/70"}>
              {s.text}
              {done && <span className="sr-only"> (done)</span>}
            </span>
            {active && (
              <div className="mt-2">
                <div
                  className="h-1.5 w-full overflow-hidden bg-rule"
                  role="progressbar"
                  aria-label={s.text}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={fraction === null ? undefined : Math.round(fraction * 100)}
                >
                  <div
                    className={`h-full bg-ink ${fraction === null ? "w-1/4 animate-pulse" : "transition-[width] duration-500"}`}
                    style={fraction === null ? undefined : { width: `${Math.max(2, fraction * 100)}%` }}
                  />
                </div>
                {note && <p className="mt-1.5 text-sm text-pencil">{note}</p>}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
