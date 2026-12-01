"use client";

import type { Improvement, Observation, Report } from "@/lib/schemas";
import { Margin } from "./Margin";

const fmt = (sec: number) => {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
};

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

export function ReportView({ report }: { report: Report }) {
  const v = report.verdict;
  return (
    <article aria-label="Assessment" className="max-w-[62ch]">
      <div className="relative">
        {v.kind === "label" && <Margin>{v.score} out of 100</Margin>}
        <Stamp text={v.kind === "label" ? v.label : "Cannot assess"} />
      </div>

      {v.kind === "cannot_assess" ? (
        <p className="mt-5 text-lg font-bold">{v.reason}</p>
      ) : (
        <>
          <p className="mt-5">
            <span className="font-bold">{CONFIDENCE[report.confidence.level]}.</span>{" "}
            <span className="text-pencil">{report.confidence.reasons.join(" ")}</span>
          </p>

          {report.strengths.length > 0 && (
            <Section title="What went well">
              <Marks items={report.strengths} tone="tick" />
            </Section>
          )}
          {report.improvements.length > 0 && (
            <Section title="What to improve">
              <Marks items={report.improvements} tone="redpen" />
            </Section>
          )}

          <Section title="How the score was built">
            <ul className="space-y-4">
              {report.dimensions.map((d) => (
                <li key={d.key} className="relative">
                  <Margin tone={d.score === null ? "pencil" : "redpen"}>{d.score === null ? "not marked" : `${d.score}`}</Margin>
                  <div className="flex items-baseline justify-between gap-4">
                    <span className={d.score === null ? "text-pencil" : "font-bold"}>{d.label}</span>
                    {d.score !== null && <span className="shrink-0 text-sm text-pencil">counts {Math.round(d.appliedWeight * 100)}%</span>}
                  </div>
                  {d.score !== null ? (
                    <div className="mt-1.5 h-1.5 bg-rule">
                      <div className="h-full bg-ink" style={{ width: `${Math.max(1, d.score)}%` }} />
                    </div>
                  ) : (
                    <p className="text-sm text-pencil">{d.missingReason}</p>
                  )}
                </li>
              ))}
            </ul>
          </Section>

          {report.timeline.length > 0 && (
            <Section title="Key moments">
              <ol className="space-y-2">
                {report.timeline.map((t, i) => (
                  <li key={i} className="relative">
                    <Margin>{fmt(t.atSec)}</Margin>
                    {t.text}
                  </li>
                ))}
              </ol>
            </Section>
          )}
        </>
      )}

      {report.measuredNotScored.length > 0 && (
        <Section title="Measured but not scored">
          <dl className="space-y-3">
            {report.measuredNotScored.map((m) => (
              <div key={m.name}>
                <dt>
                  <span className="font-bold">{m.name}:</span> {m.value}
                </dt>
                <dd className="text-sm text-pencil">{m.why}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}

      {report.coverage.length > 0 && (
        <Section title="What was examined">
          <ul className="space-y-2">
            {report.coverage.map((c) => (
              <li key={c.signal} className="relative">
                <Margin tone={c.status === "measured" ? "tick" : "pencil"}>
                  {c.status === "measured" ? "✓ examined" : c.status === "partial" ? "partly" : "not examined"}
                </Margin>
                <span className="font-bold">{c.signal}.</span> <span className="text-pencil">{c.note}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {report.limitations.length > 0 && (
        <Section title="Limitations">
          <ul className="list-disc space-y-1 pl-5 text-pencil">
            {report.limitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </Section>
      )}

      <p className="mt-10 text-sm text-pencil">
        {fmt(report.media.durationSec)} of {report.media.hasVideo ? "video" : "audio"}. Rubric {report.rubricVersion}
        {report.calibrated ? "" : ", not yet calibrated"}.
      </p>
      <button type="button" onClick={() => download(report)} className="mt-4 border-2 border-ink px-4 py-1.5 font-bold hover:bg-highlight">
        Download report (JSON)
      </button>
    </article>
  );
}

function Stamp({ text }: { text: string }) {
  return (
    <div className="relative -ml-3 inline-block px-8 py-4">
      <svg aria-hidden viewBox="0 0 220 90" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
        <path
          className="stamp-circle"
          d="M30 12 C 90 -4, 190 2, 208 34 C 222 62, 160 88, 96 86 C 36 84, 4 64, 10 40 C 14 22, 40 10, 70 8"
          fill="none"
          stroke="var(--color-redpen)"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
      <p className="font-hand relative text-5xl font-bold text-redpen sm:text-6xl">{text}</p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-12">
      <h3 className="mb-4 text-xl font-bold">{title}</h3>
      {children}
    </section>
  );
}

const TIME = /^(\d+:\d{2}(?::\d{2})?)\s+/;

/** One marked observation: timestamp in the margin, quote or value under the statement. */
function Marks({ items, tone }: { items: (Observation | Improvement)[]; tone: "tick" | "redpen" }) {
  return (
    <ul className="space-y-6">
      {items.map((o, i) => {
        const hasTime = o.atSec !== undefined && TIME.test(o.measure);
        const detail = hasTime ? o.measure.replace(TIME, "") : o.measure;
        return (
          <li key={i} className="relative">
            <Margin tone={tone}>{hasTime ? fmt(o.atSec!) : tone === "tick" ? "✓" : "✗"}</Margin>
            <p className="font-bold">{o.text}</p>
            <p className={`mt-1 border-l-2 pl-3 ${tone === "tick" ? "border-tick/50" : "border-redpen/50"}`}>{detail}</p>
            <p className="mt-1 text-pencil">{o.why}</p>
            {"action" in o && (
              <p className="mt-2">
                <span className="font-bold">Try this:</span> {o.action}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
