import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { CAST_NAMES_EN, MEMBER_COLORS, MEMBER_NAMES_EN } from "../live/memberColors";
import { MemberBadge } from "../components/MemberBadge";
import { REDUCED_MOTION } from "./visibility";
import { CAROUSEL_ARROW, scrollCarouselTo, useCarouselPaging } from "../components/scrollCarousel";
import { fmtClock, jstDate, liveLink } from "../live/format";
import type { LiveIndexEntry } from "../live/LiveBrowser";
import { isJapanese, useLiveName } from "../i18n/liveNames";
import { termLabel } from "../i18n/terms";
import { useStoryTerms } from "../i18n/storyTerms";
import { uiLang } from "../i18n/lang";

/**
 * The front page's clips: a few seconds of the choreo viewer at moments picked by hand, rendered silent ahead of time
 * (scripts/render_home_clips.mjs) and described by public/data/home_clips.json (scripts/build_home_clips.py).
 * docs/live-viewer.md, "Front page clips".
 */
export interface HomeClip {
  id: string;
  /** the viewer's live id (live.html?live=) */
  live: string;
  /** the moment's start and length, live seconds */
  t: number;
  dur: number;
  /** a With×MEETS room, streamed portrait (9:16) */
  portrait: boolean;
  /** the archive's name and start */
  name: string;
  liveStart: string;
  /** the live's length, for the setlist ribbon */
  duration: number;
  /** character ids on stage at the moment */
  members: number[];
  song: { ja: string; en: string } | null;
  /** the live's songs, each to the next timeline's start, with the game's jacket (its JacketId) where it has one */
  setlist: { start: number; end: number; ja: string; en: string; jacket?: string }[];
  /** a With×MEETS line: the subtitle cues of the moment (machine-made, picked and checked by hand) */
  quote?: { s: number; e: number; c: number | null; ja: string; en: string }[];
}

export const clipVideo = (c: HomeClip) => assetUrl(`/assets/live/clips/${c.id}.mp4`);
export const clipPoster = (c: HomeClip) => assetUrl(`/assets/live/clips/${c.id}.webp`);
export { liveLink };
/** The viewer at the clip's moment. */
export const clipLink = (c: HomeClip) => liveLink(c.live, c.t);

/**
 * Whether clips start by themselves: not with reduced motion, nor on a connection that asks to save data or is too slow
 * for a megabyte (`navigator.connection`, Chrome on Android; iPhones don't say). Otherwise the poster and a play button.
 */
function useAutoplay(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const read = () => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    return !matchMedia(query).matches && !conn?.saveData && !/(^|-)2g$/.test(conn?.effectiveType ?? "");
  };
  const [ok, setOk] = useState(read);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setOk(read());
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return ok;
}

/** How long a montage holds a clip that failed to play (its poster) before moving on */
const FAILED_HOLD_MS = 6000;

/** What a clip's player shows: its video and poster, and a key that's new for each clip. */
export interface ClipMedia {
  id: string;
  src: string;
  poster: string;
  /**
   * The poster isn't the video's first frame (the 3D Viewer demo's is its finished scene): it then shows only when the
   * clip doesn't play by itself (reduced motion, a refusal, a failed video), not as the frame before playback starts.
   */
  posterNotFirst?: boolean;
}
const clipMedia = (c: HomeClip): ClipMedia => ({ id: c.id, src: clipVideo(c), poster: clipPoster(c) });

/**
 * A muted clip that plays while it's on screen (and the tab is visible), from its poster (its first frame, so a new clip
 * doesn't flash). `onEnded` with `loop` off moves a montage on. Play is refused by iPhones in Low Power Mode: then the
 * play button, as without autoplay. A video that fails shows its poster. `videoRef` lets a caller follow the clip's clock,
 * and `playRef` ask it to play (as its play button does).
 */
