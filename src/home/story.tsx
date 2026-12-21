import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { scrollCarouselTo } from "../components/scrollCarousel";
import { useReaderLibrary } from "../readerLibrary";
import { isFocusVisible, useOnScreenAndVisible, useReducedMotion } from "./visibility";
import type { StoryIndexPart, StoryIndexSeries } from "../types/storyIndex";

const BASE = import.meta.env.BASE_URL;
/** How long after the row's last scroll event it counts as settled (a swipe's momentum, a jump). */
const SETTLE_MS = 150;
/** How long each chapter stays before the row moves on by itself. */
const AUTO_MS = 6000;
/** How far (px) a card's centre may be from the row's and still count as centred, for a tap. */
const CENTRED_PX = 8;

/**
 * The front page's Story row, drawn as the game's 活動記録 screen (Assets/Scenes/ActivityRecord.unity, `level24` of the
 * 5.1.0 APK's data.unity3d: its RectTransforms, Images, TMP and Text settings and the two cell animations, read
 * 2026-12-18; docs/ui.md "Front page"). Sizes are the game's 1080-wide canvas units as `cqw` of the panel
 * (1080 units = 100cqw), with floors where the game's text would be too small on a phone. The colours are the front
 * page's own (docs/ui.md "Tokens"): the game's light screen (ImgBack #f7f8f8, band #bccffc, text #73a1ff) looked out of
 * place on the page, so the row sits on `ink`, the band is `surface`, lines are `line`, the periwinkle is `action` and
 * secondary text `muted` (the user, 2026-12-18). In the front page's light mode (src/home/theme.ts) it's the game's screen
 * again: the page's #f7f8f8, the band #bccffc with its white line and diamonds (#bccffc-bordered), the month lines #73a1fc
 * (LineLeft / LineRight), the cards' shadow black at 6% (ButtonShadow); the game's white years and #73a1ff months don't
 * read on those (1.5:1, 2.4:1), so they're `fg` (#323232, the nearest game text colour that does), and "Reading" is the
 * game's selected-tab slate #5d6c75 with white text (quality_setting_tab_on). The game marks the chosen year by scale only
 * (its years and diamonds are white either way); the chosen year's diamond keeps the accent here, as in the dark look, so
 * colour marks it too (the other years' text stays `fg`: `muted` is 3.5:1 on the band). From the scene:
 *  - the year band (ActivityRecordYearScroll, 100 units tall): each year in Poppins Regular (50 units, spacing -2)
 *    over a line (5 units) with a diamond under it; a centred scroller showing three years (cellInterval 0.33), the
 *    selected one at scale 1 and full opacity, the others at 0.85 (ActivityRecordYearCellScroll); the triangles
 *    (ui_activityrecord_icon_triangle) step a year back or on (the user: one year, not to the end). The two special
 *    chapters (the game's second segment, its own screen) are the band's last cell here. The year follows the row
 *    while it scrolls, not only when it stops;
 *  - the monthly cards (ActivityRecordSeriesScrollView: centred, a card every 750 units, card 657 x 1115 with
 *    radius 33 and a flat shadow 31 units below), the neighbours' cards at 60% opacity (ActivityRecordCellScroll's
 *    CanvasGroup curve); over each card the heading: the month in Poppins Regular (46 units) above a line (6 units)
 *    that runs on into the next card's, a state mark on it
 *    (ui_activityrecord_icon_pochi, or _pochi_check once every part is read), and under it the parts read out of all
 *    (`{0} / {1}`, string literal 26093 of ActivityRecordSeriesScrollCell.UpdateContent), on the centred card only;
 *    on the card's lower 400 units a black gradient (0 to 45%) with the title (Noto Sans JP Medium 29, centred) and
 *    the synopsis (26, left), in white.
 * As in the game, a tap on a card at the side centres it and a tap on the centred card opens it (a mouse can also drag
 * the row, which never opens a card): the chapter's first
 * part in the reader, or ?resume=1 for the chapter being read, which is marked "Reading"; "→ NOW"
 * (ui_activityrecord_btn_now) centres the latest monthly chapter, 105期 March, as the game's does
 * (ActivityRecordStorySegment1View's todayButton → ScrollToLatestSeries; the user chose the game's meaning, 2026-12-18). The synopsis on the card is English where there's a translation (Hasu-KO; 102期 has none);
 * "More" adds the game's Japanese and the parts as the game's own part thumbnails, each opening its part, and closes
 * when the chapter changes. The heading opens the reader's chapter menu.
 *
 * Like the montage above it (home/clips.tsx), the row moves on by itself: the next chapter every AUTO_MS, back to the
 * first after the last. Not with reduced motion (it starts paused, and stops if the setting comes on), and it waits
 * while it's off screen or the tab is hidden, while a mouse is over the panel (the year band and the cards), a finger on
 * it or keyboard focus in it, and while More is open; a swipe or a tap starts the count over. The pause button stops it for good (the user asked for the movement, 2026-12-18; WCAG
 * 2.2.2 asks for the button). The pause button sits under the cards by More, and the arrows over the row's edges (the
 * user wanted them in the carousel, not the header, 2026-12-19).
 */
