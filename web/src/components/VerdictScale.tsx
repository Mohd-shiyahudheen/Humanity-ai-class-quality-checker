import { BAND_COLOR } from "@/lib/format";
import type { Label, Report } from "@/lib/schemas";

/** The four bands drawn to scale, with a marker at the score, so closeness to a boundary is visible. */
export function VerdictScale({ score, label, bands }: { score: number; label: Label; bands: Report["bands"] }) {
  const segments: { label: Label; from: number; to: number }[] = [
    { label: "Poor", from: 0, to: bands.Average },
    { label: "Average", from: bands.Average, to: bands.Good },
    { label: "Good", from: bands.Good, to: bands.Excellent },
    { label: "Excellent", from: bands.Excellent, to: 100 },
  ];
  return (
    <div className="relative pt-7" role="img" aria-label={`Score ${score} out of 100, in the ${label} band`}>
      <div className="scale-marker absolute top-0 -translate-x-1/2 text-center" style={{ left: `${score}%` }}>
        <span className="block text-sm font-bold leading-none">{score}</span>
        <span className="mx-auto mt-1 block h-0 w-0 border-x-[6px] border-t-[7px] border-x-transparent border-t-ink" />
      </div>
      <div className="flex h-3 gap-[3px]">
        {segments.map((s) => (
          <div
            key={s.label}
            className="h-full"
            style={{ width: `${s.to - s.from}%`, background: BAND_COLOR[s.label], opacity: s.label === label ? 1 : 0.28 }}
          />
        ))}
      </div>
      <div className="mt-1.5 flex gap-[3px] text-xs">
        {segments.map((s) => (
          <span key={s.label} style={{ width: `${s.to - s.from}%` }} className={s.label === label ? "font-bold" : "text-muted"}>
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}
