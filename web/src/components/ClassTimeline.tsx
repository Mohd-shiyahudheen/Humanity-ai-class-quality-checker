"use client";

import { fmt } from "@/lib/format";
import type { Report } from "@/lib/schemas";

type Moment = Report["timeline"][number];

const DOT: Record<string, string> = {
  strength: "var(--color-good)",
  concern: "var(--color-poor)",
  neutral: "var(--color-muted)",
};

/**
 * The whole class as one band. Quiet stretches are hatched, long teacher talk is shaded,
 * quoted moments are pins above the band and screen changes are ticks below it.
 */
export function ClassTimeline({
  report,
  selected,
  onSelect,
}: {
  report: Report;
  selected: number | null;
  onSelect: (atSec: number | null) => void;
}) {
  const total = Math.max(1, report.media.durationSec);
  const at = (sec: number) => `${Math.min(100, (sec / total) * 100)}%`;
  const width = (m: Moment) => `${Math.max(0.6, ((m.durationSec ?? 0) / total) * 100)}%`;
  const spans = report.timeline.filter((m) => m.durationSec && (m.kind === "quiet" || m.kind === "concern"));
  const pins = report.timeline.filter((m) => m.kind === "strength" || m.kind === "concern" || m.kind === "neutral");
  const ticks = report.timeline.filter((m) => m.kind === "screen");
  const current = report.timeline.find((m) => m.atSec === selected && m.kind !== "screen");

  return (
    <figure>
      <div className="relative mx-2 h-28">
        {/* Pins: quoted moments. */}
        {pins.map((m, i) => {
          const isSel = m.atSec === selected;
          return (
            <button
              key={`p${i}`}
              type="button"
              onClick={() => onSelect(isSel ? null : m.atSec)}
              aria-label={`${fmt(m.atSec)}: ${m.text}`}
              aria-pressed={isSel}
              className="group absolute top-0 flex h-14 w-5 -translate-x-1/2 flex-col items-center"
              style={{ left: at(m.atSec) }}
            >
              <span
                className={`block rounded-full border-2 border-panel transition-transform ${isSel ? "h-5 w-5 scale-110" : "h-3.5 w-3.5 group-hover:scale-125"}`}
                style={{ background: DOT[m.kind] }}
              />
              <span className="block w-px flex-1" style={{ background: DOT[m.kind], opacity: isSel ? 1 : 0.5 }} />
            </button>
          );
        })}

        {/* The band. */}
        <div className="absolute inset-x-0 top-14 h-9 overflow-hidden bg-panel ring-1 ring-line">
          {spans.map((m, i) => (
            <div
              key={`s${i}`}
              title={`${fmt(m.atSec)}: ${m.text}`}
              className={`absolute inset-y-0 ${m.kind === "quiet" ? "hatch" : ""}`}
              style={{ left: at(m.atSec), width: width(m), background: m.kind === "concern" ? "color-mix(in srgb, var(--color-poor) 22%, transparent)" : undefined }}
            />
          ))}
          {selected !== null && <div className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: at(selected) }} />}
        </div>

        {/* Screen changes. */}
        {ticks.map((m, i) => (
          <span key={`t${i}`} title={`${fmt(m.atSec)}: screen changes`} className="absolute top-[5.6rem] h-2.5 w-px bg-ink/50" style={{ left: at(m.atSec) }} />
        ))}
      </div>

      <div className="mx-2 flex justify-between text-xs text-muted" aria-hidden>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <span key={f}>{fmt(total * f)}</span>
        ))}
      </div>

      <figcaption className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
        <Key swatch={<span className="h-2.5 w-2.5 rounded-full bg-good" />}>went well</Key>
        <Key swatch={<span className="h-2.5 w-2.5 rounded-full bg-poor" />}>needs work</Key>
        <Key swatch={<span className="h-3 w-5 ring-1 ring-line hatch" />}>quiet stretch</Key>
        {spans.some((m) => m.kind === "concern") && (
          <Key swatch={<span className="h-3 w-5" style={{ background: "color-mix(in srgb, var(--color-poor) 22%, transparent)" }} />}>long teacher talk</Key>
        )}
        {ticks.length > 0 && <Key swatch={<span className="h-3 w-px bg-ink/50" />}>screen changes</Key>}
      </figcaption>

      <p className="mt-4 min-h-[3rem] border-l-[3px] pl-3 text-[0.95rem]" style={{ borderColor: current ? DOT[current.kind] : "var(--color-line)" }} aria-live="polite">
        {current ? (
          <>
            <span className="font-bold">{fmt(current.atSec)}</span> {current.text}
          </>
        ) : (
          <span className="text-muted">Select a pin to see what happened at that moment.</span>
        )}
      </p>
    </figure>
  );
}

function Key({ swatch, children }: { swatch: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="inline-flex w-5 justify-center">{swatch}</span>
      {children}
    </span>
  );
}