export function StoryCarousel({ series, reading, summary, className, style }: {
  /** the chapters with a card, in order */
  series: StoryIndexSeries[];
  /** the chapter of the part left mid-way (readerLibrary.lastRead) */
  reading: number | null;
  /** "398 parts, 102期–105期, voiced and in 3D" */
  summary: string;
  className?: string;
  style?: CSSProperties;
}) {
  const row = useRef<HTMLOListElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const library = useReaderLibrary();
  // the centred chapter (null: the one being read, or the first), and whether More is open
  const [view, setView] = useState<{ id: number | null; more: boolean }>({ id: null, more: false });
  const shown = series.find((s) => s.id === view.id) ?? series.find((s) => s.id === reading) ?? series[0];
  const shownIndex = shown ? series.indexOf(shown) : -1;
  const settle = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(settle.current), []);
  const terms = useMemo(() => termsOf(series), [series]);
  const cardOf = (id: number) => row.current?.querySelector<HTMLElement>(`[data-series="${id}"]`) ?? null;
  /** Another chapter centred (More closes, so the page below keeps its place). */
  const pick = (id: number) => setView((v) => (v.id === id ? v : { id, more: false }));
  // bumped when the row is moved by hand (and once it settles after moving by itself): the count starts over
  const [kick, setKick] = useState(0);
  // when a pointer last went down on the row: a click without one is the keyboard's Enter, which opens the card
  const pointerAt = useRef(-Infinity);
  // a mouse dragging the row (it can't swipe): where it started, and whether it has moved enough to be a drag. `free`:
  // snapping off, from the drag's start until the row has settled after it (turning it back on mid-glide re-snaps).
  // `dragClick`: the click a drag ends with, which the row swallows
  const drag = useRef<{ x: number; left: number; id: number; moved: boolean } | null>(null);
  const [free, setFree] = useState(false);
  const dragClick = useRef(false);
  // a jump's chapter (an arrow, a year, NOW, a tap, the next one by itself): the row's frames don't pick the cards it
  // passes until it settles, so the band doesn't slide back and a second click counts from the target
  const target = useRef<number | null>(null);
  // the scroll handler's next frame (the centred card is worked out once a frame while the row moves)
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  /**
   * The card nearest the row's centre, as the game's scroller selects. The cards are all as wide and as far apart, and
   * the first is centred at scrollLeft 0 (the row's padding), so it's the scroll over the cards' pitch: two reads a frame.
   */
  const nearest = (): StoryIndexSeries | undefined => {
    const el = row.current;
    const [a, b] = el ? [el.children[0] as HTMLElement | undefined, el.children[1] as HTMLElement | undefined] : [];
    if (!el || !a) return series[0];
    const pitch = b ? b.offsetLeft - a.offsetLeft : 1;
    return series[Math.min(series.length - 1, Math.max(0, Math.round(el.scrollLeft / pitch)))];
  };
  // while the row moves by hand, the centred card (and with it the year, the count, the faded neighbours) follows every
  // frame; once it settles, a jump's lock and the drag's free scrolling end, and the count to the next move starts over
  const onScroll = () => {
    if (target.current == null) {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        const s = nearest();
        if (s) pick(s.id);
      });
    }
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      target.current = null;
      setFree(false);
      const s = nearest();
      if (s) pick(s.id);
      setKick((k) => k + 1);
    }, SETTLE_MS);
  };
  // start with the chapter being read centred, before the first paint (the cards' sizes are fixed, so the layout is known)
  useLayoutEffect(() => {
    const el = row.current;
    const card = reading != null ? cardOf(reading) : null;
    if (el && card) scrollCarouselTo(el, card, "center", false);
  }, [reading, series.length]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A chapter's card to the centre (a year's first, a card tapped, the next one by itself); the row then settles on it. */
  const goTo = (s: StoryIndexSeries | undefined) => {
    const el = row.current;
    const card = s && cardOf(s.id);
    if (!el || !card || !s) return;
    // locked only when the row has to move (no scroll, no settle to unlock it)
    const off = card.getBoundingClientRect().left + card.offsetWidth / 2 - (el.getBoundingClientRect().left + el.clientWidth / 2);
    target.current = Math.abs(off) > 1 ? s.id : null;
    scrollCarouselTo(el, card, "center", true);
    pick(s.id);
  };

  // moving on by itself: whether it's on (the pause button; off with reduced motion, and when it comes on), and what
  // it waits for
  const reduced = useReducedMotion();
  const [auto, setAuto] = useState(!reduced);
  useEffect(() => {
    if (reduced) setAuto(false);
  }, [reduced]);
  const [hover, setHover] = useState(false);
  const [touching, setTouching] = useState(false);
  const seen = useOnScreenAndVisible(panel);
  const moving = auto && !hover && !touching && !view.more && seen && series.length > 1;
  // the next chapter after AUTO_MS, counted again whenever the chapter changes or the row is moved. Keyboard focus in
  // the row is looked at when it's due (tracking it would miss a focused link removed with More): then it waits again
  useEffect(() => {
    if (!moving || !shown) return;
    const t = window.setTimeout(() => {
      const active = document.activeElement;
      if (active && panel.current?.contains(active) && isFocusVisible(active)) return setKick((k) => k + 1);
      goTo(series[(shownIndex + 1) % series.length]);
    }, AUTO_MS);
    return () => window.clearTimeout(t);
  }, [moving, shown?.id, series, kick]); // eslint-disable-line react-hooks/exhaustive-deps

  // a mouse dragging the row; a hand on the row (this or a finger) takes over from a jump in progress
  const dragStart = (e: React.PointerEvent<HTMLOListElement>) => {
    target.current = null;
    if (e.pointerType !== "mouse" || e.button !== 0 || !row.current) return;
    e.preventDefault(); // no text selection over the months and synopses
    drag.current = { x: e.clientX, left: row.current.scrollLeft, id: e.pointerId, moved: false };
  };
  const dragMove = (e: React.PointerEvent<HTMLOListElement>) => {
    const d = drag.current;
    const el = row.current;
    if (!d || !el || e.pointerId !== d.id) return;
    // the button let go where the row didn't hear it (outside it before the drag began, a context menu)
    if (!(e.buttons & 1)) return dragEnd();
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) > 4) {
      d.moved = true;
      el.setPointerCapture(d.id);
      setFree(true);
    }
    if (d.moved) el.scrollLeft = d.left - dx;
  };
  const dragEnd = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    // the click that follows this pointerup, if any, is the drag's
    dragClick.current = true;
    window.setTimeout(() => (dragClick.current = false), 0);
    goTo(nearest());
  };
  const shownTerm = shown ? termKey(shown) : null;
  const termIndex = Math.max(0, terms.findIndex((t) => t.key === shownTerm));
  const readOf = (s: StoryIndexSeries) => s.parts.filter((p) => library.progress[p.scriptId]?.finished).length;
  // the game's "latest series": the last monthly chapter (the special chapters are its other screen)
  const latest = series.reduce<StoryIndexSeries | undefined>((last, s) => (s.segment === 0 ? s : last), undefined);
  return (
    <section className={className} style={style}>
      {/* the heading is the game's own on this screen: its SceneTitle bar (ui_common_title_bg, 1080 x 100, the diamonds in
          the right 200 units kept at their size as the game 9-slices it) with 活動記録 in white Noto Sans JP Medium on the
          left (level24; the tab above already says Story in English). Full width on a phone, like the game's */}
      <a href={`${BASE}?menu=1`} className="group -mx-5 block focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action md:mx-0">
        <h2
          lang="ja"
          className="flex h-10 items-center pl-5 font-jp text-base font-medium text-white transition group-hover:brightness-110 md:pl-4"
          style={{ borderImage: `url(${assetUrl("/assets/live/ui/home/ui_common_title_bg.png")}) 0 200 0 0 fill / 0 80px 0 0 stretch` }}
        >
          活動記録
        </h2>
      </a>
      <p className="mt-2 text-sm text-muted">{summary}</p>

      {/* the game's screen in the front page's colours, on the page like the sections around it; full width on a phone like
          the montage */}
      <div
        ref={panel}
        // what holds the row (the pause button is in the footer below it, so pressing play isn't held by its own pointer):
        // a mouse over the panel, a finger on it (touch events, not pointer ones: a pointer is cancelled as soon as the
        // finger starts scrolling the row)
        onPointerEnter={(e) => e.pointerType === "mouse" && setHover(true)}
        onPointerLeave={() => setHover(false)}
        onTouchStart={() => {
          target.current = null;
          setTouching(true);
        }}
        onTouchEnd={() => setTouching(false)}
        onTouchCancel={() => setTouching(false)}
        className="-mx-5 mt-3 overflow-hidden [container-type:inline-size] md:mx-0">
        {terms.length > 1 && (
          <div className="relative flex h-11 items-stretch bg-surface md:rounded-lg light:bg-game-band" role="group" aria-label="Jump to a year">
            <button type="button" onClick={() => goTo(terms[termIndex - 1]?.first)} disabled={termIndex === 0} aria-label="Earlier year" className="group z-10 flex w-11 shrink-0 items-center justify-center disabled:opacity-30">
              <Triangle className="-rotate-90" />
            </button>
            {/* three cells across, the selected one in the middle (the game's year scroller), sliding along */}
            <div className="relative min-w-0 flex-1 overflow-hidden">
              {/* the line the years sit on, 24.5 of the band's 100 units below its middle */}
              <span aria-hidden className="absolute inset-x-0 top-[74.5%] h-[max(1.5px,0.46cqw)] -translate-y-1/2 bg-line light:bg-white" />
              <div
                className="absolute inset-y-0 flex transition-[left] duration-300 ease-out motion-reduce:transition-none"
                style={{ width: `${(terms.length * 100) / 3}%`, left: `${((1 - termIndex) * 100) / 3}%` }}
              >
                {terms.map((t, i) => {
                  const on = i === termIndex;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => goTo(t.first)}
                      aria-current={on ? "true" : undefined}
                      // only the three cells in view take focus
                      tabIndex={Math.abs(i - termIndex) <= 1 ? undefined : -1}
                      className="relative flex h-full flex-1 items-start justify-center focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-action"
                    >
                      <span
                        className={`mt-[3px] whitespace-nowrap font-poppins text-[max(15px,4.6cqw)] leading-none tracking-[-0.04em] transition duration-300 motion-reduce:transition-none ${on ? "text-fg" : "scale-[0.85] text-muted light:text-fg"}`}
                      >
                        {t.label}
                      </span>
                      {/* the diamond on the line, under the year */}
                      <span aria-hidden className={`absolute left-1/2 top-[74.5%] h-[max(7px,1.85cqw)] w-[max(7px,1.85cqw)] -translate-x-1/2 -translate-y-1/2 rotate-45 border-[1.5px] border-surface transition duration-300 motion-reduce:transition-none light:border-game-band ${on ? "bg-action" : "scale-[0.85] bg-muted light:bg-white"}`} />
                    </button>
                  );
                })}
              </div>
            </div>
            <button type="button" onClick={() => goTo(terms[termIndex + 1]?.first)} disabled={termIndex === terms.length - 1} aria-label="Later year" className="group z-10 flex w-11 shrink-0 items-center justify-center disabled:opacity-30">
              <Triangle className="rotate-90" />
            </button>
          </div>
        )}

        <div className="relative">
          {/* a mouse can't swipe: arrows where the pointer is fine, a card at a time as the game's scroller, over the
              neighbours' cards at the row's edges (19.6cqw of padding, so never over the centred card) */}
          {[
            { label: "Earlier chapter", to: series[shownIndex - 1], side: "left-1", Icon: ChevronLeft },
            { label: "Later chapter", to: series[shownIndex + 1], side: "right-1", Icon: ChevronRight },
          ].map(({ label, to, side, Icon }) => (
            <button
              key={label}
              type="button"
              onClick={() => goTo(to)}
              disabled={!to}
              aria-label={label}
              className={`absolute top-1/2 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-ink/70 text-fg backdrop-blur-sm hover:bg-ink/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-action disabled:invisible [@media(pointer:fine)]:flex ${side}`}
            >
              <Icon size={22} />
            </button>
          ))}
          {/* the cards, centred: a card is 657 of 1080 units (60.8cqw), one every 750 (8.6cqw apart) */}
          <ol
            ref={row}
            onScroll={onScroll}
            onPointerDown={dragStart}
            onPointerMove={dragMove}
            onPointerUp={dragEnd}
            onPointerCancel={dragEnd}
            onClickCapture={(e) => {
              if (!dragClick.current) return;
              dragClick.current = false;
              e.preventDefault();
              e.stopPropagation();
            }}
            // relative: the cards' offsetLeft (nearest) is measured from the row; no snapping while a mouse drags it
            className={`relative flex gap-[8.6cqw] overflow-x-auto px-[19.6cqw] pb-[5cqw] pt-[3cqw] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
              free ? "cursor-grabbing select-none" : "snap-x snap-mandatory [@media(pointer:fine)]:cursor-grab"
            }`}
          >
            {series.map((s, i) => {
              const first = s.parts.find((p) => p.available);
              const here = s.id === reading;
              const wide = s.cardShape === "wide";
              const on = i === shownIndex;
              const read = readOf(s);
              const synopsis = s.descriptionEn || s.description;
              const href = here ? `${BASE}?resume=1` : first ? `${BASE}?story=${first.slug}` : `${BASE}?menu=1`;
              return (
                <li key={s.id} data-series={s.id} className="w-[60.8cqw] shrink-0 snap-center">
                  {/* the heading: the month over the line (which runs on into the neighbours'), the state mark on it,
                      the parts read under it on the centred card */}
                  <div className="relative flex flex-col items-center">
                    <span className="max-w-full truncate font-poppins text-[max(13px,4.26cqw)] leading-tight text-action light:text-fg">{s.monthText || s.yearText}</span>
                    <span className="relative mt-[0.8cqw] flex h-[max(14px,3.7cqw)] w-full items-center justify-center">
                      <span aria-hidden className={`absolute inset-y-1/2 h-[max(1.5px,0.56cqw)] -translate-y-1/2 bg-line light:bg-[#73a1fc] ${i === 0 ? "left-1/2" : "-left-[4.3cqw]"} ${i === series.length - 1 ? "right-1/2" : "-right-[4.3cqw]"}`} />
                      <StateMark done={read === s.parts.length && read > 0} />
                    </span>
                    <span className={`mt-[0.4cqw] font-poppins text-[max(11px,2.4cqw)] tabular-nums leading-tight text-muted transition-opacity duration-300 ${on ? "opacity-100" : "opacity-0"}`} aria-hidden={!on}>
                      {read} / {s.parts.length}
                    </span>
                  </div>
                  <a
                    href={href}
                    // a tap on a card at the side centres it, as the game's cells do; the centred one opens. Centred by where it
                    // is now (a tap right after a swipe comes before the row settles); the keyboard's Enter opens
                    onPointerDown={() => (pointerAt.current = performance.now())}
                    draggable={false}
                    onClick={(e) => {
                      const el = row.current;
                      const box = e.currentTarget.getBoundingClientRect();
                      const mid = el ? el.getBoundingClientRect().left + el.clientWidth / 2 : 0;
                      const byPointer = performance.now() - pointerAt.current < 1500;
                      if (!byPointer || !el || Math.abs(box.left + box.width / 2 - mid) <= CENTRED_PX) return;
                      e.preventDefault();
                      goTo(s);
                    }}
                    aria-label={`${here ? "Continue reading " : ""}${s.yearText} ${s.monthText}: ${s.titleEn ?? s.title}`}
                    className={`relative mt-[1.6cqw] block overflow-hidden rounded-[3.05cqw] bg-surface shadow-[0_2.9cqw_0_rgba(0,0,0,0.35)] transition-opacity light:shadow-[0_2.9cqw_0_rgba(0,0,0,0.06)] duration-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action ${wide ? "aspect-[1000/380]" : "aspect-[657/1115]"} ${on ? "opacity-100" : "opacity-60"}`}
                  >
                    <img src={assetUrl(s.card!)} alt="" loading="lazy" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
                    {here && (
                      <span className="absolute left-[2.4cqw] top-[2.4cqw] rounded-full bg-action px-2 py-0.5 font-poppins text-[max(10px,2.2cqw)] font-medium leading-tight text-ink light:bg-game-slate light:text-white">Reading</span>
                    )}
                    {/* the lower 400 of 1115 units: black from 0 to 45%, starting 12% in; the title and the synopsis on it */}
                    <span className={`absolute inset-x-0 bottom-0 flex flex-col justify-end bg-[linear-gradient(to_bottom,rgba(0,0,0,0)_12%,rgba(0,0,0,0.45))] px-[3.9cqw] text-white ${wide ? "top-0 pb-[1.6cqw]" : "h-[36%] pb-[3.2cqw]"}`}>
                      <span lang="ja" className="line-clamp-2 text-center font-jp text-[max(12px,2.7cqw)] font-medium leading-snug">{s.title}</span>
                      {s.titleEn && <span className="mt-0.5 line-clamp-1 text-center text-[max(10px,2.2cqw)] leading-snug text-white/80">{s.titleEn}</span>}
                      {!wide && (
                        <span lang={s.descriptionEn ? "en" : "ja"} className={`mt-[1.2cqw] line-clamp-4 text-left text-[max(10.5px,2.4cqw)] font-medium leading-snug ${s.descriptionEn ? "" : "font-jp"}`}>
                          {synopsis}
                        </span>
                      )}
                    </span>
                  </a>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      {shown && (
        <div className="pb-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setView((v) => ({ ...v, id: shown.id, more: !v.more }))}
              aria-expanded={view.more}
              className="-ml-2 mr-auto inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-action hover:underline hover:underline-offset-4 light:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
            >
              {view.more ? "Less" : "More"}
            </button>
            {series.length > 1 && (
              <button
                type="button"
                onClick={() => setAuto((a) => !a)}
                aria-label={auto ? "Stop moving through the chapters" : "Move through the chapters"}
                className="flex h-11 w-11 items-center justify-center rounded-full text-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
              >
                {auto ? <Pause size={18} /> : <Play size={18} />}
              </button>
            )}
            {/* the game's NOW button: to the latest chapter. Its place is kept while it's hidden, so the pause button
                beside it doesn't jump under a pointer heading for it */}
            {latest && (
              <button
                type="button"
                onClick={() => goTo(latest)}
                disabled={latest.id === shown.id}
                aria-label="Go to the latest chapter"
                className="flex h-11 items-center rounded-full px-5 font-poppins text-sm font-medium text-action ring-1 ring-line light:text-fg hover:ring-action focus-visible:outline focus-visible:outline-2 focus-visible:outline-action disabled:invisible"
              >
                → NOW
              </button>
            )}
          </div>
          {view.more && (
            <div className="pb-1">
              <p lang="ja" className="font-jp text-sm leading-relaxed">
                {shown.description}
              </p>
              {shown.descriptionEn && <p className="mt-1 text-sm leading-relaxed text-muted">{shown.descriptionEn}</p>}
              <ol className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2">
                {shown.parts.map((p) => (
                  <li key={p.scriptId}>
                    <a
                      href={p.available ? `${BASE}?story=${p.slug}` : `${BASE}?menu=1`}
                      className="group block rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
                    >
                      <PartThumb part={p} lazy className="aspect-[828/238] w-full rounded-md" />
                      <span className="mt-1 flex items-center gap-1 text-xs text-muted group-hover:text-fg group-hover:underline group-hover:underline-offset-4">
                        <span className="truncate">{p.label}</span>
                        {library.progress[p.scriptId]?.finished && <span aria-label="read" className="text-action light:text-fg">✓</span>}
                      </span>
                    </a>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** The game's state mark (ui_activityrecord_icon_pochi: a dot ringed in its periwinkle, here `action`), filled with a check once read. */
function StateMark({ done }: { done: boolean }) {
  return done ? (
    <span role="img" aria-label="all parts read" className="relative flex h-[max(14px,3.7cqw)] w-[max(14px,3.7cqw)] items-center justify-center rounded-full bg-action text-[max(8px,2cqw)] font-medium leading-none text-ink">
      ✓
    </span>
  ) : (
    <span aria-hidden className="relative h-[max(11px,2.8cqw)] w-[max(11px,2.8cqw)] rounded-full border-[max(2.5px,0.5cqw)] border-action bg-ink" />
  );
}

/** The game's triangle (ui_activityrecord_icon_triangle, 34 x 20, pointing up), in `muted`. */
function Triangle({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 34 20" aria-hidden className={`h-[10px] w-[17px] fill-muted group-enabled:group-hover:fill-fg ${className}`}>
      <path d="M17 1.5 32.5 18.5H1.5Z" strokeLinejoin="round" />
    </svg>
  );
}

const termKey = (s: StoryIndexSeries) => (s.segment === 0 ? `y${s.fiscalYear}` : `s${s.segment}`);

/**
 * The year band's cells in order: the main story's school years as the game prints them (2022 for 102期, from
 * April), then the two special chapters (AdvSeries segment 1, "Chapter PERENNIAL" and "Chapter BRIGHT SEEDS") as one,
 * "Specials" (the game gives them their own screen; "Chapter" on its own was unclear to the user). Each with its first
 * chapter, where its cell jumps.
 */
function termsOf(series: StoryIndexSeries[]) {
  const out: { key: string; label: string; first: StoryIndexSeries }[] = [];
  for (const s of series) {
    const key = termKey(s);
    if (out.some((t) => t.key === key)) continue;
    out.push({ key, label: s.segment === 0 ? String(s.fiscalYear) : "Specials", first: s });
  }
  return out;
}

/** A part's thumbnail (the game's 828x238 frame from it), or a placeholder where the index has none. */
export function PartThumb({ part, lazy = false, className }: { part: StoryIndexPart; lazy?: boolean; className: string }) {
  if (!part.thumbnail) return <span className={`block bg-line ${className}`} />;
  return <img src={assetUrl(part.thumbnail)} alt="" loading={lazy ? "lazy" : undefined} className={`bg-line object-cover ${className}`} />;
}
