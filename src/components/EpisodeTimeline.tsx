import React, { useState } from "react";
import { Bookmark, Check, ExternalLink, Lock, Play } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import type { StoryIndexPart, StoryIndexSeries } from "../types/storyIndex";
import { liveLabels, liveTarget, targetAttrs, type StoryLive } from "../storyTimeline";
import type { EpisodeSummary } from "../types/scenario";
import { isMidPart, type LibraryV1 } from "../readerLibrary";
import { FOCUS_INSET } from "./readerFocus";
import { EdgeArrows, useEdgeEnds } from "./EdgeArrows";
import { useTermLabel } from "../i18n/terms";
import { useUiLang } from "../i18n/lang";
import { slugForScriptId } from "../storySlug";
import { isJapanese } from "../i18n/liveNames";
import { DownloadButton, type DownloadItem } from "../downloads/DownloadButton";

/** A part as a download (src/downloads): its English name under its episode's, its picture for the Downloads tab. */
export function partDownloadItem(s: StoryIndexSeries, p: StoryIndexPart): DownloadItem {
  const group = s.titleEn ?? s.title;
  return { key: p.slug, title: `${group} · ${p.titleEn ?? p.label}`, group, thumb: p.thumbnail?.replace(/^\/assets\//, "") };
}

/**
 * The same from the reader's catalog entry, for the reader's own Download (the story index loads only near a part's
 * end): the catalog's names are the index's (scripts/build_scenarios.py episode_metadata), and every part's picture in
 * the index is `story/activity_record/parts/<script id>.webp`.
 */
export function episodeDownloadItem(ep: EpisodeSummary): DownloadItem {
  const group = ep.seriesTitleEn;
  return { key: ep.slug ?? slugForScriptId(ep.scriptId), title: `${group} · ${ep.partTitleEn}`, group, thumb: `story/activity_record/parts/${ep.scriptId}.webp` };
}

/**
 * The episode picker, laid out like the game's 活動記録 screen turned sideways: per monthly episode a
 * header over its card art, then a horizontal timeline with one node per part, the part's thumbnail
 * above the node and "PART n" below. Parts that aren't compiled into the reader yet are shown locked.
 * Data: public/data/story_index.json (scripts/build_story_index.py, from the game's AdvSeries /
 * AdvDatas tables and image_record_monthly_* art).
 */
export const EpisodeTimeline: React.FC<{
  series: StoryIndexSeries[];
  catalog: EpisodeSummary[];
  activeScriptId: string | null;
  library: LibraryV1;
  onSelect: (ep: EpisodeSummary) => void;
  onPrewarm: (ep: EpisodeSummary) => void;
  formatDuration: (sec: number) => string;
}> = ({ series, catalog, activeScriptId, library, onSelect, onPrewarm, formatDuration }) => {
  const termLabel = useTermLabel();
  const byScript = new Map(catalog.map((ep) => [ep.scriptId, ep]));
  const readable = new Set(byScript.keys());
  // monthly episodes that have at least one readable part, in the game's order
  const indexed = series.filter((s) => s.parts.some((p) => byScript.has(p.scriptId)));
  // catalog episodes the index doesn't cover (or every episode, if it failed to load) still get a
  // timeline, built from the catalog (no art)
  const covered = new Set(indexed.flatMap((s) => s.parts.map((p) => p.scriptId)));
  const fallback = new Map<string, StoryIndexSeries>();
  for (const ep of catalog) {
    if (covered.has(ep.scriptId)) continue;
    let s = fallback.get(ep.seriesId);
    if (!s) {
      s = {
        id: Number(ep.seriesId), segment: 0, fiscalYear: 0, yearText: ep.term, monthText: ep.month,
        title: ep.seriesTitleJp, description: ep.descriptionJp, titleEn: ep.seriesTitleEn,
        descriptionEn: ep.descriptionEn, card: null, cardShape: "wide", parts: [],
      };
      fallback.set(ep.seriesId, s);
    }
    s.parts.push({ scriptId: ep.scriptId, slug: ep.slug ?? ep.scriptId, label: ep.partTitleJp, number: "", thumbnail: null,
      available: true, titleEn: ep.partTitleEn });
  }
  const shown = [...indexed, ...fallback.values()];

  return (
    <div className="flex flex-col gap-4">
      {shown.map((s) => {
        const firstEp = s.parts.map((p) => byScript.get(p.scriptId)).find(Boolean);
        return (
          <section key={s.id} className="relative overflow-hidden rounded-2xl border border-slate-800 bg-slate-950/70">
            {/* header over the series card art, faded like the app */}
            <div className="relative px-4 pt-3 pb-2">
              {s.card && (
                <img
                  src={assetUrl(s.card)}
                  alt=""
                  aria-hidden="true"
                  loading="lazy"
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover object-[50%_20%] opacity-25"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-r from-slate-950/95 via-slate-950/70 to-slate-950/30" />
              <div className="relative flex items-baseline gap-3">
                <div className="shrink-0 text-action leading-tight">
                  <div className="text-[11px] font-medium">{termLabel(s.yearText)}</div>
                  <div className="text-base font-medium">{s.monthText}</div>
                </div>
                <div className="min-w-0">
                  {/* English title and synopsis from Hasu-KO where it has them (scripts/hasuko_series_en.py) */}
                  <div className="text-sm font-medium text-white">
                    <span lang="ja">{s.title}</span>
                    {(s.titleEn ?? firstEp?.seriesTitleEn) && (
                      <span className="ml-2 font-medium text-slate-300">{s.titleEn ?? firstEp?.seriesTitleEn}</span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-400 line-clamp-2" lang={s.descriptionEn ? "en" : "ja"}>
                    {s.descriptionEn ?? s.description}
                  </div>
                </div>
              </div>
            </div>

            <div className="px-4 pb-3">
              <PartTimeline
                series={s}
                readable={readable}
                catalogByScript={byScript}
                activeScriptId={activeScriptId}
                library={library}
                onSelect={(id) => { const ep = byScript.get(id); if (ep) onSelect(ep); }}
                onPrewarm={(id) => { const ep = byScript.get(id); if (ep) onPrewarm(ep); }}
                formatDuration={formatDuration}
              />
            </div>
          </section>
        );
      })}
    </div>
  );
};

/**
 * One series' parts as a horizontal timeline: the part's thumbnail above its node on the line,
 * "PART n" below. Parts the reader has are clickable (buttons, or links with `hrefFor`); the others
 * are shown locked. Reading progress (src/readerLibrary.ts) shows as a bar under a part left mid-way
 * and a check on the node of a finished one, with a chip for the part's bookmarks. A Fes×LIVE
 * streamed between two parts (`lives`, src/storyTimeline.ts) is a stop of its own on the line, after
 * the part it followed: its archive thumbnail, a play mark on the line, and its date.
 */
export const PartTimeline: React.FC<{
  series: StoryIndexSeries;
  /** the parts the reader can open */
  readable: Set<string>;
  /** the reader's catalog entries, for each part's length and English title (the front page has none) */
  catalogByScript?: Map<string, EpisodeSummary>;
  activeScriptId: string | null;
  library: LibraryV1;
  onSelect?: (scriptId: string) => void;
  onPrewarm?: (scriptId: string) => void;
  /** links instead of buttons (the front page: the reader's own link for each part) */
  hrefFor?: (part: StoryIndexPart) => string;
  formatDuration?: (sec: number) => string;
  /** the Fes×LIVEs after each part, by script id */
  lives?: Map<string, StoryLive[]>;
}> = ({ series: s, readable, catalogByScript: byScript, activeScriptId, library, onSelect, onPrewarm, hrefFor, formatDuration, lives }) => {
  const lang = useUiLang();
  const [rowEl, setRowEl] = useState<HTMLDivElement | null>(null);
  const paging = useEdgeEnds(rowEl);
  const stops: ({ part: StoryIndexPart } | { live: StoryLive })[] = s.parts.flatMap((part) => [
    { part },
    ...(lives?.get(part.scriptId) ?? []).map((live) => ({ live })),
  ]);
  return (
    // paging arrows for a mouse where the parts run past the edge (EdgeArrows), over the thumbnails' row
    <div className="relative">
      <EdgeArrows ends={paging.ends} page={paging.page} labels={["Earlier parts", "Later parts"]} className="top-1" />
      <div ref={setRowEl} className="overflow-x-auto">
        <div className="flex gap-3">
          {stops.map((stop, i) => {
            // each column draws its stretch of the line (bridging the gap)
            const line = (
              <span
                className={`absolute top-1/2 h-0.5 -translate-y-1/2 bg-action/50 ${i === 0 ? "left-0" : "-left-1.5"} ${
                  i === stops.length - 1 ? "right-0" : "-right-1.5"
                }`}
              />
            );
            if ("live" in stop) return <LiveStop key={stop.live.archiveId} live={stop.live} line={line} />;
            const p = stop.part;
            const ep = byScript?.get(p.scriptId);
            const canOpen = readable.has(p.scriptId);
            const selected = p.scriptId === activeScriptId;
            const progress = canOpen ? library.progress[p.scriptId] : undefined;
            const finished = Boolean(progress?.finished);
            const midway = isMidPart(progress);
            const bookmarks = canOpen ? library.bookmarks.filter((b) => b.scriptId === p.scriptId).length : 0;
            const progressNote = midway ? ` · line ${progress.lineNumber} of ${progress.totalTurns}` : finished ? " · read" : "";
            const num = p.label.replace(/^PART\s*/i, "");
            const isPartN = /^PART\s*\d+$/i.test(p.label);
            const shownLabel = lang === "en" ? (p.titleEn ?? p.label) : p.label;
            const className = `group relative flex min-w-0 flex-1 flex-col items-center rounded-xl text-center ${
              canOpen ? "" : "cursor-not-allowed"
            } ${FOCUS_INSET}`;
            const title = canOpen ? `${ep?.partTitleEn ?? p.titleEn ?? p.label}${progressNote}` : `${p.label}: not in the reader yet`;
            const body = (
              <>
                <div
                  className={`relative aspect-[828/238] w-full overflow-hidden rounded-xl border transition ${
                    selected
                      ? "border-action shadow-[0_0_18px_var(--tw-shadow-color)] shadow-action/45"
                      : canOpen
                        ? "border-slate-700 group-hover:border-action/50"
                        : "border-slate-800"
                  }`}
                >
                  {!p.thumbnail && <span className="absolute inset-0 bg-slate-900" />}
                  {p.thumbnail && (
                    <img
                      src={assetUrl(p.thumbnail)}
                      alt=""
                      loading="lazy"
                      className={`h-full w-full object-cover transition ${canOpen ? "group-hover:scale-[1.03]" : "opacity-35 grayscale"}`}
                    />
                  )}
                  {!canOpen && (
                    <span className="absolute inset-0 flex items-center justify-center text-slate-400">
                      <Lock className="h-4 w-4" />
                    </span>
                  )}
                  {bookmarks > 0 && (
                    <span
                      className="absolute left-1 top-1 inline-flex items-center gap-0.5 rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-medium leading-none text-action"
                      title={`${bookmarks} bookmark${bookmarks === 1 ? "" : "s"}`}
                    >
                      <Bookmark className="h-2.5 w-2.5 fill-current" />
                      {bookmarks}
                    </span>
                  )}
                  {midway && (
                    <span className="absolute inset-x-0 bottom-0 h-1.5 bg-black/70">
                      <span
                        className="block h-full bg-action-gradient"
                        style={{ width: `${Math.max(4, (100 * progress.lineNumber) / progress.totalTurns)}%` }}
                      />
                    </span>
                  )}
                </div>
                {/* node on the line */}
                <span aria-hidden="true" className="relative mt-1.5 flex w-full justify-center">
                  {line}
                  <span
                    className={`relative z-10 flex h-[15px] w-[15px] items-center justify-center rounded-full border-2 ${
                      // the part being read solid; a finished one a lighter fill, so the two stay apart
                      selected
                        ? "border-transparent bg-action-gradient bg-origin-border text-white"
                        : finished
                          ? "border-action/60 bg-action/45 text-white"
                          : canOpen
                            ? "border-action bg-slate-950 group-hover:bg-action/40"
                            : "border-slate-600 bg-slate-950"
                    }`}
                  >
                    {finished && <Check className="h-2.5 w-2.5 stroke-[3.5]" />}
                  </span>
                </span>
                {/* (px-7 where the download sits at the column's foot: the centred text wraps short of it) */}
                <span className={`mt-1 font-medium ${canOpen ? "px-7 text-action" : "text-slate-500"}`}>
                  {isPartN ? (
                    <>
                      <span className="text-[10px] tracking-wider">PART</span>
                      <span className="ml-0.5 text-lg leading-none">{num}</span>
                    </>
                  ) : (
                    // a part named in Japanese (102期's 第1話『…』) by its English title in English
                    <span className="text-xs" lang={isJapanese(shownLabel) ? "ja" : undefined}>
                      {shownLabel}
                    </span>
                  )}
                </span>
                {(ep || midway) && (
                  <span className={`mt-0.5 text-[11px] text-slate-400 ${canOpen ? "px-7" : ""}`}>
                    {ep && formatDuration?.(ep.totalDurationSec)}
                    {midway && (
                      <span className="text-action">
                        {ep ? " · " : ""}line {progress.lineNumber}/{progress.totalTurns}
                      </span>
                    )}
                  </span>
                )}
              </>
            );
            const link = hrefFor && canOpen ? (
              <a
                href={hrefFor(p)}
                onClick={
                  onSelect
                    ? (e) => {
                        // a modified or middle click follows the link (a new tab or window)
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                        e.preventDefault();
                        onSelect(p.scriptId);
                      }
                    : undefined
                }
                onMouseEnter={() => onPrewarm?.(p.scriptId)}
                onFocus={() => onPrewarm?.(p.scriptId)}
                title={title}
                className={className}
              >
                {body}
              </a>
            ) : (
              <button
                type="button"
                disabled={!canOpen}
                onClick={() => canOpen && onSelect?.(p.scriptId)}
                onMouseEnter={() => canOpen && onPrewarm?.(p.scriptId)}
                onFocus={() => canOpen && onPrewarm?.(p.scriptId)}
                title={title}
                className={className}
              >
                {body}
              </button>
            );
            return (
              // the part's download beside its link rather than in it (a button can't be in a link): at the column's foot, right
              // of PART n and its length, so it covers none of the banner
              <div key={p.scriptId} className="relative flex min-w-[9.5rem] flex-1 basis-0">
                {link}
                {canOpen && (
                  <DownloadButton compact small bare kind="story" items={[partDownloadItem(s, p)]} what="this part" className="absolute bottom-0 right-0" />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/**
 * A Fes×LIVE on a chapter's line: the archive's thumbnail (16:9, with its date frame) in the parts' thumbnail row, a
 * play mark on the line, "Fes×LIVE" and the day it was streamed (in Japan) under it. A link to the 3D viewer, or to its
 * archive upload on YouTube where the viewer doesn't have it, else locked.
 */
function LiveStop({ live, line }: { live: StoryLive; line: React.ReactNode }) {
  // as wide as a part's column, so its thumbnail row is as tall and the line runs straight through
  const target = liveTarget(live);
  const labels = liveLabels(live);
  const open = !!target;
  const Tag = open ? "a" : "div";
  return (
    <Tag
      {...(target ? targetAttrs(target) : { "aria-disabled": true })}
      title={labels.title}
      className={`group relative flex min-w-[9.5rem] flex-1 basis-0 flex-col items-center rounded-xl text-center ${
        open ? "" : "cursor-not-allowed"
      } ${FOCUS_INSET}`}
    >
      <div
        className={`relative flex aspect-[828/238] w-full items-center justify-center overflow-hidden rounded-xl border bg-[#0b1220] transition ${
          open ? "border-action/40 group-hover:border-action" : "border-slate-800"
        }`}
      >
        {live.thumbnail && (
          <img
            src={assetUrl(`/assets/${live.thumbnail}`)}
            alt=""
            loading="lazy"
            className={`h-full w-auto object-contain ${open ? "" : "opacity-35 grayscale"}`}
          />
        )}
        {!open && (
          <span className="absolute inset-0 flex items-center justify-center text-slate-400">
            <Lock className="h-4 w-4" />
          </span>
        )}
      </div>
      <span aria-hidden="true" className="relative mt-1.5 flex w-full justify-center">
        {line}
        <span
          className={`relative z-10 flex h-[15px] w-[15px] items-center justify-center rounded-[4px] ${
            open ? "bg-action-gradient text-white" : "border-2 border-slate-600 bg-slate-950 text-slate-500"
          }`}
        >
          <Play className="h-2 w-2 translate-x-[0.5px] fill-current" />
        </span>
      </span>
      <span className={`mt-1 text-xs font-medium ${open ? "text-action" : "text-slate-500"}`}>Fes×LIVE</span>
      <span className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-400">
        {labels.note}
        {labels.external && <ExternalLink className="h-2.5 w-2.5 shrink-0" aria-hidden />}
      </span>
    </Tag>
  );
}