export function ClipVideo({ media, loop, onEnded, videoRef, playRef, className, frame, suspended = false, children }: {
  media: ClipMedia;
  loop: boolean;
  /** covered (ClipStage's picture of a concert without a clip over it): paused, kept mounted */
  suspended?: boolean;
  onEnded?: () => void;
  videoRef?: RefObject<HTMLVideoElement>;
  playRef?: MutableRefObject<(() => void) | null>;
  className: string;
  /** the montage's frame, which the front page's entrance settles into (data-frame) */
  frame?: boolean;
  children?: ReactNode;
}) {
  const auto = useAutoplay();
  const box = useRef<HTMLDivElement>(null);
  const ownRef = useRef<HTMLVideoElement>(null);
  const ref = videoRef ?? ownRef;
  const [want, setWant] = useState(auto);
  const [playing, setPlaying] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  // the video didn't load or decode: its poster stands in (a black box otherwise, where the poster isn't its first frame)
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [media.id]);
  // a montage moves on past a clip that failed once its poster has shown about as long as a clip plays, while it would be
  // playing (the video's `ended` never comes)
  const ended = useRef(onEnded);
  ended.current = onEnded;
  useEffect(() => {
    if (!failed || loop || !want || !onScreen) return;
    const t = window.setTimeout(() => ended.current?.(), FAILED_HOLD_MS);
    return () => window.clearTimeout(t);
  }, [failed, loop, want, onScreen]);
  useEffect(() => setWant(auto), [auto]);
  if (playRef) playRef.current = () => setWant(true);
  useEffect(() => {
    // off screen only once it has stayed off for a moment: a montage's next clip slides in from the side (ClipStage),
    // out of view for its first frames, and would otherwise pause and play again
    let off = 0;
    const io = new IntersectionObserver(
      ([e]) => {
        window.clearTimeout(off);
        if (e.isIntersecting) setOnScreen(true);
        else off = window.setTimeout(() => setOnScreen(false), 600);
      },
      { threshold: 0.25 },
    );
    io.observe(box.current!);
    return () => {
      window.clearTimeout(off);
      io.disconnect();
    };
  }, []);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const sync = () => {
      // only a refusal (NotAllowedError: Low Power Mode, no autoplay) means "ask"; an AbortError is a play cut short by
      // the next clip or a pause, which says nothing about autoplay
      if (want && onScreen && !suspended && !document.hidden) v.play().catch((e: DOMException) => e.name === "NotAllowedError" && setWant(false));
      else v.pause();
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [want, onScreen, suspended, media.id, ref]);
  return (
    <div ref={box} data-frame={frame || undefined} className={`relative overflow-hidden bg-black ${className}`}>
      <video
        // a new element per clip: its poster shows at once, and the old one's frames can't linger
        key={media.id}
        ref={ref}
        src={media.src}
        poster={media.posterNotFirst && want && !failed ? undefined : media.poster}
        muted
        playsInline
        loop={loop}
        preload={want ? "auto" : "none"}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={onEnded}
        onError={() => setFailed(true)}
        className="absolute inset-0 h-full w-full object-cover"
        aria-hidden
      />
      {children}
      {/* nothing to play once the video has failed */}
      {!failed && (
        <button
          type="button"
          onClick={() => setWant((w) => !w)}
          aria-label={playing ? "Pause the clip" : "Play the clip"}
          className="absolute bottom-2 right-2 flex h-11 w-11 items-center justify-center rounded-md bg-black/55 text-white hover:bg-black/75 focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
        >
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
      )}
    </div>
  );
}

/** Each member on stage as her badge (her colour and symbol), with the names for a screen reader. */
export function MemberRow({ ids }: { ids: number[] }) {
  const named = ids.filter((id) => MEMBER_COLORS[id]);
  if (!named.length) return null;
  return (
    <span className="flex flex-wrap items-center gap-1" role="img" aria-label={`On stage: ${named.map((id) => CAST_NAMES_EN[id] ?? id).join(", ")}`}>
      {named.map((id) => (
        <MemberBadge key={id} characterId={id} decorative />
      ))}
    </span>
  );
}

/** A live's song: each runs to the next timeline's start (home_clips.json's and home_lives.json's setlists). */
export type SetlistSong = HomeClip["setlist"][number];

