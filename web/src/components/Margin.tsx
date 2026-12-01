/**
 * A red-pen note. On wide screens it sits in the page margin, left of the red line,
 * level with the content it annotates; on narrow screens it sits inline above it.
 */
export function Margin({ children, tone = "redpen" }: { children: React.ReactNode; tone?: "redpen" | "tick" | "pencil" }) {
  const color = tone === "tick" ? "text-tick" : tone === "pencil" ? "text-pencil" : "text-redpen";
  return (
    <span className={`font-hand block text-base leading-snug ${color} lg:absolute lg:right-full lg:top-0 lg:mr-[4.5rem] lg:w-40 lg:text-right`}>
      {children}
    </span>
  );
}
