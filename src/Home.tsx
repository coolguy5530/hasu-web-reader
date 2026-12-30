import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type LazyExoticComponent } from "react";
import { flushSync } from "react-dom";
import { ChevronRight, ExternalLink, ListMusic, Moon, Sun, WifiOff } from "lucide-react";
import { assetUrl } from "./remoteAssets";
import { isMidPart, lastRead, useReaderLibrary, type PartProgress } from "./readerLibrary";
import type { StoryIndex, StoryIndexPart, StoryIndexSeries } from "./types/storyIndex";
import type { LiveIndexEntry } from "./live/LiveBrowser";
import { ClipStage, FeaturedStream, clipPoster, type HomeClip, type SetlistSong, type StageLive } from "./home/clips";
import { SetlistSheet } from "./home/setlistSheet";
import type { GachaCalendar } from "./calendar/model";
import { ThisWeek, anniversaryLabel, featuredStream, fromTheStart, jstToday, type HomeCalendar, type Today } from "./home/calendar";
import { fmtClock, jstDate, liveLink } from "./live/format";
import { PartThumb } from "./home/story";
import { StorySelector } from "./components/StorySelector";
import { cachedStoryIndex, loadStoryIndex } from "./storyTimeline";
import { BAR_PX, HEADER_PX, PAGE_X, PhoneTabBar, WideHeader, hasTabButton, panelId, tabId, tabName, useGameMenu, useHomeTab, useWide, type HomeTab } from "./home/HomeNav";
import { loaded, useData } from "./home/useData";
import { useHomeTheme } from "./home/theme";
import { InstallButton } from "./app/install";
import { useLiveName } from "./i18n/liveNames";
import { termLabel } from "./i18n/terms";
import { AppTitle, titlePending } from "./app/AppTitle";
import { appMode } from "./app/pwa";
import { useDownloadsAvailable } from "./downloads/DownloadButton";
import { DownloadsInApp, DownloadsScreen } from "./downloads/DownloadsScreen";
import { MembersRow } from "./home/members";
import { ViewerDemoStage, type ViewerDemo } from "./home/viewerDemo";

/**
 * The site's front page: what it is, then its sections as tabs (src/home/HomeNav.tsx: in the header on a wide screen,
 * in a bar at the foot on a phone, with the game's MENU and its home menu, which alone holds the home menu's viewer
 * buttons: the user, 2026-12-22). Lives: the lives moving (hand-picked moments of the choreo viewer, rendered ahead of time:
 * src/home/clips.tsx), the With×MEETS whose anniversary is nearest, this week in earlier years with the members'
 * birthdays (src/home/calendar.tsx), and the concerts. Story: the part left mid-way and the reader's own chapter menu, with
 * the Fes×LIVEs where they happened (src/components/StorySelector.tsx). 3D Viewer: a demo of the character viewer that
 * opens the scene it shows (src/home/viewerDemo.tsx), and the members (src/home/members.tsx). The gacha and the card view
 * are pages of their own, linked beside the tabs. Project SEKAI's MVs (src/home/sekai.tsx) are a view with no tab, which
 * the footer's stamp opens (an easter egg).
 * Numbers come from public/data (story_index.json, story_lives.json, live_index.json, home_clips.json, home_lives.json,
 * home_calendar.json, home_viewer_demo.json), so they follow the exports.
 * docs/ui.md has the reasons for the layout. The sun / moon (in the header on a wide screen, by the title on a phone) turns
 * the page light, in the game's own light colours (src/home/theme.ts; docs/ui.md "Light mode").
 */
const BASE = import.meta.env.BASE_URL;

/**
 * The beta's own section (docs/beta.md): This week's mini calendar. Its module is on the beta lane only, so it's looked
 * up, not imported: a build without it (main) finds none, and outside the beta the lookup is dropped with the rest of the
 * beta's code.
 */
const BETA_PARTS: Record<string, () => Promise<Record<string, unknown>>> = __BETA__
  ? import.meta.glob<Record<string, unknown>>(["./calendar/WeekStrip.tsx"])
  : {};
function betaPart<P extends object>(file: string, name: string): LazyExoticComponent<ComponentType<P>> | null {
  const load = BETA_PARTS[file];
  return load ? lazy(() => load().then((m) => ({ default: m[name] as ComponentType<P> }))) : null;
}
const WeekStrip = betaPart<{ data: { cal: GachaCalendar; lives: LiveIndexEntry[]; home: HomeCalendar | null }; today: Today }>("./calendar/WeekStrip.tsx", "WeekStrip");
/** Project SEKAI's MVs, the stamp's view (its own chunk, with the MV player's folder versions) */
const SekaiMvs = lazy(() => import("./home/sekai").then((m) => ({ default: m.SekaiMvs })));
/** The front page's pictures from the game (and the easter egg's stamp). */
const HOME_UI = "/assets/live/ui/home";
/** When the entrance last played (localStorage, ms): at most once a day. */
const INTRO_KEY = "home:intro-at";
const INTRO_COOLDOWN_MS = 24 * 3600 * 1000;
/** the 3D Viewer tab's pill buttons */
const PILL_LINK =
  "inline-flex min-h-11 items-center gap-1.5 rounded-full bg-action-gradient px-6 py-2 text-sm font-medium text-white transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action active:brightness-[0.78]";
