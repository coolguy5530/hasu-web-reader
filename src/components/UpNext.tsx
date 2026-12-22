import type React from "react";
import { ExternalLink, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { jstDate } from "../live/format";
import { liveTarget, type StoryLive, type TimelineItem } from "../storyTimeline";
import { TAP_44_SMALL } from "./readerFocus";

const BASE = import.meta.env.BASE_URL;

/**
 * The reader's "Up next" near the end of a part (src/App.tsx: its last UP_NEXT_LINES lines): what comes after it in the
 * story's timeline (src/storyTimeline.ts), with its thumbnail. The next part of the chapter, the next chapter's first
 * part, or the Fes×LIVE that was streamed before it, as the live viewer's Up next (src/live/LiveViewer.tsx) and the MV
 * player's (the next song, its jacket) offer what follows near their end. The card's look is the MV player's: the
 * thumbnail, "Up next" over the title, and an X that hides it for this part. A part opens in the reader in place
 * (`onOpenPart`; the link is the part's own for a new tab); a live opens the 3D viewer, and under it a small "Or read on"
 * link keeps the part after it one tap away.
 */
export function UpNextCard({
  item,
  passed,
  partAfterLive = null,
  currentSeriesId,
  onOpenPart,
  onDismiss,
  compact = false,
  className = "",
}: {
  item: TimelineItem;
  /** Fes×LIVEs streamed in between that the 3D viewer doesn't have: named on the card ("after …") */
  passed: StoryLive[];
  /** when the next thing is a live: the part after it, offered as a small second link so the reader can step on */
  partAfterLive?: Extract<TimelineItem, { kind: "part" }> | null;
  /** the series of the part being read: the next part of the same chapter reads "PART n", another chapter's names it */
  currentSeriesId: number | null;
  onOpenPart: (scriptId: string) => void;
  onDismiss: () => void;
  /** a phone's stage outside full screen is short: one row (a small thumbnail, "Up next · title", the X), the sub line
   *  and "Or read on" left to the script's foot, which has the next part beside the live */
  compact?: boolean;
  className?: string;
}) {
  let href: string;
  let thumb: string | null;
  let title: string;
  let sub: string;
  let wide = true;
  let external = false;
  if (item.kind === "part") {
    const { series, part } = item;
    href = `${BASE}?story=${part.slug}`;
    thumb = part.thumbnail ? assetUrl(part.thumbnail) : null;
    const chapter = series.titleEn ?? series.title;
    if (series.id === currentSeriesId) {
      title = part.label;
      sub = chapter;
    } else {
      title = `${[series.yearText, series.monthText].filter(Boolean).join(" ")}: ${chapter}`;
      sub = `Next chapter · ${part.label}`;
    }
  } else {
    const { live } = item;
    // nextItem offers only a live that opens somewhere: the 3D viewer, or YouTube in a new tab
    const target = liveTarget(live)!;
    href = target.href;
    external = target.external;
    thumb = live.thumbnail ? assetUrl(`/assets/${live.thumbnail}`) : null;
    title = live.name;
    sub = `Fes×LIVE · ${jstDate(live.liveStart)}${external ? " · YouTube" : ""}`;
    wide = false;
  }
  // a part opens in place (a modified click follows the link: a new tab or window)
  const openInPlace = (scriptId: string) => (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onOpenPart(scriptId);
  };
  // a live the viewer doesn't have still happened here: say so, so the next part reads as after it
  if (passed.length) sub = `After ${passed.map((l) => l.name).join(", ")} (not in the 3D viewer)`;
  if (compact)
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className={`items-center gap-1 rounded-lg bg-black/75 py-1 pl-1 pr-0.5 text-xs text-slate-200 shadow-lg backdrop-blur ${className}`}
      >
        <a
          href={href}
          {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          onClick={item.kind === "part" ? openInPlace(item.part.scriptId) : undefined}
          aria-label={`Up next: ${title}${external ? " (YouTube)" : ""}`}
          className="flex min-w-0 flex-1 items-center gap-2 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
        >
          <span className={`h-7 shrink-0 overflow-hidden rounded-sm bg-slate-800 ${wide ? "aspect-[828/238]" : "aspect-video"}`}>
            {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />}
          </span>
          <span className="min-w-0 truncate">
            <span className="text-[10px] font-medium uppercase tracking-wide text-action">Up next</span>
            <span lang={item.kind === "live" ? "ja" : undefined} className={`ml-1.5 text-[13px] font-medium text-white ${item.kind === "live" ? "font-jp" : ""}`}>
              {title}
            </span>
            {external && <ExternalLink className="ml-1 inline h-3 w-3 align-[-1px] text-slate-400" aria-hidden />}
          </span>
        </a>
        <button
          type="button"
          onClick={onDismiss}
          className={`shrink-0 rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white ${TAP_44_SMALL}`}
          aria-label="Hide Up next"
          title="Hide Up next"
        >
          <X size={13} />
        </button>
      </div>
    );
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`flex-wrap items-center gap-x-1 gap-y-0.5 rounded-lg bg-black/75 p-1.5 text-xs text-slate-200 shadow-lg backdrop-blur ${className}`}
    >
      <a
        href={href}
        {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        onClick={item.kind === "part" ? openInPlace(item.part.scriptId) : undefined}
        className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-md pr-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
      >
        {/* a part's thumbnail is the game's 828 x 238 strip, a live's the archive's 16:9 */}
        <span className={`h-12 shrink-0 overflow-hidden rounded bg-slate-800 ${wide ? "aspect-[828/238]" : "aspect-video"}`}>
          {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />}
        </span>
        <span className="min-w-0">
          <span className="block text-[11px] font-medium uppercase tracking-wide text-action">Up next</span>
          <span lang={item.kind === "live" ? "ja" : undefined} className={`block truncate text-sm font-medium text-white group-hover:underline group-hover:underline-offset-4 ${item.kind === "live" ? "font-jp" : ""}`}>
            {title}
          </span>
          <span className="block truncate text-[11px] text-slate-400">{sub}</span>
        </span>
      </a>
      <button
        type="button"
        onClick={onDismiss}
        className={`shrink-0 self-start rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white ${TAP_44_SMALL}`}
        aria-label="Hide Up next"
        title="Hide Up next"
      >
        <X size={14} />
      </button>
      {partAfterLive && (
        // under the live's title, past its thumbnail: one short line, so the card stays small on a phone
        <a
          href={`${BASE}?story=${partAfterLive.part.slug}`}
          onClick={openInPlace(partAfterLive.part.scriptId)}
          className="basis-full truncate rounded pb-0.5 pl-[calc(3rem*16/9_+_0.625rem)] text-[11px] text-slate-300 underline decoration-slate-500 underline-offset-2 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
        >
          Or read on: {partLabel(partAfterLive, currentSeriesId)}
        </a>
      )}
    </div>
  );
}

/** A part as the second link names it: "ED" in the same chapter, "103期 November PART 1" in the next. */
function partLabel({ series, part }: Extract<TimelineItem, { kind: "part" }>, currentSeriesId: number | null) {
  return series.id === currentSeriesId ? part.label : [series.yearText, series.monthText, part.label].filter(Boolean).join(" ");
}
