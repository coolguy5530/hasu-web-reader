import type { CSSProperties } from "react";

/**
 * The site's loading pill: a label with its three dots, and a bar filled to `pct` (0..100) with the percent (or
 * `detail`) beside it, or sliding where nothing reports progress (`pct` null). After Project SEKAI's client (7.2.0), whose
 * loading indicator the gacha copies (src/gacha/loading.tsx, docs/gacha.md "Loading"): `light` is that look, over the
 * gacha's screens; `dark` is the choreo viewer's, over its stage (what was switched on or cast loading, LiveViewer.tsx),
 * and `compact` its short form in the stage's row of status pills. Placed by `className` / `style`.
 */
export function PillView({
  shown,
  label,
  pct,
  detail,
  announcePct = pct !== null,
  tone = "light",
  compact = false,
  className = "",
  style,
}: {
  shown: boolean;
  label: string;
  pct: number | null;
  /** beside the bar instead of the percent (the viewer's "4.5 / 13.3 MB"); not drawn when compact */
  detail?: string;
  /** say the percent to screen readers (the gacha hub's pill doesn't while one of its tasks can't tell) */
  announcePct?: boolean;
  tone?: "light" | "dark";
  compact?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const light = tone === "light";
  const text = light ? "font-sans text-[11px] font-medium tracking-wide text-[#5E6C75]" : "text-xs";
  const aside = detail ?? (pct !== null ? `${pct}%` : null);
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={shown ? `${label} ${announcePct && pct !== null ? `${pct}%` : ""}`.trim() : undefined}
      aria-hidden={!shown || undefined}
      className={`pointer-events-none flex min-w-0 items-center transition-opacity duration-200 ${
        light
          ? "gap-2.5 rounded-full bg-white/95 py-2 pl-3.5 pr-3 shadow-lg"
          : compact
            ? "gap-1.5 rounded bg-black/70 px-1.5 py-0.5 text-slate-300"
            : "gap-2.5 rounded-full border border-slate-700/80 bg-slate-950/85 px-3 py-1 text-slate-200 shadow-lg backdrop-blur-sm"
      } ${shown ? "opacity-100" : "opacity-0"} ${className}`}
      style={style}
    >
      <span className={`flex min-w-0 items-baseline ${text}`}>
        <span className="truncate">{label}</span>
        <span aria-hidden className="ml-0.5 inline-flex shrink-0 gap-0.5">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className={`inline-block h-1 w-1 rounded-full motion-safe:animate-pulse ${light ? "bg-[#5E6C75]" : "bg-current"}`}
              style={{ animationDelay: `${i * 333}ms` }}
            />
          ))}
        </span>
      </span>
      <span
        className={`relative h-1.5 shrink-0 overflow-hidden rounded-full ${light ? "bg-[#5E6C75]/15" : "bg-white/15"} ${compact ? "w-12" : "w-20"}`}
        role="progressbar"
        aria-label={label}
        {...(pct !== null ? { "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct } : {})}
      >
        {pct === null ? (
          <span className="absolute inset-y-0 w-1/3 rounded-full bg-action-gradient motion-safe:animate-[loadSlide_1.1s_ease-in-out_infinite]" />
        ) : (
          <span className="absolute inset-y-0 left-0 rounded-full bg-action-gradient transition-[width] duration-200" style={{ width: `${pct}%` }} />
        )}
      </span>
      {aside !== null && !compact && (
        <span className={`shrink-0 tabular-nums ${light ? "w-8 text-right font-sans text-[11px] text-[#5E6C75]" : "text-xs text-slate-400"}`}>{aside}</span>
      )}
    </div>
  );
}