/**
 * What the stage and the phone's setlist sheet know about a Fes×LIVE concert, with a clip or without: Home.tsx joins
 * live_index.json (name, start, thumbnail, who's in it, venue) and home_lives.json (setlist, length, story place).
 */
export interface StageLive {
  /** the viewer's live id (live.html?live=) */
  id: string;
  name: string;
  liveStart: string | null;
  /** the archive's thumbnail, under /assets/ (none for the 2023 concerts) */
  thumbnail?: string;
  /** who's in it (live_index.json `characters`) */
  members: number[];
  venue?: string;
  duration: number;
  setlist: SetlistSong[];
  /** the story part it follows (story_lives.json), for "After 103期 Episode 7, Part 2" */
  after?: { slug: string; label: string };
}

const BASE = import.meta.env.BASE_URL;

/** Whether a moment (live seconds) is in this song: the ribbon and the setlist light the same one. */
const inSong = (t: number | undefined, s: SetlistSong) => t !== undefined && t >= s.start && t < s.end;

/** The live's songs along its length, the one playing lit and the moment marked (a clip's; none for a live without). */
function SetlistRibbon({ setlist, duration, t }: { setlist: SetlistSong[]; duration: number; t?: number }) {
  if (!setlist.length || !(duration > 0)) return null;
  const at = (x: number) => `${(Math.min(Math.max(x, 0), duration) / duration) * 100}%`;
  return (
    <div className="relative mt-3 h-1.5 w-full bg-line" aria-hidden>
      {setlist.map((s) => (
        <span
          key={`${s.start}`}
          className={`absolute inset-y-0 ${inSong(t, s) ? "bg-action-gradient" : "bg-muted/40"}`}
          style={{ left: at(s.start), width: `calc(${at(s.end)} - ${at(s.start)})` }}
        />
      ))}
      {t !== undefined && <span className="absolute -bottom-1 -top-1 w-0.5 bg-fg" style={{ left: at(t) }} />}
    </div>
  );
}

/** Where the concert was and where it falls in the story: "金沢城公園特設ステージ · After 103期 Episode 7, Part 2". */
export function LiveContext({ venue, after }: { venue?: string; after?: StageLive["after"] }) {
  const terms = useStoryTerms();
  if (!venue && !after) return null;
  const place = venue && terms.venue(venue);
  return (
    <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted">
      {place && (
        <span lang={isJapanese(place) ? "ja" : undefined} className={isJapanese(place) ? "font-jp" : undefined}>
          {place}
        </span>
      )}
      {venue && after && <span aria-hidden>·</span>}
      {after && (
        // the reader at the part the live comes after (its 44 px tap height out of the line's)
        <a href={`${BASE}?story=${after.slug}`} className="-my-2.5 py-2.5 underline decoration-line underline-offset-2 hover:text-fg hover:decoration-fg">
          After {termLabel(after.label)}
        </a>
      )}
    </p>
  );
}

/**
 * The live's songs as the game's own jackets (the ribbon's songs, in pictures), the song of the moment `t` outlined, each
 * opening the viewer at its start (docs/ui.md, "The whole width"). `cols`: the longest setlist it may show, so the row
 * keeps its size from live to live.
 */
