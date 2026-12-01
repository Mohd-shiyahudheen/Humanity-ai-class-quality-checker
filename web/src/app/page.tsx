"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
  { stage: "analysing_sound", text: "Listen for speech, pauses and noise" },
  { stage: "transcribing", text: "Transcribe what is said", ai: true },
  { stage: "labelling_speakers", text: "Work out who is speaking", ai: true },
  { stage: "analysing_screen", text: "Look at the screen" },
  { stage: "scoring_rubric", text: "Score the teaching practices", ai: true },
  { stage: "building_report", text: "Write the report" },
];

const CODE_KEY = "cq-access-code";
const mb = (bytes: number) => `${(bytes / 1048576).toFixed(bytes > 1048576 * 10 ? 0 : 1)} MB`;
const field = "block w-full rounded-md border border-ink/25 bg-panel px-3 py-2.5 hover:border-ink/50 focus:border-excellent focus:outline-none focus:ring-2 focus:ring-excellent/25";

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
  const resultsRef = useRef<HTMLElement>(null);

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

  // On small screens the report is below the form: bring it into view when it arrives.
  useEffect(() => {
    if (run.state === "done" && window.matchMedia("(max-width: 1023px)").matches) resultsRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [run.state]);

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
          if (err instanceof ApiError && err.code === "BAD_RESPONSE") return setRun({ state: "error", message: err.message });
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
    <div className="min-h-screen lg:grid lg:grid-cols-[25rem_1fr]">
      <aside className="border-b border-line bg-panel lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto lg:border-b-0 lg:border-r">
        <div className="px-6 py-8 sm:px-8 lg:py-10">
          <p className="text-sm font-bold text-muted">Class quality check</p>
          <h1 className="mt-2 text-[1.9rem] font-extrabold leading-[1.15] tracking-tight">How good was this class?</h1>
          <p className="mt-3 text-[0.95rem] text-muted">
            Submit a recording of an online class for children. You get a grade from Poor to Excellent, and every point
            in it is tied to a moment in the class.
          </p>
          <ServerNote server={server} />

          <div className="mt-8 space-y-6">
            <div>
              <label className="block text-sm font-bold" htmlFor="code">
                Access code
              </label>
              <input id="code" type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} className={`mt-1.5 ${field}`} />
              <p className="mt-1 text-xs text-muted">Provided by the organiser.</p>
            </div>

            <fieldset disabled={busy}>
              <legend className="text-sm font-bold">Recording</legend>
              <div className="mt-1.5 grid grid-cols-2 rounded-md bg-mist p-1 text-sm" role="radiogroup" aria-label="How to provide the recording">
                {(["file", "link"] as const).map((m) => (
                  <label key={m} className={`cursor-pointer rounded px-3 py-1.5 text-center has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-excellent ${mode === m ? "bg-panel font-bold shadow-sm ring-1 ring-line" : "text-muted hover:text-ink"}`}>
                    <input type="radio" name="mode" className="sr-only" checked={mode === m} onChange={() => setMode(m)} />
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
                  className={`mt-3 flex cursor-pointer flex-col gap-0.5 rounded-md border-2 border-dashed px-4 py-5 text-[0.95rem] has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-excellent ${
                    dragging ? "border-excellent bg-excellent/5" : "border-ink/25 hover:border-ink/50"
                  }`}
                >
                  <input key="file-input" type="file" accept="video/*,audio/*" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                  {file ? (
                    <>
                      <span className="font-bold break-all">{file.name}</span>
                      <span className="text-sm text-muted">{mb(file.size)}. Click to choose a different file.</span>
                    </>
                  ) : (
                    <>
                      <span className="font-bold">Drop a recording here, or click to choose</span>
                      <span className="text-sm text-muted">Video or audio{health ? `, up to ${health.limits.maxUploadMb} MB and ${health.limits.maxDurationMin} minutes` : ""}</span>
                    </>
                  )}
                </label>
              ) : (
                <div className="mt-3">
                  <input
                    key="link-input"
                    type="url"
                    inputMode="url"
                    placeholder="https://drive.google.com/file/d/…"
                    aria-label="Link to recording"
                    value={link}
                    onChange={(e) => setLink(e.target.value)}
                    className={field}
                  />
                  <p className="mt-1 text-xs text-muted">A direct https link to a media file, or a Google Drive file shared with &ldquo;Anyone with the link&rdquo;.</p>
                </div>
              )}
            </fieldset>

            <div>
              <button
                type="button"
                onClick={submit}
                disabled={busy || server.state !== "ready"}
                className="w-full rounded-md bg-ink px-6 py-3 font-bold text-panel hover:bg-ink/90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {busy ? "Assessing…" : "Assess this class"}
              </button>
              <p className="mt-2 text-xs text-muted">Usually takes 2 to 10 minutes. The recording is deleted from the server as soon as the assessment ends.</p>
            </div>
          </div>

          <div aria-live="polite" className="mt-8 empty:hidden">
            {(run.state === "uploading" || run.state === "processing") && <Steps run={run} steps={steps} />}
            {run.state === "error" && (
              <div role="alert" className="rounded-md bg-poor/8 p-4 ring-1 ring-poor/30">
                <p className="font-bold text-poor">{run.message}</p>
                {run.lost && (
                  <button type="button" onClick={submit} className="mt-3 rounded-md bg-panel px-4 py-1.5 text-sm font-bold ring-1 ring-ink/30 hover:ring-ink">
                    Submit again
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </aside>

      <main ref={resultsRef} className="px-6 py-10 sm:px-10 lg:px-14 lg:py-12">
        <div className="mx-auto max-w-5xl">{run.state === "done" ? <ReportView report={run.report} /> : <EmptyState busy={busy} />}</div>
      </main>
    </div>
  );
}

function EmptyState({ busy }: { busy: boolean }) {
  return (
    <section aria-label="What the report contains" className="max-w-3xl">
      <h2 className="text-2xl font-extrabold tracking-tight">{busy ? "Assessing the class…" : "The report appears here"}</h2>
      <p className="mt-2 text-muted">
        {busy ? "Follow the steps on the left. The report opens here when it is ready." : "It shows the grade, a timeline of the class, and the evidence for each point."}
      </p>
      <div className="relative mt-8 flex h-9 items-center justify-center bg-panel text-sm text-muted ring-1 ring-line" aria-hidden>
        {busy && <div className="absolute inset-y-0 left-0 w-1/3 animate-pulse bg-line" />}
        <span className="relative">Class timeline</span>
      </div>
      <dl className="mt-10 grid gap-8 sm:grid-cols-3">
        <div>
          <dt className="font-bold">What is said</dt>
          <dd className="mt-1 text-sm text-muted">Open questions, checks for understanding, praise, correction, recap, and how often children speak.</dd>
        </div>
        <div>
          <dt className="font-bold">How it sounds</dt>
          <dd className="mt-1 text-sm text-muted">Speech against background noise, and distortion. Volume, accent and language are ignored.</dd>
        </div>
        <div>
          <dt className="font-bold">What is on screen</dt>
          <dd className="mt-1 text-sm text-muted">Slides, whiteboards and worksheets, and black or frozen video.</dd>
        </div>
      </dl>
    </section>
  );
}

function ServerNote({ server }: { server: Server }) {
  if (server.state === "ready") {
    if (server.health.cloudAi) return null;
    return (
      <p role="status" className="mt-5 rounded-md bg-average/10 p-3 text-sm ring-1 ring-average/30">
        Transcript analysis is switched off on this server, so results cover sound and screen only, with low confidence.
      </p>
    );
  }
  const text = {
    checking: "Connecting to the server…",
    waking: "Waking the server. Free hosting sleeps when idle, so this takes about a minute.",
    down: "The server did not respond for three minutes. Reload the page to try again.",
  }[server.state];
  return (
    <p role="status" className="mt-5 rounded-md bg-mist p-3 text-sm ring-1 ring-line">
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
    <ol className="space-y-2.5 text-[0.95rem]" aria-label="Progress">
      {steps.map((s, i) => {
        const done = i < at;
        const active = i === at;
        return (
          <li key={s.stage} className="grid grid-cols-[1.25rem_1fr] gap-2">
            <span aria-hidden className="mt-1 flex h-4 w-4 items-center justify-center rounded-full text-[0.65rem] font-bold" style={{ background: done ? "var(--color-good)" : active ? "var(--color-ink)" : "var(--color-line)", color: "white" }}>
              {done ? "✓" : ""}
            </span>
            <div>
              <span className={active ? "font-bold" : done ? "" : "text-muted"}>
                {s.text}
                {done && <span className="sr-only"> (done)</span>}
              </span>
              {active && (
                <div className="mt-1.5">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-line" role="progressbar" aria-label={s.text} aria-valuemin={0} aria-valuemax={100} aria-valuenow={fraction === null ? undefined : Math.round(fraction * 100)}>
                    <div
                      className={`h-full rounded-full bg-ink ${fraction === null ? "w-1/4 animate-pulse" : "transition-[width] duration-500"}`}
                      style={fraction === null ? undefined : { width: `${Math.max(2, fraction * 100)}%` }}
                    />
                  </div>
                  {note && <p className="mt-1 text-xs text-muted">{note}</p>}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
