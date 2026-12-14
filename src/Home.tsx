import { useEffect, useState } from "react";
import { assetUrl, dataUrl } from "./remoteAssets";
import { lastRead, type PartProgress } from "./readerLibrary";
import type { StoryIndex, StoryIndexPart, StoryIndexSeries } from "./types/storyIndex";
import type { LiveIndexEntry } from "./live/LiveBrowser";

/**
 * The site's front page: what it is, where to go (the story or the lives), the part left mid-way, and the concerts
 * in 3D.
 * Numbers come from public/data (story_index.json, live_index.json), so they follow the exports.
 */
const BASE = import.meta.env.BASE_URL;
/** The front page's pictures from the game (and the easter egg's stamp). */
const HOME_UI = "/assets/live/ui/home";
/**
 * The easter egg's cast (the reader's `?cast=` link, castSwapStore.ts: Hasu character id : Project SEKAI model id), one
 * stand-in each, by role: the newcomer idol Minori for Kaho, Miku for Sachi the adviser, ...
 */
const PJSK_CAST = [
  "1031:05minori", // Kaho
  "1032:06haruka", // Sayaka
  "1033:14emu", // Rurino
  "1021:08shizuku", // Kozue
  "1022:17kanade", // Tsuzuri
  "1023:07airi", // Megumi
  "1041:04shiho", // Ginko
  "1042:10an", // Kosuzu
  "1043:09kohane", // Hime
  "1051:19ena", // Izumi
  "1052:02saki", // Ceras
  "1011:21miku", // Sachi
].join(",");
/** When the entrance last played (localStorage, ms): at most once a day. */
const INTRO_KEY = "home:intro-at";
/** The footer's links (credits, source code). */
const FOOTER_LINK = "font-medium text-slate-300 underline decoration-slate-600 underline-offset-2 hover:text-white";
const INTRO_COOLDOWN_MS = 24 * 3600 * 1000;

/**
 * Whether the entrance plays: for an arrival from outside the site (a typed address, a shared link, a bookmark), at
 * most once a day; not on a reload, Back or Forward, nor coming back from the reader or the lives. `?intro=1` forces it.
 */
function shouldPlayIntro(): boolean {
  try {
    if (new URLSearchParams(location.search).get("intro") === "1") return true;
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav && nav.type !== "navigate") return false;
    if (document.referrer && new URL(document.referrer).origin === location.origin) return false;
    return Date.now() - Number(localStorage.getItem(INTRO_KEY) ?? 0) > INTRO_COOLDOWN_MS;
  } catch {
    return false; // storage or the APIs unavailable: no entrance
  }
}
/** The title, tagline and description rise in over the full-screen wallpaper (hero-settle holds it until 1.6 s)... */
const TITLE_FROM_MS = 500;
const TITLE_STEP_MS = 150;
/** ...and the rest as it finishes settling into the hero (2.6 s). */
const REST_FROM_MS = 2300;
const REST_STEP_MS = 110;

/** A data file, or null until it arrives (or if it doesn't: the page shows what it has). */
function useData<T>(file: string): T | null {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    let live = true;
    fetch(dataUrl(file))
      .then((r) => (r.ok ? (r.json() as Promise<T>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => live && setData(d))
      .catch((e) => console.warn(`${file}:`, e));
    return () => {
      live = false;
    };
  }, [file]);
  return data;
}

