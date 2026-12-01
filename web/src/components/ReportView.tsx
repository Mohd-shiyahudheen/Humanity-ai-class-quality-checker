import type { Improvement, Observation, Report } from "@/lib/schemas";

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

export function ReportView({ report }: { report: Report }) {
  const v = report.verdict;
  return (
    <article className="ruled max-w-[68ch] pb-6" aria-labelledby="report-heading">
      <h2 id="report-heading" className="sr-only">
        Assessment
      </h2>

      <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
        <Stamp text={v.kind === "label" ? v.label : "Cannot assess"} />
        {v.kind === "label" && (
          <p className="pb-3 text-pencil">
            <span className="text-2xl font-bold text-ink">{v.score}</span> / 100
          </p>
        )}
      </div>

      {v.kind === "cannot_assess" ? (
        <p className="mt-4 font-bold">{v.reason}</p>
      ) : (
        <>
          <p className="mt-4">
            <span className="font-bold">Confidence: {report.confidence.level}.</span>{" "}
            <span className="text-pencil">{report.confidence.reasons.join(" ")}</span>
          </p>

          <Section title="How the score was built">
            <ul className="space-y-3">
              {report.dimensions.map((d) => (
                <li key={d.key}>
                  <div className="flex items-baseline justify-between gap-4">
                    <span className={d.score === null ? "text-pencil" : "font-bold"}>{d.label}</span>
                    <span className="shrink-0 text-sm text-pencil">
                      {d.score === null ? "not measured" : `${d.score} / 100, weight ${Math.round(d.appliedWeight * 100)}%`}
                    </span>
                  </div>
                  {d.score !== null ? (
                    <div className="mt-1 h-1.5 bg-rule">
                      <div className="h-full bg-ink" style={{ width: `${d.score}%` }} />
                    </div>
                  ) : (
                    <p className="text-sm text-pencil">{d.missingReason}</p>
                  )}
                </li>
              ))}
            </ul>
          </Section>

          {report.strengths.length > 0 && (
            <Section title="What went well">
              <Observations items={report.strengths} tone="tick" />
            </Section>
          )}
          {report.improvements.length > 0 && (
            <Section title="What to improve">
              <Observations items={report.improvements} tone="redpen" />
            </Section>
          )}
          {report.timeline.length > 0 && (
            <Section title="Key moments">
              <ol className="space-y-1">
                {report.timeline.map((t, i) => (
                  <li key={i} className="grid grid-cols-[5rem_1fr] gap-3">
                    <span className="font-hand text-redpen">{fmt(t.atSec)}</span>
                    <span>{t.text}</span>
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
          <ul className="space-y-1">
            {report.coverage.map((c) => (
              <li key={c.signal}>
                <span className="font-bold">{c.signal}</span>{" "}
                <span className="text-pencil">
                  ({c.status === "measured" ? "measured" : c.status === "partial" ? "partly measured" : "not assessed"}): {c.note}
                </span>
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

      <p className="mt-8 text-sm text-pencil">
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
    <div className="relative inline-block px-7 py-3">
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
      <p className="relative font-hand text-4xl font-bold text-redpen sm:text-5xl">{text}</p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h3 className="mb-3 text-xl font-bold">{title}</h3>
      {children}
    </section>
  );
}

function Observations({ items, tone }: { items: (Observation | Improvement)[]; tone: "tick" | "redpen" }) {
  return (
    <ul className="space-y-4">
      {items.map((o, i) => (
        <li key={i} className="grid gap-x-4 sm:grid-cols-[8rem_1fr]">
          <span className={`font-hand ${tone === "tick" ? "text-tick" : "text-redpen"}`}>
            {o.atSec !== undefined ? `${fmt(o.atSec)} ` : ""}
            {o.measure}
          </span>
          <div>
            <p className="font-bold">{o.text}</p>
            <p className="text-pencil">{o.why}</p>
            {"action" in o && <p className="mt-1">Try: {o.action}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}
