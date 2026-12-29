import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ChevronUp, ChevronsLeft, ChevronsRight, ExternalLink, Lock, Play } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { DownloadButton } from "../downloads/DownloadButton";
import { useTermLabel } from "../i18n/terms";
import { useUiLang } from "../i18n/lang";
import type { StoryIndex, StoryIndexPart, StoryIndexSeries } from "../types/storyIndex";
import type { EpisodeSummary } from "../types/scenario";
import type { LibraryV1 } from "../readerLibrary";
import { cachedStoryIndex, cachedStoryLives, liveLabels, livesByPart, liveTarget, loadStoryIndex, loadStoryLives, targetAttrs, type StoryLive } from "../storyTimeline";
import { EpisodeTimeline, PartTimeline, partDownloadItem } from "./EpisodeTimeline";
import { EdgeArrows, useEdgeEnds } from "./EdgeArrows";
import { FOCUS, FOCUS_INSET } from "./readerFocus";
import { revealInMiddle, scrollCarouselTo } from "./scrollCarousel";
import { isJapanese, useLiveName } from "../i18n/liveNames";

/**
 * Story selector modelled on the game's 活動記録 (activity record) screen, presented as a top
 * slide-down drawer beneath the reader's header bar so the stage and script remain anchored below:
 *  - segment tabs: SEGMENT_1 = the main story, SEGMENT_2 = special chapters
 *  - main story: a year carousel (102期 … 105期, with oldest / latest buttons), a carousel of
 *    monthly series cards (year + month, state mark, title, synopsis, part count), and the
 *    selected series' parts as a horizontal timeline (PartTimeline: thumbnail above each node,
 *    PART n below, locked overlay)
 *  - chapters: a grid of wide chapter cards, then their parts
 *  - the Fes×LIVEs among them, in the order they happened (src/storyTimeline.ts: each after the last
 *    part that had opened before it was streamed): a card of its own in the monthly carousel after
 *    the chapter it fell in, and a stop on that chapter's timeline between the parts it came between
 * Data: public/data/story_index.json (scripts/build_story_index.py) and story_lives.json
 * (scripts/build_story_lives.py). A part is readable when the reader's catalog has it (or, without a
 * catalog, when the index says it's compiled); the others are shown locked, the way the game shows
 * parts that aren't released yet. If the index can't be loaded, the catalog's episodes are listed instead.
 * Its colours and fonts stay the reader's own, closer to the game's (the user, 2026-12-16; docs/ui.md).
 *
 * Two variants, one design: `drawer` (the reader's, sliding down under its header) and `inline` (the front page's
 * Story tab: the same panel in the page, full width, each part a link to the reader; the user, 2026-12-20).
 */

interface StorySelectorProps {
  /** "drawer": the reader's slide-down menu; "inline": in the page (the front page's Story tab) */
  variant?: "drawer" | "inline";
  /** the drawer's open state (an inline panel is always open) */
  open?: boolean;
  /** the story being read, focused when the selector opens */
  currentScriptId: string | null;
  onSelect?: (scriptId: string) => void;
  onClose?: () => void;
  /** e.g. prewarm a readable part's assets on hover */
  onHoverPart?: (scriptId: string) => void;
  /** the reader's compiled episodes: what's readable, and each part's length (the front page has none) */
  catalog?: EpisodeSummary[];
  /** story_index.json from the page, which loads it (null while it's coming) and says if it fails: one request, one
   * message. Left out (the reader), the selector loads it itself */
  index?: StoryIndex | null;
  /** links instead of buttons for the parts (inline: the reader's link for each part) */
  partHref?: (part: StoryIndexPart) => string;
  /** bookmarks and reading progress, marked on each part */
  library: LibraryV1;
  formatDuration?: (sec: number) => string;
  /** extra links for the top bar (credits, watch order) */
  headerExtras?: React.ReactNode;
  /** the synopsis's languages: the reader's own (its subtitle languages); unset, the UI language's (the front page) */
  synopsisLang?: "both" | "jp" | "en";
}

