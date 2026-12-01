"use client";

import { useState } from "react";
import { BAND_COLOR, fmt } from "@/lib/format";
import type { Improvement, Observation, Report } from "@/lib/schemas";
import { ClassTimeline } from "./ClassTimeline";
import { VerdictScale } from "./VerdictScale";

function download(report: Report) {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `class-assessment-${report.generatedAt.slice(0, 19).replace(/[:T]/g, "-")}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

const CONFIDENCE = { low: "Low confidence", medium: "Medium confidence", high: "High confidence" } as const;
const TIME = /^(\d+:\d{2}(?::\d{2})?)\s+/;

export function ReportView({ report }: { report: Report }) {
  const [selected, setSelected] = useState<number | null>(null);
  const v = report.verdict;
  const select = (sec: number) => {
    setSelected(sec);
    document.getElementById("class-timeline")?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  if (v.kind === "cannot_assess")
    return (
      <article aria-label="Assessment" className="max-w-2xl">
        <h2 className="text-4xl font-extrabold tracking-tight">Cannot assess</h2>
        <p className="mt-3 text-lg">{v.reason}</p>
        <p className="mt-2 text-muted">Check the file plays with sound and is at least a minute long, then submit it again.</p>
      </article>
    );

  return (
    <article aria-label="Assessment" className="space-y-12">
      <header>
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h2 className="text-5xl font-extrabold tracking-tight" style={{ color: BAND_COLOR[v.label] }}>
            {v.label}
          </h2>
          <p className="text-lg text-muted">
            <span className="font-bold text-ink">{v.score}</span> out of 100
          </p>
        </div>
        <div className="mt-5 max-w-xl">
          <VerdictScale score={v.score} label={v.label} bands={report.bands} />
        </div>
        <p className="mt-5 max-w-[68ch] text-[0.95rem]">
          <span className="font-bold">{CONFIDENCE[report.confidence.level]}.</span>{" "}
          <span className="text-muted">{report.confidence.reasons.join(" ")}</span>
        </p>
      </header>

      <section id="class-timeline" aria-labelledby="tl-h">
        <h3 id="tl-h" className="mb-3 text-lg font-bold">
          The class, minute by minute
        </h3>
        <ClassTimeline report={report} selected={selected} onSelect={setSelected} />
      </section>

      <div className="grid gap-12 lg:grid-cols-2 lg:gap-10">
        <section aria-labelledby="well-h">
          <h3 id="well-h" className="mb-4 text-lg font-bold">
            What went well
          </h3>
          {report.strengths.length ? <Marks items={report.strengths} tone="good" onSelect={select} /> : <Empty>No clear strengths were found.</Empty>}
        </section>
        <section aria-labelledby="improve-h">
          <h3 id="improve-h" className="mb-4 text-lg font-bold">
            What to improve
          </h3>
          {report.improvements.length ? (
            <Marks items={report.improvements} tone="poor" onSelect={select} />
          ) : (
            <Empty>No clear problems were found.</Empty>
          )}
        </section>
      </div>

      <section aria-labelledby="dims-h">
        <h3 id="dims-h" className="mb-4 text-lg font-bold">
          How the score was built
        </h3>
        <ul className="divide-y divide-line border-y border-line">
          {report.dimensions.map((d) => (
            <li key={d.key} className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-1 py-3 sm:grid-cols-[16rem_1fr_6rem]">
              <span className={d.score === null ? "text-muted" : "font-bold"}>{d.label}</span>
              {d.score !== null ? (
                <>
                  <span className="order-3 col-span-2 h-2 bg-line sm:order-none sm:col-span-1">
                    <span className="block h-full bg-ink" style={{ width: `${Math.max(1, d.score)}%` }} />
                  </span>
                  <span className="text-right text-sm">
                    <span className="font-bold">{d.score}</span>
                    <span className="text-muted"> ({Math.round(d.appliedWeight * 100)}%)</span>
                  </span>
                </>
              ) : (
                <span className="col-span-2 text-sm text-muted sm:col-span-2">Not scored. {d.missingReason}</span>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-muted">Score out of 100 and its share of the total. Dimensions that could not be measured are left out and the rest are rescaled.</p>
      </section>

      <div className="space-y-3">
        <Fold title={`All key moments (${report.timeline.filter((m) => m.kind !== "screen").length})`}>
          <ol className="space-y-2">
            {report.timeline
              .filter((m) => m.kind !== "screen")
              .map((m, i) => (
                <li key={i} className="grid grid-cols-[4.5rem_1fr] gap-3">
                  <button type="button" onClick={() => select(m.atSec)} className="text-left font-bold underline decoration-line underline-offset-4 hover:decoration-ink">
                    {fmt(m.atSec)}
                  </button>
                  <span>{m.text}</span>
                </li>
              ))}
          </ol>
        </Fold>
        <Fold title="Measured but not scored">
          <dl className="space-y-3">
            {report.measuredNotScored.map((m) => (
              <div key={m.name}>
                <dt>
                  <span className="font-bold">{m.name}:</span> {m.value}
                </dt>
                <dd className="text-sm text-muted">{m.why}</dd>
              </div>
            ))}
          </dl>
        </Fold>
        <Fold title="What was examined">
          <ul className="space-y-2">
            {report.coverage.map((c) => (
              <li key={c.signal}>
                <span className="font-bold">{c.signal}</span>{" "}
                <span className={c.status === "measured" ? "text-good" : "text-muted"}>
                  ({c.status === "measured" ? "examined" : c.status === "partial" ? "partly examined" : "not examined"})
                </span>
                <span className="block text-sm text-muted">{c.note}</span>
              </li>
            ))}
          </ul>
        </Fold>
        <Fold title="Limitations">
          <ul className="list-disc space-y-1 pl-5 text-muted">
            {report.limitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </Fold>
      </div>

      <footer className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line pt-6 text-sm text-muted">
        <button type="button" onClick={() => download(report)} className="rounded-md border border-ink/30 bg-panel px-4 py-2 font-bold text-ink hover:border-ink">
          Download report (JSON)
        </button>
        <span>
          {fmt(report.media.durationSec)} of {report.media.hasVideo ? "video" : "audio"}. Rubric {report.rubricVersion}
          {report.calibrated ? "." : ", not yet calibrated against labelled classes."}
        </span>
      </footer>
    </article>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-muted">{children}</p>;
}

function Fold({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-md bg-panel ring-1 ring-line">
      <summary className="flex items-center gap-2 px-4 py-3 font-bold hover:bg-mist/60">
        <span aria-hidden className="chevron inline-block text-muted transition-transform">
          ›
        </span>
        {title}
      </summary>
      <div className="border-t border-line px-4 py-4">{children}</div>
    </details>
  );
}

/** Evidence-backed observations: the time links to the timeline, the quote or value sits under the statement. */
function Marks({ items, tone, onSelect }: { items: (Observation | Improvement)[]; tone: "good" | "poor"; onSelect: (sec: number) => void }) {
  const color = tone === "good" ? "var(--color-good)" : "var(--color-poor)";
  return (
    <ul className="space-y-6">
      {items.map((o, i) => {
        const hasTime = o.atSec !== undefined && TIME.test(o.measure);
        const detail = hasTime ? o.measure.replace(TIME, "") : o.measure;
        return (
          <li key={i} className="border-l-[3px] pl-4" style={{ borderColor: color }}>
            <p className="font-bold leading-snug">{o.text}</p>
            <p className="mt-1.5 text-[0.95rem]">
              {hasTime && (
                <button
                  type="button"
                  onClick={() => onSelect(o.atSec!)}
                  className="mr-2 rounded bg-mist px-1.5 py-0.5 text-sm font-bold ring-1 ring-line hover:ring-ink"
                  aria-label={`Show ${fmt(o.atSec!)} on the timeline`}
                >
                  {fmt(o.atSec!)}
                </button>
              )}
              {detail}
            </p>
            <p className="mt-1.5 text-sm text-muted">{o.why}</p>
            {"action" in o && (
              <p className="mt-2 text-[0.95rem]">
                <span className="font-bold">Try this:</span> {o.action}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