/** Text links in running text (the footer, a section's "all" link). */
const TEXT_LINK = "font-medium text-fg underline decoration-line underline-offset-4 hover:decoration-fg";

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
/**
 * The entrance: the game's home wallpaper full screen, drifting in (1.4 s from when it arrives) with the title rising
 * over it at 0.5 s, then at 1.6 s it closes in on the montage's frame (1 s) and fades as it lands; the page's items rise
 * in as the wallpaper uncovers them (each intro-rise is 0.55 s, the 6th starting 0.55 s after the first).
 */
const TITLE_AT_MS = 500;
const SETTLE_AT_MS = 1600;
const SETTLE_MS = 1000;
const FADE_MS = 200;
const RISE_FROM_MS = 1900;
const RISE_STEP_MS = 110;
const RISES = 6;
const INTRO_MS = RISE_FROM_MS + (RISES - 1) * RISE_STEP_MS + 550;

export default function Home() {
  const [resume] = useState<PartProgress | null>(() => lastRead());
  const library = useReaderLibrary();
  const [tab, setTab] = useHomeTab();
  // the installed app: the Downloads tab, and offline, a pointer to it from the other tabs
  const downloadsHere = useDownloadsAvailable();
  const online = useOnline();
  // offline, every tab but Downloads is a blank page that points to it (as a phone's video app has it); their files
  // wait for the connection
  const view: HomeTab | "offline" = !online && tab !== "downloads" ? "offline" : tab;
  const [light, toggleLight] = useHomeTheme();
  // each file once its tab is first opened (useData)
  // story_index.json through the chapter menu's own loader (src/storyTimeline.ts), so the tab and the menu fetch it once
  const [storyData, setStoryData] = useState<StoryIndex | null | "failed">(cachedStoryIndex);
  useEffect(() => {
    if (view !== "story" || storyData) return;
    loadStoryIndex().then(setStoryData, (e) => {
      console.warn("story_index.json:", e);
      setStoryData("failed");
    });
  }, [view, storyData]);
  const liveData = useData<{ lives: LiveIndexEntry[] }>("live_index.json", view === "lives");
  const clipData = useData<{ clips: HomeClip[] }>("home_clips.json", view === "lives");
  // every concert's setlist, length and story place, for the stage and the phone's sheet (scripts/build_home_lives.py)
  const homeLives = loaded(
    useData<{ lives: Record<string, { duration: number; setlist: SetlistSong[]; after?: StageLive["after"] }> }>("home_lives.json", view === "lives"),
  );
  const cal = loaded(useData<HomeCalendar>("home_calendar.json", view === "lives"));
  // the banners for This week's mini calendar (the beta only while the calendar is)
  const gachaData = useData<GachaCalendar>("gacha_calendar.json", !!WeekStrip && view === "lives");
  const demoData = useData<ViewerDemo>("home_viewer_demo.json", view === "characters");
  const demo = loaded(demoData);
  const story = loaded(storyData);
  const lives = loaded(liveData)?.lives ?? null;
  const clips = useMemo(() => loaded(clipData)?.clips ?? [], [clipData]);
  // tabs in the header (wide) or in the bar at the foot (phone)
  const wide = useWide();
  // the Lives tab's montage beside the concerts, held in view with its setlist and moments under it (from 1280 px: two
  // columns, three from 1536)
  const split = useWide("(min-width: 1280px)");
  // where the montage's column sticks then: under the header, or, when it's taller than the window (the
  // setlist and the moments under it, a short window), higher, so more of its foot shows, but never so high that the
  // header covers the montage (a 1536 x 864 laptop's window is about 730 px: there the moments' row stays below the fold)
  const [stageTop, setStageTop] = useState(HEADER_PX + 32);
  // the panel, whose top a new tab opens at
  const panelRef = useRef<HTMLDivElement>(null);
  /**
   * Another tab: its panel from its top. Once the page has scrolled past the panel's top, it goes back up to it (under the
   * wide header), or the new panel would open part-way down (or at the clamped end of a short one). The menu closes.
   * Rendered first, so the top is measured in the new layout (the tagline is on Lives only).
   */
  // the site's tagline: on the home tab only (the other tabs need the room, the user 2026-12-28)
  const tagline = view === "lives";
  const openTab = (t: typeof tab) => {
    flushSync(() => {
      menu.close(false);
      setTab(t);
    });
    const p = panelRef.current;
    const top = p ? p.getBoundingClientRect().top + window.scrollY - (wide ? HEADER_PX : 0) : 0;
    if (window.scrollY > top) window.scrollTo({ top });
  };
  const menu = useGameMenu(wide, openTab);
  // keyboard focus and in-page scrolls stop clear of the wide header and the phone's bar, not under them (WCAG 2.4.11)
  useEffect(() => {
    const root = document.documentElement;
    root.style.scrollPaddingTop = wide ? `${HEADER_PX}px` : "";
    root.style.scrollPaddingBottom = wide ? "" : `calc(${BAR_PX}px + env(safe-area-inset-bottom))`;
    return () => {
      root.style.scrollPaddingTop = "";
      root.style.scrollPaddingBottom = "";
    };
  }, [wide]);
  // today in Japan, for the calendar (once: a page left open over midnight keeps its day)
  const [today] = useState(jstToday);
  // `intro`: the entrance's timing for the page (the items' rise); `curtain`: its wallpaper over the page, gone first.
  // Only onto the Lives tab: the wallpaper settles into its montage
  const [intro, setIntro] = useState(() => view === "lives" && shouldPlayIntro());
  const [curtain, setCurtain] = useState(intro);
  // app mode's title screen (the installed beta: src/app/pwa.ts appMode), once a session
  const [title, setTitle] = useState(() => appMode() && titlePending());
  const liveName = useLiveName();
  // the live the Fes×LIVE list points at (fine pointers: hover or focus), which the stage then shows
  const [preview, setPreview] = useState<string | null>(null);
  // the concert on stage (the montage's, or the one pointed at), which the list marks
  const [onStage, setOnStage] = useState<string | null>(null);
  // the concert whose setlist sheet is open (phones)
  const [sheet, setSheet] = useState<string | null>(null);
  // its button, which focus goes back to (Safari doesn't focus a button on a tap, so the sheet can't read it)
  const sheetOpener = useRef<HTMLElement | null>(null);
  const closeSheet = useCallback(() => setSheet(null), []);
  // the pointer leaving the concerts ends the preview after a moment, time to cross to the stage (its setlist, beside
  // the list) and keep it; leaving the stage ends it
  const leaveTimer = useRef(0);
  const endPreviewSoon = () => {
    window.clearTimeout(leaveTimer.current);
    leaveTimer.current = window.setTimeout(() => setPreview(null), split ? 400 : 0);
  };
  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);
  // the entrance's wallpaper, and the montage's frame it settles into
  const curtainRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stageRef.current;
    if (!split || !el) return;
    const fit = () => setStageTop(Math.max(HEADER_PX + 8, Math.min(HEADER_PX + 32, window.innerHeight - el.offsetHeight - 24)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [split, view]);
  // the Lives panel gone offline: a setlist sheet or preview open then doesn't come back by itself with the connection
  useEffect(() => {
    if (view !== "offline") return;
    setSheet(null);
    setPreview(null);
  }, [view]);
  useEffect(() => {
    if (!intro) return;
    try {
      localStorage.setItem(INTRO_KEY, String(Date.now()));
    } catch {
      // storage blocked
    }
    // a tap, a key or a scroll skips to the finished page (dropping the animations, also those of a section that
    // hasn't arrived yet). A tap on `click`, not pointerdown: the curtain must still be there to take the click, or it
    // would land on the montage's link underneath
    const skip = () => {
      setIntro(false);
      setCurtain(false);
      stop();
    };
    const events = ["click", "keydown", "wheel", "touchmove"] as const;
    const stop = () => events.forEach((e) => window.removeEventListener(e, skip));
    events.forEach((e) => window.addEventListener(e, skip, { passive: true }));
    // the wallpaper closes in on the montage's frame (where it is now: the page may have scrolled or loaded above it),
    // clipped rather than resized (no layout per frame: the low-end phones), its title fading, then fades as it lands
    const settle = window.setTimeout(() => {
      const el = curtainRef.current;
      const frame = stageRef.current?.querySelector("[data-frame]");
      if (!el || !frame) return;
      const box = el.getBoundingClientRect();
      const to = frame.getBoundingClientRect();
      const round = getComputedStyle(frame).borderRadius;
      const timing = { duration: SETTLE_MS, easing: "cubic-bezier(0.65, 0, 0.35, 1)", fill: "forwards" } as const;
      el.animate(
        [
          { clipPath: "inset(0px 0px 0px 0px round 0px)" },
          { clipPath: `inset(${to.top - box.top}px ${box.right - to.right}px ${box.bottom - to.bottom}px ${to.left - box.left}px round ${round})` },
        ],
        timing,
      );
      el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, delay: SETTLE_MS, fill: "forwards" });
      el.querySelector("p")?.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, duration: SETTLE_MS / 2 });
    }, SETTLE_AT_MS);
    const lifted = window.setTimeout(() => setCurtain(false), SETTLE_AT_MS + SETTLE_MS + FADE_MS);
    // the items have risen: nothing is left to skip
    const done = window.setTimeout(() => {
      stop();
      setIntro(false);
    }, INTRO_MS);
    return () => {
      window.clearTimeout(settle);
      window.clearTimeout(lifted);
      window.clearTimeout(done);
      stop();
    };
  }, [intro]);
  /** The i-th item's rise in the entrance (motion-safe: nothing moves with reduced motion). */
  const rise = (i: number) =>
    intro ? { className: "motion-safe:animate-intro-rise", style: { animationDelay: `${RISE_FROM_MS + i * RISE_STEP_MS}ms` } } : { className: "", style: undefined };

  const all = story?.series.flatMap((s) => s.parts.map((p) => ({ s, p }))) ?? [];
  const parts = all.filter(({ p }) => p.available);
  const terms = story ? [...new Set(story.series.map((s) => s.yearText).filter(Boolean))] : [];
  const inViewer = useMemo(() => lives?.filter((l) => l.viewer) ?? [], [lives]);
  // an index from before With×MEETS were listed has no liveType: Fes×LIVE only (as in LiveBrowser)
  const concerts = useMemo(
    () => inViewer.filter((l) => (l.liveType ?? 1) === 1).sort((a, b) => (b.liveStart ?? "").localeCompare(a.liveStart ?? "")),
    [inViewer],
  );
  const streams = inViewer.filter((l) => l.liveType === 2);
  // the part the reader would resume (readerLibrary.lastRead), with its index entry once story_index has arrived
  const resumedPart = resume ? all.find(({ p }) => p.scriptId === resume.scriptId) : undefined;
  // a part in the Story tab's chapter menu opens the reader as the reader's own menu would: a part left mid-way where it
  // was left, found by its text as Continue reading finds it (`&resume=1`: the reader's resolveLine, so a rebuild that
  // renumbered the lines still lands on the right one), else from the start
  const partHref = (p: StoryIndexPart) => `${BASE}?story=${p.slug}${isMidPart(library.progress[p.scriptId]) ? "&resume=1" : ""}`;
  // the Fes×LIVE moments make the montage (the With×MEETS ones carry a line); the With×MEETS whose anniversary is
  // nearest is featured, with its line when it's one of those
  const stageClips = useMemo(() => clips.filter((c) => !c.quote?.length), [clips]);
  const featured = useMemo(() => featuredStream(lives?.filter((l) => l.liveType === 2) ?? [], today), [lives, today]);
  const featuredClip = featured ? clips.find((c) => c.live === featured.viewer!.id && c.quote?.length) : undefined;
  const posterOf = (id: string) => stageClips.find((c) => c.live === id);
  const stageLives = useMemo(() => {
    const out: Record<string, StageLive> = {};
    for (const l of concerts) {
      const h = homeLives?.lives[l.viewer!.id];
      out[l.viewer!.id] = {
        id: l.viewer!.id,
        name: l.name,
        liveStart: l.liveStart ?? null,
        thumbnail: l.thumbnail ?? undefined,
        members: l.characters ?? [],
        venue: l.venue ?? undefined,
        duration: h?.duration ?? 0,
        setlist: h?.setlist ?? [],
        after: h?.after,
      };
    }
    return out;
  }, [concerts, homeLives]);
  const gachaCal = loaded(gachaData);
  const stripData = useMemo(() => (gachaCal && lives ? { cal: gachaCal, lives, home: cal } : null), [gachaCal, lives, cal]);
  // about the open tab's own lists only
  const missing = (view === "story" && storyData === "failed") || (view === "lives" && liveData === "failed");

  // light or dark (src/home/theme.ts): the sun to go light, the moon to go back. In the wide header before MENU; on a phone
  // at the right of the title (the bar at the foot has no slot for it)
  const themeButton = (
    <button
      type="button"
      onClick={toggleLight}
      aria-pressed={light}
      aria-label="Light mode"
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-action ${wide ? "self-center" : "-mr-2.5 -mt-1.5"}`}
    >
      {light ? <Moon size={20} aria-hidden /> : <Sun size={20} aria-hidden />}
    </button>
  );

  // the Lives tab's sidebar: the featured With×MEETS, this week. On a phone after the montage; wide, beside the
  // concerts; from 1280 px, where the montage sits beside the concerts, a band of two columns under both, and from 1536 px
  // the third column: after the concerts in the page too, so focus and reading order follow the columns
  const sidebar = (
    <aside className="space-y-10 md:col-start-2 md:row-span-2 md:row-start-1 xl:col-span-2 xl:col-start-1 xl:row-span-1 xl:row-start-2 xl:grid xl:grid-cols-2 xl:items-start xl:gap-x-10 xl:space-y-0 2xl:col-span-1 2xl:col-start-3 2xl:row-start-1 2xl:block 2xl:space-y-10">
      {featured && (
        <section className={rise(2).className} style={rise(2).style}>
          <h2 className="mb-3 text-lg font-medium">With×MEETS</h2>
          <FeaturedStream live={featured} clip={featuredClip} label={anniversaryLabel(featured.liveStart!, today)} startLink={fromTheStart(featured.viewer!.id, cal)} />
        </section>
      )}

      {/* on the beta, once the mini calendar's banners are in (or failed), so the strip doesn't arrive over a list
          already drawn and push it down */}
      {(!WeekStrip || gachaData !== null) && (
      <ThisWeek
        lives={inViewer}
        cal={cal}
        clips={clips}
        skip={featured?.viewer?.id ?? null}
        today={today}
        calendarHref={__BETA__ ? `${BASE}calendar.html` : undefined}
        strip={
          WeekStrip && stripData ? (
            <Suspense fallback={null}>
              <WeekStrip data={stripData} today={today} />
            </Suspense>
          ) : undefined
        }
        className={rise(3).className}
        style={rise(3).style}
      />
      )}
    </aside>
  );

  return (
    // on a phone, room at the foot for the bar (BAR_PX and its 1 px top border), so nothing ends under it
    <div
      className="min-h-screen bg-ink pb-10 text-fg supports-[height:100dvh]:min-h-dvh"
      style={wide ? undefined : { paddingBottom: `calc(${BAR_PX + 1}px + env(safe-area-inset-bottom) + 2.5rem)` }}
    >
      {title && <AppTitle onStart={() => setTitle(false)} />}
      {curtain && (
        // the entrance (a tap skips it): the game's home wallpaper, full screen, settling into the montage's frame
        // (dark until the wallpaper arrives, which then fades in: the page mustn't show through)
        // data-theme="dark": the entrance stays dark in light mode too (the photo, the white title on its scrim)
        <div ref={curtainRef} data-theme="dark" className="fixed inset-0 z-50 overflow-hidden bg-ink motion-reduce:hidden" aria-hidden>
          <img
            src={assetUrl(`${HOME_UI}/image_home_wallpaper_default.webp`)}
            alt=""
            // it fades in and drifts in as it arrives (on a cold load that's well after the curtain went up)
            onLoad={(e) => {
              e.currentTarget.classList.replace("opacity-0", "opacity-100");
              if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
                e.currentTarget.animate([{ transform: "scale(1.15)" }, { transform: "scale(1)" }], { duration: 1400, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
            }}
            className="absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity duration-300"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-ink/80 to-transparent to-50%" />
          <p className="absolute inset-x-0 bottom-10 px-6 text-center text-3xl font-medium text-white motion-safe:animate-intro-rise" style={{ animationDelay: `${TITLE_AT_MS}ms` }}>
            Hasunosora Archive
          </p>
        </div>
      )}

      {wide && (
        <WideHeader
          tab={tab}
          onChange={openTab}
          homeHeading
          // the sun / moon and MENU as one group at the header's right (two children of its gap-8 row pushed the tabs
          // under the toggle at 768 px)
          menu={
            <div className="flex shrink-0 items-stretch gap-1">
              <InstallButton className="self-center" />
              {themeButton}
              {menu.button}
            </div>
          }
          className={rise(0).className}
          style={rise(0).style}
        />
      )}
      {/* the title on a phone (in the header on a wide screen) and the site's tagline (also every page's link-preview
          description, in index.html / live.html) */}
      {(!wide || tagline) && (
        <div className={`px-5 pt-6 ${PAGE_X} ${rise(wide ? 1 : 0).className}`} style={rise(wide ? 1 : 0).style}>
          {!wide && (
            <div className="flex items-start justify-between gap-3">
              <h1 className="text-2xl font-medium tracking-tight">Hasunosora Archive</h1>
              <div className="flex shrink-0">
                <InstallButton className="-mt-1.5" />
                {themeButton}
              </div>
            </div>
          )}
          {tagline && (
            <>
              <p className={`max-w-2xl text-[15px] leading-snug ${wide ? "" : "mt-1"}`}>
                If <i>Link! Like! Love Live!</i> was so good, why isn’t there a <i>Link! Like! Love Live! 2</i>?
              </p>
              <p className="mt-1 max-w-2xl text-sm leading-snug text-muted">The story in 3D with English beside the Japanese, and the lives as they were streamed.</p>
            </>
          )}
        </div>
      )}
      {!wide && <PhoneTabBar tab={tab} onChange={openTab} menu={menu.button} className={rise(1).className} style={rise(1).style} />}
      {menu.menu}

      <div className={PAGE_X}>
        {/* the screen's whole width (the user, 2026-12-22: a 1024 px column left a third of a desktop empty), the header
            too; the tabs take more columns as it widens (docs/ui.md "The whole width") */}
        {missing && (
          <p role="status" className="mx-5 mt-6 border-l-2 border-action pl-3 text-sm text-muted md:mx-0">
            Part of the list didn’t load. Check your connection and{" "}
            <button type="button" onClick={() => location.reload()} className={TEXT_LINK}>
              reload the page
            </button>
            .
          </p>
        )}

        {/* only the open tab's panel is mounted: the montage's videos and the members' cards load when their tab opens */}
        <div
          ref={panelRef}
          role="tabpanel"
          id={panelId(tab)}
          // SEKAI has no tab anywhere (the stamp opens it); on the beta, the 3D Viewer none in the phone's bar (Stage has its
          // slot; the menu's Collection tile opens it)
          {...(hasTabButton(tab, wide, downloadsHere) ? { "aria-labelledby": tabId(tab) } : { "aria-label": tabName(tab) })}
          className="pt-6 md:pt-8"
        >
          {view === "offline" && (
            <div className="flex min-h-[50vh] flex-col items-center justify-center px-5 text-center">
              <WifiOff size={40} aria-hidden className="text-muted" />
              <h2 className="mt-4 text-lg font-medium">You&apos;re offline</h2>
              {downloadsHere ? (
                <>
                  <p className="mt-1 text-sm text-muted">Watch what you&apos;ve downloaded.</p>
                  <button type="button" onClick={() => openTab("downloads")} className={`mt-6 ${PILL_LINK}`}>
                    Go to Downloads
                  </button>
                </>
              ) : (
                <p className="mt-1 text-sm text-muted">Connect to the internet to watch.</p>
              )}
            </div>
          )}
          {view === "lives" && (
            // a phone: one column. Wide: the montage over the concerts, the rest beside them. From 1280 px the montage beside
            // the concerts, held in view while the concerts it shows scroll by, the rest in a band under them; from 1536 px
            // that band is a third column (the clips are 960 px wide: over the whole width they'd blur)
            <div className="grid grid-cols-[minmax(0,1fr)] gap-10 px-5 md:grid-cols-[minmax(0,1fr)_minmax(0,320px)] md:gap-x-12 md:px-0 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] xl:gap-x-10 2xl:grid-cols-[minmax(0,5fr)_minmax(340px,3fr)_minmax(320px,2.4fr)]">
              {/* not risen in the entrance: the wallpaper settles into it. The grid item stretches to its row (the concerts'
                  height) and the stage sticks inside it, so it stops where the list ends, not over the band under both
                  (a grid item's own sticky is held by the whole grid) */}
              <div className="-mx-5 md:col-start-1 md:row-start-1 md:mx-0">
              <div
                ref={stageRef}
                className="xl:sticky"
                style={{ top: stageTop }}
                onPointerEnter={() => window.clearTimeout(leaveTimer.current)}
                onPointerLeave={() => preview && setPreview(null)}
              >
                <ClipStage
                  clips={stageClips}
                  lives={stageLives}
                  preview={preview}
                  extras={split}
                  // the list marks the concert on stage only where it's beside the stage (and Home re-renders per clip
                  // only there)
                  onLive={split ? setOnStage : undefined}
                  onRelease={() => setPreview(null)}
                  fallback={
                    // no clips (home_clips.json missing, or still coming): the game's home wallpaper holds the place
                    <div data-frame className="relative aspect-video w-full overflow-hidden md:rounded-lg">
                      <img src={assetUrl(`${HOME_UI}/image_home_wallpaper_default.webp`)} alt="" className="absolute inset-0 h-full w-full object-cover object-[50%_42%]" />
                    </div>
                  }
                />
              </div>
              </div>

              {!split && sidebar}

              {/* mounted from the start, so its rise keeps the page's timing when live_index.json arrives late; the list
                  only once the concerts are in */}
              <section className={`md:col-start-1 md:row-start-2 xl:col-start-2 xl:row-start-1 ${rise(4).className}`} style={rise(4).style} onPointerLeave={endPreviewSoon}>
                {/* the way into the archive list, there even when live_index.json doesn't load (the game's
                    スクールアイドルコネクト button is in MENU only: the user, 2026-12-22) */}
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="flex items-baseline gap-2">
                    <span className="text-lg font-medium">Fes×LIVE</span>
                    <span className="text-sm text-muted">in 3D</span>
                  </h2>
                  {/* the archive list: every live and stream, in 3D or not */}
                  <a href={`${BASE}live.html`} className={`-my-2.5 shrink-0 py-2.5 text-sm ${TEXT_LINK}`}>
                    Full archive
                  </a>
                </div>
                {concerts.length > 0 && (
                  <>
                    <p className="mt-0.5 text-sm text-muted">{`${concerts.length} concerts and ${streams.length} streams in 3D, from their motion recordings`}</p>
                    <ol className="mt-3 border-t border-line">
                      {concerts.map((l) => {
                        const clip = posterOf(l.viewer!.id);
                        // the stage shows what the list points at: a live's clip, or its picture and setlist for one without.
                        // Fine pointers by hovering, the keyboard by focus (a tap's focus on a phone opens the live anyway)
                        const id = l.viewer!.id;
                        // marked where the list sits beside the stage (from 1280 px); not where the montage is above the list,
                        // scrolled away, and the mark would move down the list by itself
                        const on = split && id === onStage;
                        return (
                          <li key={l.archiveId ?? l.name} className="flex items-center border-b border-line">
                            <a
                              href={liveLink(l.viewer!.id)}
                              onPointerEnter={() => {
                                if (!matchMedia("(pointer: fine)").matches) return;
                                window.clearTimeout(leaveTimer.current);
                                setPreview(id);
                              }}
                              onFocus={(e) => e.currentTarget.matches(":focus-visible") && setPreview(id)}
                              onBlur={() => setPreview(null)}
                              aria-current={on ? "true" : undefined}
                              className="group flex min-w-0 flex-1 items-center gap-3 py-2.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
                            >
                              {clip || l.thumbnail ? (
                                <img
                                  src={clip ? clipPoster(clip) : assetUrl(`/assets/${l.thumbnail}`)}
                                  alt=""
                                  loading="lazy"
                                  className={`aspect-video w-24 shrink-0 rounded-md bg-surface light:bg-line object-cover outline-offset-2 md:w-28 ${on ? "outline outline-2 outline-action" : ""}`}
                                />
                              ) : (
                                // the archive has no thumbnail for it (the 2023 lives)
                                <span className={`aspect-video w-24 shrink-0 rounded-md bg-surface light:bg-line outline-offset-2 md:w-28 ${on ? "outline outline-2 outline-action" : ""}`} />
                              )}
                              <span className="min-w-0 flex-1">
                                <span className="block text-xs tabular-nums text-muted">
                                  {jstDate(l.liveStart)}
                                  {on && <span className="ml-2 font-medium text-action">On stage</span>}
                                </span>
                                <span className="line-clamp-2 font-jp text-sm leading-snug group-hover:underline group-hover:underline-offset-4">{liveName(l.name)}</span>
                              </span>
                              <span className="hidden shrink-0 text-right text-xs tabular-nums text-muted sm:block">
                                {l.viewer!.songs ? `${l.viewer!.songs} songs` : ""}
                                <span className="block">{l.playingTime ? fmtClock(l.playingTime, l.playingTime) : ""}</span>
                              </span>
                            </a>
                            {/* a phone's way to a concert's setlist (no hover, and the stage is far above): a sheet */}
                            {stageLives[id]?.setlist.length > 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  sheetOpener.current = e.currentTarget;
                                  setSheet(id);
                                }}
                                aria-label={`Setlist of ${liveName(l.name)}`}
                                className="-mr-2.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-action md:hidden"
                              >
                                <ListMusic size={20} aria-hidden />
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                  </>
                )}
              </section>
              {split && sidebar}
              {sheet && stageLives[sheet] && <SetlistSheet live={stageLives[sheet]} opener={sheetOpener} onClose={closeSheet} />}
            </div>
          )}

          {view === "story" && (
            // Continue reading, then the reader's own chapter menu (its 活動記録 screen) in the page, full width: one design
            // with the reader's, the Fes×LIVEs among the chapters where they happened (the user, 2026-12-20; docs/ui.md
            // "Front page")
            <div className="space-y-6">
              {/* on a wide screen the count and Continue reading share a row, so the card isn't stretched across the page */}
              <div className="space-y-4 px-5 md:px-0 lg:flex lg:items-center lg:justify-between lg:gap-8 lg:space-y-0">
                <p className="text-sm text-muted">
                  {story ? `${parts.length} parts, ${termLabel(terms[0])}–${termLabel(terms[terms.length - 1])}, voiced and in 3D, with the Fes×LIVEs where they happened` : "\u00a0"}
                </p>
                {/* not for a part the index no longer has */}
                {resume && (!story || resumedPart) && (
                  // ?resume=1: the reader's own resume, which finds the line by its text if a rebuild renumbered it
                  <a
                    href={`${BASE}?resume=1`}
                    className="group flex items-center gap-3 rounded-xl bg-surface p-2 pr-4 ring-1 ring-line transition hover:ring-action focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action md:gap-4 lg:w-[36rem] lg:shrink-0"
                  >
                    {resumedPart ? (
                      <PartThumb part={resumedPart.p} className="aspect-[828/238] w-28 shrink-0 rounded-lg xs:w-32 md:w-52" />
                    ) : (
                      <span className="aspect-[828/238] w-28 shrink-0 rounded-lg bg-line xs:w-32 md:w-52" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-medium text-action light:text-fg">Continue reading</span>
                      {/* two lines before it's cut: a phone fits little of "103期 Episode 8: \"The Heart of That Day…\"" on one */}
                      <span className="line-clamp-2 font-medium leading-snug group-hover:underline group-hover:underline-offset-4">{resumedPart ? seriesTitle(resumedPart.s) : "\u00a0"}</span>
                      <span className="block text-xs text-muted">
                        {resumedPart ? `${resumedPart.p.label} · ` : ""}line {resume.lineNumber} of {resume.totalTurns}
                      </span>
                    </span>
                    <ChevronRight size={20} aria-hidden className="hidden shrink-0 text-muted group-hover:text-fg sm:block" />
                  </a>
                )}
              </div>
              {/* its list is the tab's own story_index.json (one request); when that fails, the page's note says so */}
              {storyData !== "failed" && (
                <StorySelector
                  variant="inline"
                  index={story}
                  currentScriptId={resume?.scriptId ?? null}
                  library={library}
                  partHref={partHref}
                  headerExtras={
                    // the reader's menu has the same link
                    <a
                      href="https://introtohasu.carrd.co/#watchorder"
                      target="_blank"
                      rel="noreferrer"
                      className="-my-2.5 inline-flex items-center gap-1 rounded py-2.5 text-xs text-action hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
                    >
                      IntroToHasu Watch Order <ExternalLink size={12} aria-hidden />
                    </a>
                  }
                />
              )}
            </div>
          )}

          {view === "characters" && (
            // from 1536 px the members beside the demo, two boxes a row (a box of three is 336 px), so the demo keeps
            // near its own 960 px and every member shows without paging
            <div className="space-y-10 px-5 md:px-0 2xl:grid 2xl:grid-cols-[minmax(0,1fr)_43rem] 2xl:items-start 2xl:gap-x-10 2xl:space-y-0">
              {/* the viewer's own UI at work; a tap opens the scene on screen (the demo is the way in, so no button) */}
              {demo ? (
                <ViewerDemoStage demo={demo} />
              ) : demoData === null ? (
                // the demo's data still coming: its 16:9 stage held, so the page doesn't jump when it arrives
                <div className="grid gap-x-12 md:grid-cols-[minmax(0,1fr)_minmax(0,240px)] xl:grid-cols-[minmax(0,1fr)_minmax(0,320px)] 2xl:grid-cols-1" aria-hidden>
                  <div className="-mx-5 aspect-video bg-black md:mx-0 md:rounded-lg" />
                </div>
              ) : (
                // no demo (home_viewer_demo.json missing): the viewer as it starts
                <a
                  href={`${BASE}characters.html`}
                  className={`${PILL_LINK} justify-self-start`}
                >
                  Open the 3D viewer
                  <ChevronRight size={16} aria-hidden />
                </a>
              )}
              <div className="space-y-6">
                {__BETA__ && (
                  // the campus walk, the beta's only (docs/campus.md on its slice): the full campus on a computer, which
                  // sends phones and touch screens on to the three.js walk; with the members row, so the wide layout's
                  // two columns stay as they are
                  <a href={`${BASE}campus-full.html`} className={PILL_LINK}>
                    Walk the campus
                    <ChevronRight size={16} aria-hidden />
                  </a>
                )}
                <MembersRow wrapWide />
              </div>
            </div>
          )}

          {view === "downloads" && (
            <div className="max-w-2xl px-5 md:px-0">
              <h2 className="mb-4 text-lg font-medium">Downloads</h2>
              {downloadsHere ? (
                <DownloadsScreen onBrowse={openTab} />
              ) : (
                <DownloadsInApp />
              )}
            </div>
          )}

          {view === "sekai" && (
            <div className="px-5 md:px-0">
              <Suspense fallback={null}>
                <SekaiMvs linkClass={TEXT_LINK} />
              </Suspense>
            </div>
          )}
        </div>
        {view !== "offline" && (
          <footer className={`mx-5 mt-12 flex items-start gap-4 border-t border-line pt-4 text-xs leading-relaxed text-muted md:mx-0 ${rise(5).className}`} style={rise(5).style}>
            <p className="max-w-5xl flex-1">
              A fan project, not affiliated with the game&apos;s makers. Everything shown comes from the game&apos;s own data, with
              English by Hasu-KO, Idol Story and Riimuda (machine translation where they have none).{" "}
              <a href={`${BASE}?credits=1`} className={TEXT_LINK}>
                Credits and the projects behind this site
              </a>
              {/* non-breaking before the dot, so a wrapped line never starts with it */}
              {"\u00a0· "}
              <a href="https://github.com/coolguy5530/hasu-web-reader" target="_blank" rel="noreferrer" className={TEXT_LINK}>
                Source code on GitHub
              </a>
            </p>
            {/* an easter egg: Project SEKAI's 「セカイにようこそ～」 stamp (stamp0488, Wonderlands×Showtime's Miku) opens Project
                SEKAI's MVs (?tab=sekai, a view with no tab; the user, 2026-12-27), in place unless it's opened elsewhere */}
            <a
              href={`${BASE}?tab=sekai`}
              onClick={(e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                openTab("sekai");
              }}
              aria-label="Welcome to the SEKAI: Project SEKAI MVs"
              className="w-16 shrink-0 rotate-6 opacity-70 transition duration-200 hover:rotate-0 hover:scale-110 hover:opacity-100 focus-visible:opacity-100"
            >
              <img src={assetUrl(`${HOME_UI}/sekai_stamp0488.webp`)} alt="" draggable={false} className="w-full" />
            </a>
          </footer>
        )}
      </div>
    </div>
  );
}

const seriesTitle = (s: StoryIndexSeries) => [s.yearText, s.titleEn ?? s.title].filter(Boolean).join(" ");

/** Whether the browser says it's online, kept current. */
function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    addEventListener("online", on);
    addEventListener("offline", on);
    return () => {
      removeEventListener("online", on);
      removeEventListener("offline", on);
    };
  }, []);
  return online;
}