const NO_CATALOG: EpisodeSummary[] = [];

const readableCount = (s: StoryIndexSeries, readable: Set<string>) =>
  s.parts.filter((p) => readable.has(p.scriptId)).length;

function StateMark({ series, readable }: { series: StoryIndexSeries; readable: Set<string> }) {
  // The game marks each series normal / new / complete; here the state is how much the reader has.
  // Nearly every series is fully readable now, so only partial and locked series are marked.
  const n = readableCount(series, readable);
  if (n === series.parts.length && n > 0) return null;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none ${
        n > 0 ? "bg-action/90 text-ink" : "bg-black/55 text-slate-300"
      }`}
      title={`${n} of ${series.parts.length} parts readable`}
    >
      {n > 0 ? <Play className="w-2.5 h-2.5" /> : <Lock className="w-2.5 h-2.5" />}
      {n > 0 ? `${n}/${series.parts.length}` : ""}
    </span>
  );
}

export const StorySelector: React.FC<StorySelectorProps> = ({
  variant = "drawer",
  open: openProp = false,
  currentScriptId,
  onSelect,
  onClose = () => {},
  onHoverPart,
  catalog,
  index: indexProp,
  partHref,
  library,
  formatDuration,
  headerExtras,
  synopsisLang,
}) => {
  // term labels in the UI language: drawn again when it changes (src/i18n/terms.ts)
  const termLabel = useTermLabel();
  const uiLang = useUiLang();
  const synLang = synopsisLang ?? (uiLang === "en" ? "en" : "jp");
  const inline = variant === "inline";
  // the drawer's column; in the front page it takes the page's width (the page sets its gutters)
  const column = inline ? "" : "mx-auto max-w-5xl";
  const open = inline || openProp;
  const byScript = useMemo(() => new Map((catalog ?? NO_CATALOG).map((ep) => [ep.scriptId, ep])), [catalog]);
  const [loadedIndex, setIndex] = useState<StoryIndex | null>(() => cachedStoryIndex());
  const pageLoadsIndex = indexProp !== undefined;
  const index = pageLoadsIndex ? indexProp : loadedIndex;
  // what opens: the catalog's parts in the reader; on the front page (no catalog), the parts the index says are compiled
  const readable = useMemo(
    () =>
      catalog
        ? new Set(byScript.keys())
        : new Set(index?.series.flatMap((s) => s.parts.filter((p) => p.available).map((p) => p.scriptId)) ?? []),
    [catalog, byScript, index]
  );
  // the Fes×LIVEs in the timeline (story_lives.json; without it the menu shows the chapters only)
  const [lives, setLives] = useState<StoryLive[] | null>(() => cachedStoryLives());
  const livesAfter = useMemo(() => livesByPart(lives), [lives]);
  useEffect(() => {
    if (lives || !open) return;
    let live = true;
    loadStoryLives().then(
      (d) => live && setLives(d),
      (e) => console.warn(e)
    );
    return () => {
      live = false;
    };
  }, [lives, open]);
  const [error, setError] = useState<string | null>(null);
  const [segment, setSegment] = useState(0);
  const [year, setYear] = useState<number | null>(null);
  const [seriesId, setSeriesId] = useState<number | null>(null);
  const cardRefs = useRef(new Map<number, HTMLElement>());
  const carouselRef = useRef<HTMLDivElement | null>(null);
  // the monthly row's element, for its paging arrows (it mounts with the index)
  const [carouselEl, setCarouselEl] = useState<HTMLDivElement | null>(null);
  const carouselPaging = useEdgeEnds(carouselEl);
  // one stable callback ref for the row (an inline one would run with null and the element on every render)
  const carouselRefCb = useCallback((el: HTMLDivElement | null) => {
    carouselRef.current = el;
    setCarouselEl(el);
  }, []);

  // Keep mounted through the slide-up exit transition so closing animates smoothly instead of snapping out.
  const [mounted, setMounted] = useState(open);
  const [entered, setEntered] = useState(inline);
  if (open && !mounted) {
    setMounted(true);
  }

  useEffect(() => {
    if (inline) return;
    if (open) {
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setEntered(true);
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
      };
    }
    setEntered(false);
    const timer = window.setTimeout(() => setMounted(false), 280);
    return () => window.clearTimeout(timer);
  }, [open, inline]);

  // Warm story_index.json in the background so the first slide-down already has its full height.
  useEffect(() => {
    if (index || pageLoadsIndex) return;
    const timer = window.setTimeout(() => {
      loadStoryIndex().then(
        (d) => setIndex(d),
        () => {}
      );
    }, 300);
    return () => window.clearTimeout(timer);
  }, [index, pageLoadsIndex]);

  useEffect(() => {
    if (!open || index || pageLoadsIndex) return;
    setError(null); // a retry (reopening after a failed load) starts clean
    loadStoryIndex().then(
      (d) => {
        setIndex(d);
        setError(null);
      },
      (e) => setError(String(e))
    );
  }, [open, index, pageLoadsIndex]);

  const currentSeries = useMemo(
    () => index?.series.find((s) => s.parts.some((p) => p.scriptId === currentScriptId)) ?? null,
    [index, currentScriptId]
  );
  const focusSeries = (s: StoryIndexSeries | null | undefined) => {
    if (!s) return;
    setSegment(s.segment);
    setYear(s.fiscalYear);
    setSeriesId(s.id);
  };

  // On open, jump to the story being read before paint so the drawer slides down with it ready.
  useLayoutEffect(() => {
    if (!open || !index) return;
    focusSeries(currentSeries ?? index.series.find((s) => readableCount(s, readable) > 0) ?? index.series[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, index, inline && currentSeries?.id]);

  const shown = useMemo(
    () => (index ? index.series.filter((s) => s.segment === segment && (segment !== 0 || s.fiscalYear === year)) : []),
    [index, segment, year]
  );
  const selected = shown.find((s) => s.id === seriesId) ?? shown[0] ?? null;

  // A tap on a chapter's card (each time, not only when it changes the chapter) brings its parts row into view, to the
  // middle of the screen, where it was below the bottom (a phone held upright) or scrolled away (the user, 2026-12-27)
  const partsRef = useRef<HTMLDivElement>(null);
  const [revealParts, setRevealParts] = useState(0);
  const pickSeries = (id: number) => {
    setSeriesId(id);
    setRevealParts((n) => n + 1);
  };
  useEffect(() => {
    if (revealParts && partsRef.current) revealInMiddle(partsRef.current);
  }, [revealParts]);

  // Center the selected monthly card inside the horizontal carousel only (never scrolling the page).
  // While the drawer is still sliding in, jump there; once it's in view, scroll smoothly. The
  // cards' widths animate when the selection changes, so centre again once they've settled.
  // (inline, there's no slide: the first centring jumps, so the page doesn't load with the row gliding)
  const enteredRef = useRef(entered);
  enteredRef.current = entered;
  const centred = useRef(false);
  useLayoutEffect(() => {
    if (!open || !selected) return;
    const carousel = carouselRef.current;
    const card = cardRefs.current.get(selected.id);
    if (!carousel || !card) return;
    const center = () => scrollCarouselTo(carousel, card, "center", enteredRef.current && centred.current);
    center();
    centred.current = true;
    const onTransitionEnd = (e: TransitionEvent) => {
      if (e.target === card && e.propertyName === "width") center();
    };
    card.addEventListener("transitionend", onTransitionEnd);
    return () => card.removeEventListener("transitionend", onTransitionEnd);
  }, [open, selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Move focus into the drawer while open. On close, give it back to the opener (unless the user
  // clicked directly into another header control such as the transcript search input, or another
  // dialog such as the credits opened over it), then make the sliding-out drawer inert: no focus,
  // clicks or screen-reader access. Both in a layout effect's setup, which runs after React has
  // restored the focus it saw before the commit (a cleanup's focus change would be undone).
  const wrapperRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (inline) return;
    const dialogEl = dialogRef.current;
    if (open) {
      openerRef.current = document.activeElement as HTMLElement | null;
      if (wrapperRef.current) wrapperRef.current.inert = false;
      dialogEl?.focus({ preventScroll: true });
      // In native fullscreen the drawer can't take focus until fullscreen has exited.
      const onFullscreenChange = () => {
        if (dialogEl && !dialogEl.contains(document.activeElement)) dialogEl.focus({ preventScroll: true });
      };
      document.addEventListener("fullscreenchange", onFullscreenChange);
      return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
    }
    const opener = openerRef.current;
    openerRef.current = null;
    if (!dialogEl) return;
    const active = document.activeElement;
    if (!active || active === document.body || dialogEl.contains(active)) {
      const otherDialog = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).some(
        (d) => d !== dialogEl
      );
      if (!otherDialog && opener && opener !== document.body && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
      // Safari doesn't focus a clicked button, so there may be nothing to go back to
      if (dialogEl.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    }
    if (wrapperRef.current) wrapperRef.current.inert = true;
  }, [open, inline]);

  // The page behind the drawer doesn't scroll while it's open. Where scrollbars take up space,
  // pad for the hidden one so the reader (and the stage) don't shift sideways.
  useEffect(() => {
    if (!open || inline) return;
    const { overflow, paddingRight } = document.body.style;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = "hidden";
    if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`;
    return () => {
      document.body.style.overflow = overflow;
      document.body.style.paddingRight = paddingRight;
    };
  }, [open, inline]);

  // Esc closes; ←/→ move between series; Tab cycles within the drawer. Handled in capture phase so
  // the reader behind the sheet doesn't also advance its lines.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open || inline) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = document.activeElement as HTMLElement | null;
          if (e.shiftKey) {
            if (!active || active === first || active === dialogRef.current || !dialogRef.current.contains(active)) {
              e.preventDefault();
              last.focus({ preventScroll: true });
            }
          } else if (!active || active === last || !dialogRef.current.contains(active)) {
            e.preventDefault();
            first.focus({ preventScroll: true });
          }
        }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return; // browser shortcuts (Cmd/Alt+← = back)

      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      // a popup or sheet over the menu (a download's size, Settings) has them
      if (document.querySelector("[data-confirm-popup], [data-over-menu]")) return;
      if (e.key === "Escape") {
        onCloseRef.current();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const i = shown.findIndex((s) => s.id === selected?.id);
        const next = shown[i + (e.key === "ArrowRight" ? 1 : -1)];
        if (next) setSeriesId(next.id);
      } else if (e.key === " ") {
        // keep Space for pressing a focused button (in the drawer or the header above it); never
        // let the reader advance a line
        e.stopImmediatePropagation();
        if (t && /^(BUTTON|A)$/.test(t.tagName)) return;
      } else {
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [open, inline, shown, selected]);

  if (!mounted) return null;

  const years = index?.years ?? [];
  const yearIdx = years.findIndex((y) => y.fiscalYear === year);
  const selectYear = (fy: number) => {
    setYear(fy);
    setSeriesId(index?.series.find((s) => s.segment === 0 && s.fiscalYear === fy)?.id ?? null);
  };
  // English title: Hasu-KO's (in the index), else the catalog's for a readable part
  const selectedTitleEn =
    selected?.titleEn ?? selected?.parts.map((p) => byScript.get(p.scriptId)?.seriesTitleEn).find(Boolean) ?? null;

  // header: 活動記録, the segments
  const header = (
    <div className={`shrink-0 border-b border-slate-800/80 bg-[#0c1422]/90 px-3 py-2.5 lg:px-6 ${inline ? "rounded-t-2xl" : ""}`}>
      <div className={`${column} flex w-full flex-wrap items-center justify-between gap-3`}>
        <div className="flex flex-wrap items-center gap-3">
          <BookOpen className="h-4 w-4 text-action" />
          <div className="flex items-baseline gap-2">
            <span lang="ja" className="text-sm font-medium text-white">活動記録</span>
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Activity Records</span>
          </div>
          <div className="inline-flex rounded-full border border-slate-700 p-0.5" role="tablist">
            {(index?.segments ?? []).map((seg) => (
              <button
                key={seg.id}
                type="button"
                role="tab"
                aria-selected={segment === seg.id}
                onClick={() => {
                  setSegment(seg.id);
                  const first = index?.series.find(
                    (s) => s.segment === seg.id && (seg.id !== 0 || s.fiscalYear === year)
                  );
                  setSeriesId(first?.id ?? null);
                }}
                className={`rounded-full px-3 py-1 text-xs font-medium transition ${FOCUS} ${
                  segment === seg.id ? "bg-action-gradient text-white" : "text-slate-300 hover:text-white"
                }`}
              >
                {seg.label}
              </button>
            ))}
          </div>
        </div>
        {headerExtras && <div className="flex items-center gap-3.5">{headerExtras}</div>}
      </div>
    </div>
  );
  // the body (the drawer scrolls it)
  const body = (
    <div className={inline ? "" : "flex-1 overflow-y-auto overscroll-contain"}>
      {error && (
        <div className={`${column} w-full px-4 py-3.5 sm:px-6`}>
          <div className="mb-3 text-sm text-rose-300">
            Couldn't load the story list ({error}){catalog ? "; showing the episodes in the reader." : "."}
          </div>
          {catalog && (
            <EpisodeTimeline
              series={[]}
              catalog={catalog}
              activeScriptId={currentScriptId}
              library={library}
              onSelect={(ep) => onSelect?.(ep.scriptId)}
              onPrewarm={(ep) => onHoverPart?.(ep.scriptId)}
              formatDuration={formatDuration ?? (() => "")}
            />
          )}
        </div>
      )}
      {!index && !error && (
        <div className={`${column} w-full px-4 py-6 text-sm text-slate-400 sm:px-6`}>Loading chapters…</div>
      )}

      {index && (
        <div className={`${column} flex w-full flex-col gap-3.5 px-4 py-3.5 sm:px-6`}>
          {segment === 0 && (
            <>
              {/* year carousel */}
              <div className="flex flex-wrap items-center justify-center gap-2">
                {/* « years » stay on one row (Now reading may wrap below). On a phone the four years ("102nd Term"
                    …) share the width in even columns, without « » (every year is in view) or the lines between
                    them, so the row fits a 320 px phone; the menu never scrolls sideways */}
                <div className="flex w-full min-w-0 max-w-full items-center gap-2 sm:w-auto">
                  <button
                    type="button"
                    aria-label="Oldest year"
                    disabled={yearIdx <= 0}
                    onClick={() => selectYear(years[0].fiscalYear)}
                    className={`hidden shrink-0 rounded-full p-1 text-slate-400 transition hover:text-white disabled:opacity-30 sm:block ${FOCUS}`}
                  >
                    <ChevronsLeft className="h-4 w-4" />
                  </button>
                  <div
                    className="grid w-full gap-1.5 sm:flex sm:w-auto sm:min-w-0 sm:items-center sm:gap-0"
                    style={{ gridTemplateColumns: `repeat(${years.length}, minmax(0, 1fr))` }}
                  >
                    {years.map((y, i) => (
                      <React.Fragment key={y.fiscalYear}>
                        {i > 0 && <span aria-hidden="true" className="hidden h-px w-6 shrink bg-slate-700 sm:block" />}
                        <button
                          type="button"
                          onClick={() => selectYear(y.fiscalYear)}
                          aria-pressed={y.fiscalYear === year}
                          className={`min-w-0 whitespace-nowrap rounded-full px-1 py-1 text-[10px] font-medium transition xs:text-xs sm:shrink-0 sm:px-3 sm:text-sm ${FOCUS} ${
                            y.fiscalYear === year
                              ? "bg-action-gradient text-white shadow-[0_0_12px_var(--tw-shadow-color)] shadow-action/35"
                              : "border border-slate-700 text-slate-300 hover:border-slate-500 hover:text-white"
                          }`}
                        >
                          {termLabel(y.yearText)}
                        </button>
                      </React.Fragment>
                    ))}
                  </div>
                  <button
                    type="button"
                    aria-label="Latest year"
                    disabled={yearIdx === years.length - 1}
                    onClick={() => selectYear(years[years.length - 1].fiscalYear)}
                    className={`hidden shrink-0 rounded-full p-1 text-slate-400 transition hover:text-white disabled:opacity-30 sm:block ${FOCUS}`}
                  >
                    <ChevronsRight className="h-4 w-4" />
                  </button>
                </div>
                {currentSeries && (
                  <button
                    type="button"
                    onClick={() => focusSeries(currentSeries)}
                    className={`ml-1 rounded-full border border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-action hover:text-white ${FOCUS}`}
                  >
                    Now reading
                  </button>
                )}
              </div>

              {/* monthly series carousel, with paging arrows for a mouse */}
              <div className="relative -mx-4 sm:-mx-6">
                <EdgeArrows ends={carouselPaging.ends} page={carouselPaging.page} labels={["Earlier chapters", "Later chapters"]} />
                <div
                  ref={carouselRefCb}
                  className="relative flex snap-x snap-mandatory items-end gap-2.5 overflow-x-auto px-4 pb-1.5 sm:px-6"
                >
                  {shown.map((s) => {
                    const isSel = s.id === selected?.id;
                    // the Fes×LIVEs streamed while this chapter was coming out (or just after it), after its card
                    const livesHere = s.parts.flatMap((p) => livesAfter.get(p.scriptId) ?? []);
                    return (
                      <React.Fragment key={s.id}>
                      <button
                        ref={(el) => {
                          if (el) cardRefs.current.set(s.id, el);
                          else cardRefs.current.delete(s.id);
                        }}
                        type="button"
                        onClick={() => pickSeries(s.id)}
                        aria-pressed={isSel}
                        // only width, opacity and colours animate (the width settles the centring), not the focus ring
                        className={`relative shrink-0 snap-center overflow-hidden rounded-2xl border text-left transition-[width,opacity,border-color,box-shadow] duration-300 ${FOCUS_INSET} ${
                          isSel
                            ? "w-32 sm:w-36 border-action shadow-[0_0_0_2px_var(--tw-shadow-color)] shadow-action/30"
                            : "w-24 sm:w-28 border-slate-700/70 opacity-70 hover:opacity-100"
                        }`}
                        style={{ aspectRatio: "657 / 1115" }}
                      >
                        {s.card && (
                          <img
                            src={assetUrl(s.card)}
                            alt=""
                            loading="lazy"
                            className="absolute inset-0 h-full w-full object-cover"
                          />
                        )}
                        <div className="absolute inset-x-0 top-0 flex items-start justify-between bg-gradient-to-b from-black/65 to-transparent p-1.5 sm:p-2">
                          <div className="leading-tight">
                            <div className="text-[10px] font-medium tracking-wider text-white/80">{termLabel(s.yearText)}</div>
                            <div className="text-xs sm:text-sm font-medium text-white">{s.monthText}</div>
                          </div>
                          <StateMark series={s} readable={readable} />
                        </div>
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent p-1.5 pt-5 sm:p-2 sm:pt-6">
                          <div
                            className={`font-medium leading-snug text-white line-clamp-2 ${
                              isSel ? "text-xs" : "text-[10px] sm:text-[11px]"
                            }`}
                          >
                            {/* the English title where there is one (Hasu-KO's), else the game's */}
                            {s.titleEn ? s.titleEn : <span lang="ja">{s.title}</span>}
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-300">{s.parts.length} parts</div>
                        </div>
                      </button>
                      {livesHere.map((l) => (
                        <LiveCard key={l.archiveId} live={l} />
                      ))}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {segment !== 0 && (
            /* chapter list (the game's second segment): wide chapter cards */
            <div className={`grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 ${inline ? "xl:grid-cols-4 2xl:grid-cols-5" : ""}`}>
              {shown.map((s) => {
                const isSel = s.id === selected?.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => pickSeries(s.id)}
                    aria-pressed={isSel}
                    className={`relative overflow-hidden rounded-2xl border text-left transition ${FOCUS_INSET} ${
                      isSel
                        ? "border-action shadow-[0_0_0_2px_var(--tw-shadow-color)] shadow-action/30"
                        : "border-slate-700/70 opacity-80 hover:opacity-100"
                    }`}
                    style={{ aspectRatio: "1000 / 380" }}
                  >
                    {s.card && (
                      <img
                        src={assetUrl(s.card)}
                        alt=""
                        loading="lazy"
                        className="absolute inset-0 h-full w-full object-cover"
                      />
                    )}
                    <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/85 to-transparent p-2.5 pt-7">
                      <div className="leading-tight">
                        <div className="text-[10px] font-medium tracking-wider text-white/80">{s.monthText}</div>
                        <div className="text-xs sm:text-sm font-medium text-white">{s.title}</div>
                      </div>
                      <StateMark series={s} readable={readable} />
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* selected series: synopsis, then its parts as a timeline */}
          {selected && (
            <section className="flex flex-col gap-3">
              {/* a readable line length when it spans the front page */}
              <div className={inline ? "max-w-4xl" : ""}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  <span className="text-xs font-medium text-action">
                    {[termLabel(selected.yearText), selected.monthText].filter(Boolean).join(" · ")}
                  </span>
                  {/* the episode's parts for offline, as the game downloaded a chapter (src/downloads); each part has its own */}
                  <DownloadButton
                    kind="story"
                    items={selected.parts.filter((p) => readable.has(p.scriptId)).map((p) => partDownloadItem(selected, p))}
                    what={readableCount(selected, readable) === 1 ? "this part" : `these ${readableCount(selected, readable)} parts`}
                    label={readableCount(selected, readable) === 1 ? "Download" : "Download all"}
                    className="ml-auto"
                  />
                </div>
                <h3 className="mt-0.5 text-base sm:text-lg font-medium text-white">
                  <span lang="ja">{selected.title}</span>
                  {selectedTitleEn && (
                    <span className="ml-2 text-xs sm:text-sm font-medium text-slate-300">{selectedTitleEn}</span>
                  )}
                </h3>
                {/* the synopsis in the chosen language only (both read as clutter, the user 2026-12-28; the reader's
                    "both" keeps both); English falls back to the Japanese where there's no translation */}
                {(synLang !== "en" || !selected.descriptionEn) && (
                  <p lang="ja" className="mt-1 text-xs sm:text-[13px] leading-relaxed text-slate-300">{selected.description}</p>
                )}
                {synLang === "both" && selected.descriptionEn && (
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-400">{selected.descriptionEn}</p>
                )}
                {synLang === "en" && selected.descriptionEn && (
                  <p className="mt-1 text-xs sm:text-[13px] leading-relaxed text-slate-300">{selected.descriptionEn}</p>
                )}
              </div>
              <div ref={partsRef}>
                <PartTimeline
                  series={selected}
                  readable={readable}
                  catalogByScript={catalog ? byScript : undefined}
                  activeScriptId={currentScriptId}
                  library={library}
                  onSelect={onSelect}
                  onPrewarm={onHoverPart}
                  hrefFor={partHref}
                  formatDuration={formatDuration}
                  lives={segment === 0 ? livesAfter : undefined}
                />
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );

  if (inline)
    return (
      // the reader's own colours on the front page in either of its modes (data-theme="dark" brings the dark tokens back
      // inside its light mode); ←/→ step through the chapters while focus is in it
      <section
        data-theme="dark"
        aria-label="Activity records"
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
          const t = e.target as HTMLElement;
          if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
          // a part's link (its row scrolls sideways) and the segment tabs keep their own arrows
          if (t.closest("a, [role=tab]")) return;
          const i = shown.findIndex((x) => x.id === selected?.id);
          const next = shown[i + (e.key === "ArrowRight" ? 1 : -1)];
          if (next) {
            e.preventDefault();
            setSeriesId(next.id);
          }
        }}
        className="flex flex-col border-y border-slate-700/80 bg-[#0a1019] text-slate-100 md:rounded-2xl md:border"
      >
        {header}
        {body}
      </section>
    );

  return (
    <div
      ref={wrapperRef}
      className={`fixed inset-x-0 top-14 bottom-0 z-[30] overflow-hidden md:top-[113px] ${
        open ? "pointer-events-auto" : "pointer-events-none"
      }`}
    >
      {/* Dimmed backdrop over the reader below the header — keeps spatial context & clicks to dismiss */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`absolute inset-0 bg-black/55 backdrop-blur-[2px] transition-opacity motion-reduce:transition-none ${
          entered ? "opacity-100 duration-300 ease-out" : "opacity-0 duration-200 ease-in"
        }`}
      />

      {/* Top slide-down chapter drawer */}
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Activity records"
        className={`relative z-10 flex max-h-[84%] sm:max-h-[82%] [@media(max-height:560px)]:max-h-full w-full flex-col overflow-hidden rounded-b-2xl border-b border-slate-700/80 bg-[#0a1019]/[0.97] shadow-[0_24px_64px_rgba(0,0,0,0.85)] outline-none transition-transform will-change-transform motion-reduce:transition-none ${
          entered
            ? "translate-y-0 duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]"
            : "-translate-y-full duration-[240ms] ease-[cubic-bezier(0.4,0,0.2,1)]"
        }`}
      >
        {header}
        {body}

        {/* Bottom drawer collapse handle */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Collapse chapters"
          title="Collapse chapters (Esc)"
          className={`group flex w-full shrink-0 items-center justify-center gap-1.5 border-t border-slate-800/70 bg-[#080d15]/90 py-1.5 text-[11px] font-medium text-slate-400 transition hover:bg-slate-800/60 hover:text-slate-200 ${FOCUS_INSET}`}
        >
          <span className="h-1 w-8 rounded-full bg-slate-600 transition group-hover:bg-slate-400" />
          <ChevronUp className="h-3.5 w-3.5 opacity-70 transition group-hover:opacity-100" />
        </button>
      </div>
    </div>
  );
};

/**
 * A Fes×LIVE in the monthly carousel, after the chapter it was streamed in: just the archive's thumbnail (16:9, its date
 * in the frame), level with the chapters' cards at the bottom, a small mark in its corner. Opens the live in the 3D
 * viewer, or its archive upload on YouTube where the viewer doesn't have it (public/data/live_youtube.json); a live with
 * neither is shown locked, as the parts the reader doesn't have are. Its name and date are the tooltip and, for a
 * screen reader, hidden text.
 */
function LiveCard({ live }: { live: StoryLive }) {
  const liveName = useLiveName(); // loads the English names and draws again when they arrive (liveLabels reads them)
  const name = liveName(live.name);
  const target = liveTarget(live);
  const labels = liveLabels(live);
  const open = !!target;
  const Tag = open ? "a" : "div";
  const Mark = !open ? Lock : labels.external ? ExternalLink : Play;
  return (
    <Tag
      {...(target ? targetAttrs(target) : { "aria-disabled": true })}
      title={labels.title}
      className={`relative block aspect-video w-48 shrink-0 snap-center overflow-hidden rounded-xl bg-slate-900 transition sm:w-56 ${FOCUS_INSET} ${
        open ? "hover:brightness-110" : "cursor-not-allowed"
      }`}
    >
      {live.thumbnail && (
        <img
          src={assetUrl(`/assets/${live.thumbnail}`)}
          alt=""
          loading="lazy"
          className={`h-full w-full object-cover ${open ? "" : "opacity-40 grayscale"}`}
        />
      )}
      <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-black/60 text-white">
        <Mark className={`h-2.5 w-2.5 ${Mark === Play ? "fill-current" : ""}`} aria-hidden />
      </span>
      <span className="sr-only">
        <span lang={isJapanese(name) ? "ja" : undefined}>{name}</span>, {labels.note}
      </span>
    </Tag>
  );
}