export default function Home() {
  const story = useData<StoryIndex>("story_index.json");
  const lives = useData<{ lives: LiveIndexEntry[] }>("live_index.json")?.lives ?? null;
  const [resume] = useState<PartProgress | null>(() => lastRead());
  const [intro, setIntro] = useState(shouldPlayIntro);
  useEffect(() => {
    if (!intro) return;
    try {
      localStorage.setItem(INTRO_KEY, String(Date.now()));
    } catch {
      // storage blocked
    }
    // a tap, a key or a scroll skips to the finished page (dropping the animations, also those of a section that
    // hasn't arrived yet)
    const skip = () => {
      setIntro(false);
      stop();
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    const stop = () => events.forEach((e) => window.removeEventListener(e, skip));
    events.forEach((e) => window.addEventListener(e, skip, { passive: true }));
    // after the entrance, the listeners have nothing left to skip
    const done = window.setTimeout(stop, 4000);
    return () => {
      window.clearTimeout(done);
      stop();
    };
  }, [intro]);
  /** The i-th item's rise in the entrance: 0–2 the hero's text, then the page (motion-safe: nothing moves with reduced motion). */
  const riseAt = (i: number) => (i < 3 ? TITLE_FROM_MS + i * TITLE_STEP_MS : REST_FROM_MS + (i - 3) * REST_STEP_MS);
  const rise = (i: number) =>
    intro ? { className: "motion-safe:animate-intro-rise", style: { animationDelay: `${riseAt(i)}ms` } } : { className: "", style: undefined };

  const all = story?.series.flatMap((s) => s.parts.map((p) => ({ s, p }))) ?? [];
  const parts = all.filter(({ p }) => p.available);
  const terms = story ? [...new Set(story.series.map((s) => s.yearText).filter(Boolean))] : [];
  const inViewer = lives?.filter((l) => l.viewer) ?? [];
  // an index from before With×MEETS were listed has no liveType: Fes×LIVE only (as in LiveBrowser)
  const concerts = inViewer.filter((l) => (l.liveType ?? 1) === 1).sort((a, b) => (b.liveStart ?? "").localeCompare(a.liveStart ?? ""));
  const streams = inViewer.filter((l) => l.liveType === 2);
  // the Lives card's picture: an archive thumbnail of the stage (TWINKLE STAR FESTIVAL!!, eleven members under the
  // lights); the archive's thumbnails from 2025-03 on are title cards
  const cardLive = inViewer.find((l) => l.viewer?.id === "fes-20240731") ?? concerts[0];
  // the part the reader would resume (readerLibrary.lastRead), with its index entry once story_index has arrived
  const resumedPart = resume ? all.find(({ p }) => p.scriptId === resume.scriptId) : undefined;
  // the main story's first part (the index starts with the 102nd term's side story)
  const firstPart = (parts.find(({ s }) => s.id === 103001) ?? parts[0])?.p;

  return (
    <div className="min-h-screen bg-[#0b0e14] pb-10 text-slate-100 supports-[height:100dvh]:min-h-dvh">
      {/* the entrance: the wallpaper full screen, settling into this hero, then the items below rise in. On a phone the
          hero is the art's whole portrait middle (the square's sides are white), darkening into the page under the title; on
          a wider screen, where that would push everything down, a banner across the top */}
      {/* a phone's hero is at least the art's height and grows with its text (a zoomed page wraps the title further) */}
      <header
        className={`relative flex min-h-[min(142.86vw,90vh)] flex-col justify-end md:block md:h-[clamp(280px,52vh,420px)] md:min-h-0 md:overflow-hidden ${intro ? "phone:motion-safe:animate-hero-settle-min md:motion-safe:animate-hero-settle" : ""}`}
      >
        <div className="absolute inset-0 overflow-hidden">
          <img
            src={assetUrl(`${HOME_UI}/image_home_wallpaper_default.webp`)}
            alt=""
            // a wide screen fades the art's white sides into the page
            className={`absolute inset-0 h-full w-full object-cover md:object-[50%_42%] md:[mask-image:linear-gradient(to_right,transparent,black_30%,black_70%,transparent)] ${intro ? "motion-safe:animate-hero-zoom" : ""}`}
          />
          {/* the title sits on this, and it is the page's colour by the art's foot: no edge for the text to cross */}
          <div className="absolute inset-0 bg-gradient-to-b from-transparent from-45% via-[#0b0e14]/75 via-75% to-[#0b0e14] md:hidden" />
        </div>
        <div className="absolute inset-0 hidden bg-gradient-to-b from-transparent via-[#0b0e14]/20 to-[#0b0e14] md:block" />
        <div className="relative px-5 pb-5 md:absolute md:inset-x-0 md:bottom-0 md:mx-auto md:max-w-3xl">
          <h1 className={`text-3xl font-bold tracking-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)] ${rise(0).className}`} style={rise(0).style}>
            Hasunosora Archive
          </h1>
          {/* the site's tagline (also every page's link-preview description, in index.html / live.html) */}
          <p className={`mt-1.5 max-w-xl text-[15px] font-medium leading-snug text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.8)] ${rise(1).className}`} style={rise(1).style}>
            If <i>Link! Like! Love Live!</i> was so good, why isn’t there a <i>Link! Like! Love Live! 2</i>?
          </p>
          <p className={`mt-1 max-w-xl text-sm leading-snug text-slate-300 drop-shadow-[0_1px_4px_rgba(0,0,0,0.8)] ${rise(2).className}`} style={rise(2).style}>
            The story in 3D with English beside the Japanese, and the lives as they were streamed.
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-8 px-5 pt-2">
        {/* not for a part the index no longer has */}
        {resume && (!story || resumedPart) && (
          // ?resume=1: the reader's own resume, which finds the line by its text if a rebuild renumbered it
          <a
            href={`${BASE}?resume=1`}
            className={`flex items-center gap-3 rounded-xl bg-slate-900/80 p-2.5 ring-1 ring-slate-800 transition hover:bg-slate-800/80 ${rise(3).className}`}
            style={rise(3).style}
          >
            {resumedPart ? <PartThumb part={resumedPart.p} className="h-12 w-[167px] shrink-0 rounded-md" /> : <span className="h-12 w-[167px] shrink-0 rounded-md bg-slate-800" />}
            <span className="min-w-0">
              <span className="block text-xs text-slate-400">Continue reading</span>
              <span className="block truncate font-medium">{resumedPart ? seriesTitle(resumedPart.s) : " "}</span>
              <span className="block text-xs text-slate-400">
                {resumedPart ? `${resumedPart.p.label} · ` : ""}line {resume.lineNumber} of {resume.totalTurns}
              </span>
            </span>
          </a>
        )}

        <section className="grid gap-3 sm:grid-cols-2">
          <a href={`${BASE}?menu=1`} className={`group overflow-hidden rounded-xl bg-slate-900/80 ring-1 ring-slate-800 transition hover:ring-slate-600 ${rise(4).className}`} style={rise(4).style}>
            {firstPart && <PartThumb part={firstPart} className="aspect-[828/238] w-full" />}
            <span className="block p-3.5">
              <span className="flex items-baseline gap-2">
                <span className="text-lg font-semibold">Story</span>
                <span className="font-jp text-sm text-slate-400">活動記録</span>
              </span>
              <span className="mt-0.5 block text-sm text-slate-400">
                {story ? `${parts.length} parts, ${terms[0]}–${terms[terms.length - 1]}, voiced and in 3D` : " "}
              </span>
            </span>
          </a>
          <a href={`${BASE}live.html`} className={`group overflow-hidden rounded-xl bg-slate-900/80 ring-1 ring-slate-800 transition hover:ring-slate-600 ${rise(5).className}`} style={rise(5).style}>
            {cardLive?.thumbnail && (
              <img src={assetUrl(`/assets/${cardLive.thumbnail}`)} alt="" className="aspect-[828/238] w-full object-cover object-[50%_45%]" />
            )}
            <span className="block p-3.5">
              <span className="flex items-baseline gap-2">
                <span className="text-lg font-semibold">Lives</span>
                <span className="font-jp text-sm text-slate-400">Fes×LIVE · With×MEETS</span>
              </span>
              <span className="mt-0.5 block text-sm text-slate-400">
                {lives ? `${concerts.length} concerts and ${streams.length} streams in 3D, from their motion recordings` : " "}
              </span>
            </span>
          </a>
        </section>

        {/* mounted from the start, so its rise keeps the page's timing when live_index.json arrives late; hidden while empty */}
        <section className={`empty:hidden ${rise(6).className}`} style={rise(6).style}>
          {concerts.length > 0 && (
            <>
            <h2 className="mb-2 text-sm font-semibold text-slate-300">Fes×LIVE in 3D</h2>
            <div className="-mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-2">
              {concerts.map((l) => (
                <a key={l.archiveId ?? l.name} href={`${BASE}live.html?live=${encodeURIComponent(l.viewer!.id)}`} className="w-48 shrink-0 snap-start">
                  {l.thumbnail && <img src={assetUrl(`/assets/${l.thumbnail}`)} alt="" loading="lazy" className="aspect-video w-full rounded-lg object-cover" />}
                  <span className="mt-1 line-clamp-2 block font-jp text-xs leading-snug text-slate-300">{l.name}</span>
                </a>
              ))}
            </div>
            </>
          )}
        </section>

        <footer className={`flex items-start gap-4 border-t border-slate-800 pt-4 text-xs leading-relaxed text-slate-500 ${rise(7).className}`} style={rise(7).style}>
          <p className="flex-1">
            A fan project, not affiliated with the game&apos;s makers. Everything shown comes from the game&apos;s own data, with
            English by Hasu-KO, Idol Story and Riimuda.{" "}
            <a href={`${BASE}?credits=1`} className={FOOTER_LINK}>
              Credits and the projects behind this site
            </a>
            {/* non-breaking before the dot, so a wrapped line never starts with it */}
            {"\u00a0· "}
            <a href="https://github.com/coolguy5530/hasu-web-reader" target="_blank" rel="noreferrer" className={FOOTER_LINK}>
              Source code on GitHub
            </a>
          </p>
          {/* an easter egg: Project SEKAI's 「セカイにようこそ～」 stamp (stamp0488, Wonderlands×Showtime's Miku) opens the
              story's first part with its cast swapped for Project SEKAI's for the visit (src/engine/castSwap, docs/pjsk-cast-swap.md) */}
          <a
            href={`${BASE}?story=103-ep1-part1&cast=${PJSK_CAST}`}
            aria-label="Welcome to the SEKAI: the story with a Project SEKAI cast"
            className="w-16 shrink-0 rotate-6 opacity-70 transition duration-200 hover:rotate-0 hover:scale-110 hover:opacity-100 focus-visible:opacity-100"
          >
            <img src={assetUrl(`${HOME_UI}/sekai_stamp0488.webp`)} alt="" draggable={false} className="w-full drop-shadow-[0_2px_6px_rgba(0,0,0,0.5)]" />
          </a>
        </footer>
      </main>
    </div>
  );
}

const seriesTitle = (s: StoryIndexSeries) => [s.yearText, s.titleEn ?? s.title].filter(Boolean).join(" ");

function PartThumb({ part, className }: { part: StoryIndexPart; className: string }) {
  if (!part.thumbnail) return <span className={`block bg-slate-800 ${className}`} />;
  return <img src={assetUrl(part.thumbnail)} alt="" className={`object-cover ${className}`} />;
}