export function SetlistJackets({ live, name, duration, setlist, t, cols, className = "" }: {
  live: string;
  name: string;
  duration: number;
  setlist: SetlistSong[];
  t?: number;
  cols: number;
  className?: string;
}) {
  return (
    <section aria-label={`Setlist of ${name}`} className={className}>
      {/* no count: the songs with a title only (build_home_clips.py, build_home_lives.py), where the concerts' "8 songs"
          counts every song timeline (竜胆祭 has one without a title). The section's name says it for a screen reader */}
      <p aria-hidden className="text-sm font-medium">
        Setlist
      </p>
      <ol className="mt-2 grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {setlist.map((s, i) => {
          const current = inSong(t, s);
          const title = s.en === s.ja ? s.ja : uiLang() === "en" ? `${s.en} (${s.ja})` : `${s.ja} (${s.en})`;
          return (
            // keyed by its start: a live can play a song twice (105期 竜胆祭 opens with Dream Believers in two timelines)
            <li key={s.start} className="min-w-0">
              <a
                href={liveLink(live, s.start)}
                aria-label={`${String(i + 1).padStart(2, "0")} ${title}, ${fmtClock(s.start, duration)}`}
                aria-current={current ? "true" : undefined}
                className="group block focus-visible:outline-none"
              >
                <span
                  className={`relative block aspect-square overflow-hidden rounded-md bg-surface outline-offset-2 light:bg-line group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-action ${current ? "outline outline-2 outline-action" : ""}`}
                >
                  {s.jacket ? (
                    <img
                      src={assetUrl(`/assets/live/jacket/${s.jacket}.webp`)}
                      alt=""
                      width={288}
                      height={288}
                      loading="lazy"
                      className="h-full w-full object-cover transition group-hover:brightness-110"
                    />
                  ) : (
                    // a song the game's song table doesn't have (no jacket): its title on the tile
                    <span className="flex h-full items-center justify-center p-1.5 text-center font-jp text-xs leading-tight">{s.ja}</span>
                  )}
                  {/* its place in the show */}
                  <span
                    className={`absolute left-1 top-1 rounded px-1 text-[10px] font-medium tabular-nums leading-4 text-white ${current ? "bg-action-gradient" : "bg-black/60"}`}
                  >
                    {String(i + 1).padStart(2, "0")}
                  </span>
                </span>
                <span className="mt-1 block truncate text-xs group-hover:underline group-hover:underline-offset-2">{s.en}</span>
                <span className="block text-[11px] tabular-nums text-muted">{fmtClock(s.start, duration)}</span>
              </a>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/**
 * The montage at the top of the page: one Fes×LIVE moment after another, each linking to the viewer at that second.
 * `preview` (a concert the list is pointing at) holds the stage on that live: its clip, looping, or for a concert
 * without one (14 of the 20) its archive picture and setlist ribbon. With `extras` (Home.tsx: from 1280 px, where the
 * stage has a column of its own) the moments follow it as a row of posters (the song jackets were dropped as
 * repeating them: the user, 2026-12-22). A move to another moment slides. `onLive` says which
 * concert is on stage, for the list to mark.
 */
export function ClipStage({ clips, lives, preview, fallback, extras = false, onLive, onRelease }: {
  clips: HomeClip[];
  /** every concert by its viewer id: venue, story place, and the stage's picture and setlist for one without a clip */
  lives: Record<string, StageLive>;
  preview: string | null;
  fallback: ReactNode;
  extras?: boolean;
  onLive?: (id: string | null) => void;
  /** a moment picked while a concert from the list is held on the stage: the list lets go of it (Home.tsx) */
  onRelease?: () => void;
}) {
  const liveName = useLiveName();
  const [index, setIndex] = useState(0);
  // the pointer or keyboard focus in the moments: the clip holds (loops), so the one aimed at stays put
  const [pointerIn, setPointerIn] = useState(false);
  const [focusIn, setFocusIn] = useState(false);
  // the counter is announced for the user's own moves, not each time the montage moves on by itself
  const [announce, setAnnounce] = useState(false);
  const held = preview ? clips.find((c) => c.live === preview) : undefined;
  // a concert without a clip, pointed at: its picture and setlist
  const still = preview && !held ? lives[preview] : undefined;
  // the montage's moment (its index into the clips)
  const at = index % Math.max(1, clips.length);
  const clip = held ?? clips[at];
  const shown = still?.id ?? clip?.live ?? null;
  const report = useRef(onLive);
  report.current = onLive;
  useEffect(() => report.current?.(shown), [shown, !!onLive]); // eslint-disable-line react-hooks/exhaustive-deps
  // the moments' row gone (a window narrowed under 1280 px): what held the clip for it goes with it
  useEffect(() => {
    if (extras) return;
    setPointerIn(false);
    setFocusIn(false);
  }, [extras]);
  // a move to another moment slides: the frame on screen (snapshot into `ghost`) out, the next clip in from the side it
  // comes from, the caption fading over (none under reduced motion: the clip cuts, as before)
  const video = useRef<HTMLVideoElement>(null);
  const ghost = useRef<HTMLCanvasElement>(null);
  const slider = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLAnchorElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
  const slideDir = useRef(0);
  const ghostAnim = useRef<Animation | null>(null);
  // the clips' posters, loaded ahead (the one on screen and the next): the frame to slide out when the video has none yet
  // (a refused autoplay, a clip still loading); a fresh Image wouldn't be ready to draw at once
  const posters = useRef(new Map<string, HTMLImageElement>());
  const poster = (c: HomeClip) => {
    let img = posters.current.get(c.id);
    if (!img) {
      img = new Image();
      img.src = clipPoster(c);
      posters.current.set(c.id, img);
    }
    return img;
  };
  /** The frame on screen into the ghost, to slide out `d` (1: to the left, the next clip coming from the right). */
  const snapshot = (d: number) => {
    const c = ghost.current;
    const ctx = c?.getContext("2d");
    // only when the montage itself moves (not under a concert held from the list, nor with one clip)
    if (!c || !ctx || !clip || held || still || clips.length < 2 || matchMedia(REDUCED_MOTION).matches) return;
    // a canvas the video taints still shows it: it's only drawn, never read
    const img = poster(clip);
    const src: CanvasImageSource | null =
      video.current && video.current.readyState >= 2 ? video.current : img.complete && img.naturalWidth ? img : null;
    if (!src) return;
    ctx.drawImage(src, 0, 0, c.width, c.height);
    slideDir.current = d;
  };
  const step = (d: number, byUser = true) => {
    setAnnounce(byUser);
    snapshot(d);
    setIndex((i) => (i + d + clips.length) % clips.length);
  };
  const pick = (i: number) => {
    setAnnounce(true);
    if (held || still) {
      // the pointed-at concert gives way to the moment picked (no slide: the stage wasn't on the montage)
      onRelease?.();
      setIndex(i);
      return;
    }
    if (i === at) return;
    snapshot(i > at ? 1 : -1);
    setIndex(i);
  };
  // the moments' row: five to a view, paged by its arrows (a mouse can't swipe; their ends measured again as the column
  // resizes); the moment on stage (the montage's, or one held from the list) scrolled into view when it's outside it,
  // and when the row appears, but not while the pointer or keyboard focus is in the row
  const strip = useCarouselPaging<HTMLOListElement>();
  useLayoutEffect(() => {
    const row = strip.row.current;
    if (!row) return;
    strip.measure();
    const ro = new ResizeObserver(strip.measure);
    ro.observe(row);
    return () => ro.disconnect();
  }, [strip.measure, extras, clips.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const onStage = clip && !still ? clips.indexOf(clip) : -1;
  const shownOnce = useRef(false);
  useEffect(() => {
    const row = strip.row.current;
    const item = onStage >= 0 ? (row?.children[onStage] as HTMLElement | undefined) : undefined;
    if (!row || !item) {
      shownOnce.current = false;
      return;
    }
    if (pointerIn || focusIn) return;
    const r = row.getBoundingClientRect();
    const b = item.getBoundingClientRect();
    // smooth for a move, at once when the row first shows
    if (b.left < r.left - 1 || b.right > r.right + 1) scrollCarouselTo(row, item, "start", shownOnce.current);
    shownOnce.current = true;
  }, [onStage, extras]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const d = slideDir.current;
    slideDir.current = 0;
    const c = ghost.current;
    if (!d || !c || !slider.current) return;
    const timing = { duration: 500, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };
    // a move during the last one's slide takes over: only the current slide hides the ghost when it's done
    ghostAnim.current?.cancel();
    c.style.visibility = "visible";
    const out = c.animate([{ transform: "translateX(0)" }, { transform: `translateX(${-100 * d}%)` }], timing);
    ghostAnim.current = out;
    out.onfinish = () => {
      if (ghostAnim.current === out) c.style.visibility = "hidden";
    };
    slider.current.getAnimations().forEach((a) => a.cancel());
    slider.current.animate([{ transform: `translateX(${100 * d}%)` }, { transform: "translateX(0)" }], timing);
    for (const el of [titleRef.current, infoRef.current]) el?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 350, easing: "ease-out" });
  }, [clip?.id]);
  // the posters of the clip on screen and the next, so the cut to the next shows a frame at once and a slide has one to
  // draw
  const next = clips[(index + 1) % Math.max(1, clips.length)];
  useEffect(() => {
    if (clip) poster(clip);
    if (next) poster(next);
  }, [clip?.id, next?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!clip && !still) return <>{fallback}</>;
  const info = shown ? lives[shown] : undefined;
  // what the caption, the ribbon and the setlist show: the clip's moment, or the pointed-at concert as a whole
  const live = still
    ? { id: still.id, name: still.name, liveStart: still.liveStart, members: still.members, duration: still.duration, setlist: still.setlist, t: undefined }
    : { id: clip!.live, name: clip!.name, liveStart: clip!.liveStart, members: clip!.members, duration: clip!.duration, setlist: clip!.setlist, t: clip!.t };
  return (
    <section
      aria-roledescription="carousel"
      aria-label="Moments from the Fes×LIVE concerts"
      onKeyDown={(e) => {
        if (held || still) return;
        if (e.key === "ArrowLeft") step(-1);
        else if (e.key === "ArrowRight") step(1);
        else return;
        e.preventDefault();
      }}
    >
      {/* a concert without a clip pointed at: its picture over the montage, which stays mounted (holding its clip) so
          it doesn't load again from the start when the pointer moves on */}
      <div className="relative overflow-hidden md:rounded-lg">
        <div ref={slider}>
          {clip && (
            <ClipVideo media={clipMedia(clip)} loop={!!held || !!still || clips.length < 2 || pointerIn || focusIn} onEnded={() => step(1, false)} videoRef={video} suspended={!!still} className="aspect-video w-full md:rounded-lg" frame>
              <a href={clipLink(clip)} tabIndex={still ? -1 : undefined} className="absolute inset-0 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-action">
                <span className="sr-only">
                  Open {liveName(clip.name)} at {fmtClock(clip.t, clip.duration)}
                </span>
              </a>
            </ClipVideo>
          )}
        </div>
        {/* the frame that was on screen, sliding out (960 x 540: the clips' own size) */}
        <canvas ref={ghost} width={960} height={540} aria-hidden className="pointer-events-none invisible absolute inset-0 h-full w-full" />
        {still && (
          // the archive's picture (the 2023 concerts have none: their name holds the frame)
          <div data-frame={clip ? undefined : true} className={`${clip ? "absolute inset-0 z-10" : "relative aspect-video w-full"} overflow-hidden bg-surface light:bg-line md:rounded-lg`}>
            {still.thumbnail ? (
              <img src={assetUrl(`/assets/${still.thumbnail}`)} alt="" className="absolute inset-0 h-full w-full object-cover" />
            ) : (
              <span className="absolute inset-0 flex items-center justify-center p-6 text-center font-jp text-lg text-muted">{liveName(still.name)}</span>
            )}
            <a href={liveLink(still.id)} className="absolute inset-0 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-action">
              <span className="sr-only">Open {liveName(still.name)}</span>
            </a>
          </div>
        )}
      </div>
      <div className="px-5 pt-3 md:px-0">
        <div className="flex items-start gap-3">
          <a href={still ? liveLink(still.id) : clipLink(clip!)} ref={titleRef} className="min-w-0 flex-1 hover:underline hover:decoration-muted hover:underline-offset-4">
            {!still && clip!.song && (
              uiLang() === "en" ? (
                // the song's official English title (the song database's: data_cache/hasu_song_titles.json), its own beside
                <span className="block truncate text-base font-medium text-fg">
                  {clip!.song.en}
                  {clip!.song.en !== clip!.song.ja && <span lang="ja" className="ml-2 font-jp text-sm font-normal text-muted">{clip!.song.ja}</span>}
                </span>
              ) : (
                <span className="block truncate font-jp text-base font-medium text-fg">
                  {clip!.song.ja}
                  {clip!.song.en !== clip!.song.ja && <span className="ml-2 font-sans text-sm font-normal text-muted">{clip!.song.en}</span>}
                </span>
              )
            )}
            <span className={`block truncate font-jp ${still ? "text-base font-medium text-fg" : "text-sm text-muted"}`}>{liveName(live.name)}</span>
          </a>
          {!held && !still && clips.length > 1 && (
            <div className="-mr-2 -mt-2 flex shrink-0 items-center text-muted">
              <button type="button" onClick={() => step(-1)} aria-label="Previous moment" className="flex h-11 w-11 items-center justify-center rounded-md hover:text-fg">
                <ChevronLeft size={20} />
              </button>
              <span className="w-10 text-center text-xs tabular-nums" aria-live={announce ? "polite" : "off"}>
                {at + 1} / {clips.length}
              </span>
              <button type="button" onClick={() => step(1)} aria-label="Next moment" className="flex h-11 w-11 items-center justify-center rounded-md hover:text-fg">
                <ChevronRight size={20} />
              </button>
            </div>
          )}
        </div>
        <div ref={infoRef}>
          <div className="mt-1.5 flex items-center gap-3 text-xs text-muted">
            <span className="tabular-nums">{jstDate(live.liveStart)}</span>
            <MemberRow ids={live.members} />
          </div>
          <LiveContext venue={info?.venue} after={info?.after} />
        </div>
        <SetlistRibbon setlist={live.setlist} duration={live.duration} t={live.t} />
        {extras && (
          <div
            onPointerEnter={() => setPointerIn(true)}
            onPointerLeave={() => setPointerIn(false)}
            // keyboard focus (a click's focus would hold the clip until the next click elsewhere)
            onFocus={(e) => (e.target as Element).matches(":focus-visible") && setFocusIn(true)}
            onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFocusIn(false)}
          >
            {clips.length > 1 && (
              <>
                <div className="mt-4 flex items-center justify-between">
                  <p aria-hidden className="text-sm font-medium">
                    Moments
                  </p>
                  {/* a mouse can't swipe: arrows where the pointer is fine */}
                  <div className="-my-2 -mr-2 hidden text-muted [@media(pointer:fine)]:flex">
                    <button type="button" onClick={() => strip.page(-1)} disabled={strip.ends.start} aria-label="Earlier moments" className={CAROUSEL_ARROW}>
                      <ChevronLeft size={20} />
                    </button>
                    <button type="button" onClick={() => strip.page(1)} disabled={strip.ends.end} aria-label="Later moments" className={CAROUSEL_ARROW}>
                      <ChevronRight size={20} />
                    </button>
                  </div>
                </div>
                {/* five to a view (about 160 px at 1920 px), each named by its song and live (the user, 2026-12-22: "a bit
                    larger and say what live + song"); padded so the outline isn't clipped by the scroll box */}
                <ol
                  ref={strip.row}
                  onScroll={strip.measure}
                  aria-label="Moments"
                  className="-mx-1 mt-1 grid snap-x snap-mandatory scroll-px-1 auto-cols-[calc((100%-2rem)/5)] grid-flow-col gap-2 overflow-x-auto px-1 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  {clips.map((c, i) => {
                    const on = !still && c.id === clip!.id;
                    return (
                      <li key={c.id} className="min-w-0 snap-start">
                        <button
                          type="button"
                          onClick={() => pick(i)}
                          aria-label={c.song ? `${uiLang() === "en" ? c.song.en : c.song.ja}, ${liveName(c.name)}` : liveName(c.name)}
                          aria-current={on ? "true" : undefined}
                          className="group block w-full text-left focus-visible:outline-none"
                        >
                          <img
                            src={clipPoster(c)}
                            alt=""
                            loading="lazy"
                            className={`aspect-video w-full rounded-md bg-surface object-cover outline-offset-2 transition group-hover:brightness-110 group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-action light:bg-line ${on ? "outline outline-2 outline-action" : ""}`}
                          />
                          {c.song && <span className={`mt-1.5 block truncate font-jp text-xs ${on ? "font-medium" : ""}`}>{uiLang() === "en" ? c.song.en : c.song.ja}</span>}
                          {/* two lines: cut to one, "105期 Fes×LIVE -竜胆祭-" and "-撫子祭-" both read "105期 Fes×LIVE …" */}
                          <span className={`line-clamp-2 font-jp text-[11px] leading-snug text-muted ${c.song ? "" : "mt-1.5"}`}>{liveName(c.name)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * The featured With×MEETS (the one whose anniversary is nearest: calendar.tsx featuredStream). Its archive thumbnail,
 * title and who was there; for a stream with a hand-picked line (moments.json), the room's clip, upright or landscape
 * as it was streamed, with the line instead. Not a clip for every stream: those would go stale whenever a costume or a
 * room is re-exported.
 */
export function FeaturedStream({ live, clip, label, startLink }: { live: LiveIndexEntry; clip?: HomeClip; label: string; startLink: string }) {
  const liveName = useLiveName();
  const cues = clip?.quote ?? [];
  const speaker = cues.find((c) => c.c)?.c ?? null;
  if (!clip) {
    return (
      <a href={startLink} className="group block">
        {live.thumbnail ? (
          <img src={assetUrl(`/assets/${live.thumbnail}`)} alt="" loading="lazy" className="aspect-video w-full rounded-lg bg-surface light:bg-line object-cover" />
        ) : (
          <span className="block aspect-video w-full rounded-lg bg-surface light:bg-line" />
        )}
        <span className="mt-2 block text-xs text-muted">{label}</span>
        <span lang={isJapanese(liveName(live.name)) ? "ja" : undefined} className="mt-0.5 block font-jp font-medium leading-snug group-hover:underline group-hover:underline-offset-4">
          {liveName(live.name)}
        </span>
        <span className="mt-1 flex items-center gap-3 text-xs text-muted">
          <span className="tabular-nums">{jstDate(live.liveStart)}</span>
          <MemberRow ids={live.characters} />
          <span className="font-medium text-fg">Watch from the start</span>
        </span>
      </a>
    );
  }
  return (
    // an upright stream's clip beside the line; a landscape one above it
    <figure className={clip.portrait ? "flex gap-4" : "flex flex-col gap-3"}>
      <ClipVideo media={clipMedia(clip)} loop className={clip.portrait ? "aspect-[9/16] w-28 shrink-0 rounded-lg md:w-32" : "aspect-video w-full rounded-lg"}>
        <a href={clipLink(clip)} className="absolute inset-0 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-action">
          <span className="sr-only">Open {liveName(clip.name)} at {fmtClock(clip.t, clip.duration)}</span>
        </a>
      </ClipVideo>
      <div className="flex min-w-0 flex-col">
        <p className="mb-2 text-xs text-muted">{label}</p>
        <blockquote className="border-l-2 pl-3" style={{ borderColor: speaker ? MEMBER_COLORS[speaker] : undefined }}>
          <p lang="ja" className="font-jp text-lg font-medium leading-snug text-fg">
            {cues.map((c) => c.ja).join("")}
          </p>
          <p className="mt-1.5 text-sm leading-snug text-muted">{cues.map((c) => c.en.replace(/\n/g, " ")).join(" ")}</p>
        </blockquote>
        <figcaption className="mt-auto pt-3 text-xs leading-relaxed text-muted">
          {speaker && <span className="font-medium text-fg">{MEMBER_NAMES_EN[speaker]}</span>}
          {speaker && " · "}
          <span className="font-jp">{clip.name}</span>
          <span className="block">
            {jstDate(clip.liveStart)} ·{" "}
            <a href={startLink} className="font-medium text-fg underline decoration-line underline-offset-2 hover:decoration-fg">
              Watch from the start
            </a>
          </span>
          <span className="block">Subtitles by machine, line checked by hand</span>
        </figcaption>
      </div>
    </figure>
  );
}
