import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Download, Menu, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { HomeLink } from "../components/HomeLink";
import { sharePath } from "../gacha/share";
import { launchersOnThisDay, loadLaunchers } from "../gacha/onThisDay";
import { SettingsSheet } from "../app/SettingsSheet";
import { useUiLang } from "../i18n/lang";
import { useDownloadsAvailable } from "../downloads/DownloadButton";

/**
 * Site-wide navigation (docs/ui.md "Navigation"): consistent, always-accessible tabs across the front page and every
 * subpage, with the game's MENU button opening the game's home menu.
 * - On the front page (src/Home.tsx), Lives, Story and 3D Viewer switch the page below in place (`?tab=`), while Gacha
 *   and Cards open their own pages. Project SEKAI's MVs (`?tab=sekai`) are a view of it too, with no tab: the footer's
 *   stamp opens them (an easter egg, the user, 2026-12-27).
 * - On every other page, `useSiteNav` mounts the wide top header on `md` and up (every tab linking straight to its
 *   section with `aria-current="page"`); on a phone (below `md`), the bottom tab bar stays on the front page only so
 *   subpages keep their full vertical height, and a hamburger button in each subpage's existing header opens a slide-out
 *   navigation drawer with every section.
 * - On a phone (below `md`, front page), a bar flush with the screen's foot: Lives · Story · 3D Viewer · MENU · Gacha ·
 *   Cards · Downloads, MENU in the middle with three either side (the user, 2026-12-27), each the game's line icon over a
 *   Poppins label (in the game's #65defc -> #938aff gradient when chosen, the icon as a mask
 *   in `muted` when not; the icons are scripts/export_home_tabs_ui.py's), MENU in the middle as in the game's footer.
 * - On a wide screen (`md` and up), a sticky top header: the site title, the sections as text tabs (with icons from `lg`),
 *   then the Gacha and Cards links, and MENU at its right.
 * The menu is the game's HomeMenu window (HeadFootCanvas/Footer/HomeMenu in the client's data.unity3d): スクールアイドル
 * コネクト (the lives), 活動記録 (the story), the gacha button with this day's picture, and the game's eight icon tiles (Collection:
 * the 3D Viewer), with the game's open and close tweens and MENU's own clips.
 * In the front page's light mode (src/home/theme.ts; docs/ui.md "Light mode") the bar and the header are the game's white
 * (`surface`) on its #e7e9ea (`line`), the unchosen icons the _gray twins' #9cacb4, the labels `muted` and `fg` when chosen
 * (the gradient and #9cacb4 are 2.3:1 and under on white), and the menu is the game's own window and backdrop.
 */

const BASE = import.meta.env.BASE_URL;
const UI = "/assets/live/ui/home";
const ALL_TABS = [
  { id: "lives", label: "Lives", href: `${BASE}` },
  { id: "story", label: "Story", href: `${BASE}?tab=story` },
  // the character viewer (characters.html); the id stays "characters" so ?tab=characters links (and the icon) keep working
  { id: "characters", label: "3D Viewer", href: `${BASE}?tab=characters` },
  // Project SEKAI's MVs (the MV player, live.html?mv=): a view with no tab, which the footer's stamp opens
  { id: "sekai", label: "SEKAI", name: "Project SEKAI MVs", href: `${BASE}?tab=sekai` },
  // what's downloaded for offline (src/downloads/DownloadsScreen.tsx): the phone bar's last tab everywhere (in a browser
  // it says how to install the app, where downloads run); the wide header's only where downloads run
  { id: "downloads", label: "Downloads", href: `${BASE}?tab=downloads` },
] as const;
type TabDef = (typeof ALL_TABS)[number];
export type HomeTab = TabDef["id"];
/** The tabs on screen: SEKAI has none, the footer's stamp opens it (the user, 2026-12-27); Downloads joins where
 * downloads run (withDownloads) */
const HOME_TABS: readonly TabDef[] = ALL_TABS.filter((t) => t.id !== "sekai" && t.id !== "downloads");
const DOWNLOADS_TAB = ALL_TABS.find((t) => t.id === "downloads")!;
/**
 * The phone's bar: six slots around MENU, the tabs left of it, the Gacha and Cards links right of it, then Downloads at
 * the right end (as a phone's video app has it), in every browser so MENU stays in the middle. On the beta, School Idol
 * Stage (a link, BAR_LEFT_LINKS) takes the 3D Viewer's slot (the user, 2026-12-27); the 3D Viewer is MENU's Collection tile there
 */
const BAR_HOME_TABS: readonly TabDef[] = __BETA__ ? HOME_TABS.filter((t) => t.id !== "characters") : HOME_TABS;
const BAR_TABS: readonly TabDef[] = [...BAR_HOME_TABS, DOWNLOADS_TAB];
/** The wide header's tabs, with Downloads last where downloads run (the installed app) */
const withDownloads = (tabs: readonly TabDef[], dl: boolean): readonly TabDef[] => (dl ? [...tabs, DOWNLOADS_TAB] : tabs);
/**
 * After the tabs, the pages of their own: the gacha opens at its This day section (src/gacha/GachaPage.tsx; an old
 * `?tab=gacha` link goes there too, src/main.tsx)
 */
const LINKS = [
  { id: "gacha", label: "Gacha", href: `${BASE}gacha.html?today=1` },
  { id: "cards", label: "Cards", href: `${BASE}cards.html` },
] as const;
/** School Idol Stage, the card game (stage.html, #490): on the beta only. In the wide header, a row of the menu, and the
 * phone bar's third slot */
const STAGE_HREF = `${BASE}stage.html`;
const STAGE_LINK = { id: "stage", label: "Stage", name: "School Idol Stage", href: STAGE_HREF } as const;
type BarLink = typeof STAGE_LINK | (typeof LINKS)[number];
/** The phone bar's links left of MENU (the beta's Stage); the gacha and the card view (LINKS) are right of it */
const BAR_LEFT_LINKS: readonly BarLink[] = __BETA__ ? [STAGE_LINK] : [];
/** Any top-level section highlighted in the site navigation (tabs and linked pages alike). */
export type SiteSection = HomeTab | (typeof LINKS)[number]["id"];

const isTab = (v: string | null): v is HomeTab => ALL_TABS.some((t) => t.id === v);

/**
 * The open tab, kept in the address (`?tab=`) so a shared link or a reload opens it; replaced, not pushed, so Back leaves
 * the page rather than stepping back through the tabs. Without `?tab=`: Lives, also for someone part-way through a part
 * (the user, 2026-12-20; Continue reading is on the Story tab); the installed app opened offline, Downloads (as a
 * phone's video app opens on its downloads with no connection).
 */
export function useHomeTab(): [HomeTab, (t: HomeTab) => void] {
  const [tab, setTabState] = useState<HomeTab>(() => {
    const asked = new URLSearchParams(location.search).get("tab");
    if (isTab(asked)) return asked;
    return !navigator.onLine && navigator.serviceWorker?.controller ? "downloads" : "lives";
  });
  const setTab = useCallback((t: HomeTab) => {
    setTabState(t);
    const url = new URL(location.href);
    url.searchParams.set("tab", t);
    history.replaceState(history.state, "", url);
  }, []);
  return [tab, setTab];
}

export const tabId = (t: HomeTab) => `home-tab-${t}`;
export const panelId = (t: HomeTab) => `home-panel-${t}`;
/** Whether a tab of that id is on screen (SEKAI has none anywhere; Downloads in the wide header only where downloads run) */
export const hasTabButton = (t: HomeTab, wide: boolean, dl: boolean) => (wide ? withDownloads(HOME_TABS, dl) : BAR_TABS).some((x) => x.id === t);
/** A tab's name, for its panel when the tab isn't on screen */
export const tabName = (t: HomeTab) => {
  const def = ALL_TABS.find((x) => x.id === t)!;
  return "name" in def ? def.name : def.label;
};

/** The wide layout (Tailwind's `md`): tabs in the header, rather than the phone's bar at the foot. */
const WIDE = "(min-width: 768px)";
export function useWide(query = WIDE): boolean {
  const [wide, setWide] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return wide;
}

/** The phone bar's height (the game's footer panel is 160 of its 1080 units: 58 px on a 390 px phone) */
export const BAR_PX = 56;
/** The wide header's height (inner content; outer height with its 1 px bottom border is HEADER_OUTER_PX) */
export const HEADER_PX = 56;
export const HEADER_OUTER_PX = HEADER_PX + 1;
/**
 * The wide page's gutters, 24 px (40 px from 1280 px): the page's (Home.tsx, phones keep their own), the header's, and
 * the menu window's right edge under MENU. One set here so they line up; whole class names, for Tailwind to find.
 */
export const PAGE_X = "md:px-6 xl:px-10";
const HEADER_X = "px-6 xl:px-10";
const MENU_RIGHT = "right-6 xl:right-10";

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The arrow keys, Home and End move between the tabs and open the one they land on (WAI-ARIA tabs, automatic
 * activation).
 */
function useTabKeys(tabs: readonly TabDef[], tab: SiteSection | null, onChange?: (t: HomeTab) => void) {
  const list = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (!onChange) return;
    const i = Math.max(
      0,
      tabs.findIndex((t) => t.id === tab),
    );
    const n = tabs.length;
    const to = {
      ArrowRight: (i + 1) % n,
      ArrowLeft: (i - 1 + n) % n,
      Home: 0,
      End: n - 1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    onChange(tabs[to].id);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
  return { list, onKeyDown };
}

/** Optional accessible name for a tab whose short label is abbreviated (e.g. SEKAI -> Project SEKAI MVs). */
const tabAriaLabel = (t: TabDef): string | undefined => ("name" in t ? t.name : undefined);

/** A tab's shared attributes; with no tab of the list open (SEKAI), the first takes the focus stop. */
const tabProps = (t: TabDef, tab: SiteSection | null, tabs: readonly TabDef[], onChange: (t: HomeTab) => void) => {
  const on = t.id === tab;
  const stop = on || (!tabs.some((x) => x.id === tab) && t === tabs[0]);
  return {
    type: "button" as const,
    role: "tab",
    id: tabId(t.id),
    "aria-selected": on,
    // only the open tab's panel is mounted
    "aria-controls": on ? panelId(t.id) : undefined,
    "aria-label": tabAriaLabel(t),
    tabIndex: stop ? 0 : -1,
    onClick: () => onChange(t.id),
  };
};

// ---------------------------------------------------------------------------------------------------------------------
// MENU: the game's footer button (ui_footer_menubtn, 300 x 112: Line1 and Line2, 100 x 6, 12 units up and 15 down)

/** MENU's units: the game's canvas at a 432 px phone's width (1080 units across): its lines 40 px wide, beside the 28 px tab icons */
const MENU_U = 0.4;
const mu = (n: number) => `${n * MENU_U}px`;

/**
 * The MENU button's clips (FooterMenuBtn_In / _Out, 60 fps, 1/3 s): its two lines meet and turn ±45° into a cross (In),
 * and back (Out). Each channel is the clip's cubic segments, [start time, c3, c2, c1, c0] in the segment's own time;
 * Unity's y and z rotation point up and anticlockwise, CSS's down and clockwise.
 */
type Seg = [number, number, number, number, number];
const MENU_CLIPS: Record<"in" | "out", { rot1: Seg[]; rot2: Seg[]; y1: Seg[]; y2: Seg[] }> = {
  in: {
    rot1: [
      [0, -3727.55, 1497.316, 29.713, 0],
      [10 / 60, 2361.264, -1137.02, 218.19, 29.287],
    ],
    rot2: [
      [0, 3388.029, -1397.054, -40.099, 0],
      [10 / 60, -2794.278, 1259.382, -223.448, -29.805],
    ],
    y1: [[0, 474.255, -213.488, -17.532, 12]],
    y2: [[0, -810, 405, 0, -15]],
  },
  out: {
    rot1: [
      [0, -8881.767, 937.135, -35.955, 45],
      [7 / 60, 3291.991, -723.169, -179.962, 39.457],
    ],
    rot2: [
      [0, 11235.089, -1208.86, 36.511, -45],
      [7 / 60, -2342.205, 361.731, 213.21, -39.353],
    ],
    y1: [[0, -474.255, 260.767, 1.773, 0]],
    y2: [[0, 810, -405, 0, 0]],
  },
};
const CLIP_S = 1 / 3;
function evalCurve(segs: Seg[], t: number): number {
  let s = segs[0];
  for (const seg of segs) if (t >= seg[0]) s = seg;
  const x = t - s[0];
  return ((s[1] * x + s[2]) * x + s[3]) * x + s[4];
}
const lineTransform = (y: number, rot: number) => `translateY(${mu(-y)}) rotate(${-rot}deg)`;
function lineFrames(clip: "in" | "out", line: 1 | 2): Keyframe[] {
  const c = MENU_CLIPS[clip];
  const [rot, y] = line === 1 ? [c.rot1, c.y1] : [c.rot2, c.y2];
  return Array.from({ length: 21 }, (_, i) => {
    const t = (i / 20) * CLIP_S;
    return { transform: lineTransform(evalCurve(y, t), evalCurve(rot, t)) };
  });
}
const LINE_REST = { 1: lineTransform(12, 0), 2: lineTransform(-15, 0) };
const LINE_CROSS = { 1: lineTransform(0, 45), 2: lineTransform(0, -45) };

const MENU_ID = "home-menu";
/** sheets the menu opens over itself (its settings, downloads, their confirmations): the menu stays open under them */
const OVER_MENU = "[data-over-menu],[data-confirm-popup]";

function MenuToggle({
  open,
  onToggle,
  onPrime,
  buttonRef,
  className = "",
}: {
  open: boolean;
  onToggle: () => void;
  /** a pointer over it or focus on it: the menu's gacha picture starts loading */
  onPrime: () => void;
  buttonRef: RefObject<HTMLButtonElement>;
  className?: string;
}) {
  const lines = useRef<(HTMLSpanElement | null)[]>([]);
  const was = useRef(open);
  // the lines play their clip on every change (not on mount, nor on StrictMode's second run of the effect), ending where
  // the clip ends
  useEffect(() => {
    if (was.current === open) return;
    was.current = open;
    lines.current.forEach((el, i) => {
      if (!el) return;
      const n = (i + 1) as 1 | 2;
      el.getAnimations().forEach((a) => a.cancel());
      if (!reducedMotion())
        el.animate(lineFrames(open ? "in" : "out", n), {
          duration: CLIP_S * 1000,
        });
    });
  }, [open]);
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label="Menu"
      aria-expanded={open}
      aria-controls={MENU_ID}
      aria-haspopup="dialog"
      onClick={onToggle}
      onPointerEnter={onPrime}
      onPointerDown={onPrime}
      onFocus={onPrime}
      className={`relative ${FOCUS} focus-visible:-outline-offset-2 ${className}`}
    >
      {([1, 2] as const).map((n) => (
        <span
          key={n}
          ref={(el) => {
            lines.current[n - 1] = el;
          }}
          aria-hidden
          className="absolute left-1/2 top-1/2"
          style={{
            width: mu(100),
            height: mu(6),
            margin: `${mu(-3)} 0 0 ${mu(-50)}`,
            background: `url("${assetUrl(`${UI}/ui_footer_menubtn_line.png`)}") center / 100% 100%`,
            transform: (open ? LINE_CROSS : LINE_REST)[n],
          }}
        />
      ))}
    </button>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// The tabs

/** A tab's icon: the game's line icon in its gradient when chosen, else its shape in `muted` (the game's _gray twin; in light
 * mode its own #9cacb4). `size`: the phone bar's (BAR_ICON), the wide header's (beside 14 px text) or the drawer's */
function TabIcon({ id, on, size }: { id: HomeTab | BarLink["id"]; on: boolean; size: string }) {
  const icon = id === "downloads" ? null : assetUrl(`${UI}/tab_icon_${id}.png`);
  // (fetched for the chosen tab too, so its icon is there when another is chosen)
  const maskUrl = useMaskUrl(icon);
  // the game had no downloads section, so no icon of its own: Lucide's, in the chosen tab's blue or `muted`
  if (!icon)
    return <Download aria-hidden strokeWidth={2.25} className={`${size} shrink-0 ${on ? "text-action light:text-fg" : "text-muted light:text-game-gray"}`} />;
  if (on) return <img src={icon} alt="" draggable={false} className={`${size} shrink-0 object-contain`} />;
  // (until the icon's here, an empty slot of its size rather than a block of `muted`)
  if (!maskUrl) return <span aria-hidden className={`${size} shrink-0`} />;
  const mask = { mask: `url(${maskUrl}) center / contain no-repeat`, WebkitMask: `url(${maskUrl}) center / contain no-repeat` };
  return <span aria-hidden className={`${size} shrink-0 bg-muted light:bg-game-gray`} style={mask} />;
}

/**
 * A mask image from another site as a same-origin blob: URL. WebKit (iPhone Safari and every iPhone browser) draws no CSS
 * mask whose fetch was redirected, and a page that has no direct links yet (a first visit, a new signing window:
 * assetSigning.ts) asks the signer, which redirects; Chrome draws it. Checked in the iPhone 18 Pro simulator on
 * 2026-12-31: a mask via the signer blank, the same image direct or as a blob: drawn. Fetched once a page per image (a
 * page's links never change while it's open); a fetch that fails falls back to the URL itself, as before.
 */
const maskLoads = new Map<string, Promise<string>>();
/** the masks already in, by URL: a remount (the bar becoming the wide header) draws them at once */
const masksIn = new Map<string, string>();
function loadMask(url: string): Promise<string> {
  let got = maskLoads.get(url);
  if (!got) {
    got = fetch(url)
      .then((res) => (res.ok ? res.blob() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((blob) => URL.createObjectURL(blob))
      .catch(() => url)
      .then((mask) => (masksIn.set(url, mask), mask));
    maskLoads.set(url, got);
  }
  return got;
}
function useMaskUrl(url: string | null): string | null {
  const [loaded, setLoaded] = useState<{ url: string; mask: string } | null>(null);
  useEffect(() => {
    if (!url || masksIn.has(url)) return;
    let live = true;
    void loadMask(url).then((mask) => live && setLoaded({ url, mask }));
    return () => {
      live = false;
    };
  }, [url]);
  if (!url) return null;
  return masksIn.get(url) ?? (loaded?.url === url ? loaded.mask : null);
}
/**
 * The phone bar's slots, in order: the tabs left of MENU (and the beta's Stage), MENU, the links, Downloads. The long
 * labels' slots (58 px DOWNLOADS, 47 px 3D VIEWER at 9 px; Stage in the 3D Viewer's) are wider, the rest narrower, so
 * with one wide slot each side MENU stays in the middle and DOWNLOADS fits from a 340 px screen
 */
const BAR_SLOTS = [...BAR_HOME_TABS.map((t) => t.id), ...BAR_LEFT_LINKS.map((l) => l.id), "menu", ...LINKS.map((l) => l.id), DOWNLOADS_TAB.id];
const LONG_LABEL = new Set<string>(["characters", "stage", "downloads"]);
const SLOT_FR = BAR_SLOTS.map((id) => (id === "menu" ? 1 : LONG_LABEL.has(id) ? 1.2 : 0.9));
const slotOf = (id: string) => BAR_SLOTS.indexOf(id);
/** The phone bar's icons: 25 x 20, a size under the game's 28 x 22, for seven slots */
const BAR_ICON = "h-5 w-[25px]";
/** The wide header's icons: from 1024 px (at 768 the tabs, links and MENU only just fit as text) */
const HEADER_ICON = "hidden h-[18px] w-[22px] lg:block";

/**
 * The phone's bar: flush with the screen's foot (over the home indicator's safe area), `ink` with the page's `line` along
 * its top; the tabs, MENU in the middle, then the links.
 */
export function PhoneTabBar({
  tab,
  onChange,
  onLeave,
  menu,
  className,
  style,
}: {
  tab: SiteSection | null;
  onChange?: (t: HomeTab) => void;
  onLeave?: (e: React.MouseEvent) => void;
  menu: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const tabs = BAR_TABS;
  const { list, onKeyDown } = useTabKeys(tabs, tab, onChange);
  // the tabs, then MENU's slot in the middle (the fourth of seven), then the links, then Downloads
  const total = SLOT_FR.reduce((a, b) => a + b, 0);
  const slotAt = (i: number) => ({ left: `${(100 * SLOT_FR.slice(0, i).reduce((a, b) => a + b, 0)) / total}%`, width: `${(100 * SLOT_FR[i]) / total}%` });
  // seven to a 360 px phone: the labels at 9 px, the icons a size down from the game's 28 x 22
  const labelClass = (on: boolean) =>
    `max-w-full truncate font-poppins text-[9px] font-medium uppercase leading-none ${
      on ? "bg-game-grad bg-clip-text text-transparent light:bg-none light:text-fg" : "text-muted"
    }`;
  const barLink = (l: BarLink) => {
    const on = l.id === tab;
    return (
      <a
        key={l.id}
        href={l.href}
        onClick={onLeave}
        aria-current={on ? "page" : undefined}
        aria-label={"name" in l ? l.name : undefined}
        className={`absolute inset-y-0 flex flex-col items-center justify-center gap-1 ${FOCUS} focus-visible:-outline-offset-2`}
        style={slotAt(slotOf(l.id))}
      >
        <TabIcon id={l.id} on={on} size={BAR_ICON} />
        <span className={labelClass(on)}>{l.label}</span>
      </a>
    );
  };
  return (
    <nav
      aria-label="Sections"
      className={`fixed inset-x-0 bottom-0 z-[48] border-t border-line bg-ink pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] light:bg-surface ${className ?? ""}`}
      style={style}
    >
      <div className="relative mx-auto max-w-md" style={{ height: BAR_PX }}>
        {/* the tabs fill the slots left of MENU's, which sits in the middle (outside the tablist: it isn't a tab) */}
        <div
          ref={onChange ? list : undefined}
          role={onChange ? "tablist" : undefined}
          aria-label={onChange ? "Sections" : undefined}
          onKeyDown={onChange ? onKeyDown : undefined}
          className="grid h-full"
          style={{ gridTemplateColumns: SLOT_FR.map((f) => `minmax(0, ${f}fr)`).join(" ") }}
        >
          {tabs.map((t, i) => {
            const on = t.id === tab;
            const column = slotOf(t.id) + 1;
            const inner = (
              <>
                <TabIcon id={t.id} on={on} size={BAR_ICON} />
                <span className={labelClass(on)}>{t.label}</span>
              </>
            );
            const itemClass = `flex min-w-0 flex-col items-center justify-center gap-1 ${FOCUS} focus-visible:-outline-offset-2`;
            return onChange ? (
              <button key={t.id} {...tabProps(t, tab, tabs, onChange)} style={{ gridColumnStart: column }} className={itemClass}>
                {inner}
              </button>
            ) : (
              <a
                key={t.id}
                href={t.href}
                onClick={onLeave}
                aria-current={on ? "page" : undefined}
                aria-label={tabAriaLabel(t)}
                style={{ gridColumnStart: column }}
                className={itemClass}
              >
                {inner}
              </a>
            );
          })}
        </div>
        {/* the links, their own pages (outside the tablist, as MENU is), in the page's order as on screen: the beta's Stage
            before MENU, the gacha and the card view after it */}
        {BAR_LEFT_LINKS.map(barLink)}
        <div className="absolute inset-y-0" style={slotAt(slotOf("menu"))}>
          {menu}
        </div>
        {LINKS.map(barLink)}
      </div>
    </nav>
  );
}

/**
 * The wide screen's header: the title, the sections as text tabs (the chosen one in `fg` over a foot in the game's tab
 * blue, ui_common_tab_base_on #7cb5fd, on the header's `line`), and MENU at its right. It stays at the top as the page
 * scrolls.
 */
export function WideHeader({
  tab,
  onChange,
  onLeave,
  homeHeading = false,
  menu,
  className,
  style,
}: {
  tab: SiteSection | null;
  onChange?: (t: HomeTab) => void;
  onLeave?: (e: React.MouseEvent) => void;
  homeHeading?: boolean;
  menu: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const tabs = withDownloads(HOME_TABS, useDownloadsAvailable());
  const { list, onKeyDown } = useTabKeys(tabs, tab, onChange);
  const itemClass = (on: boolean) =>
    `relative flex items-center gap-1.5 whitespace-nowrap px-3 text-sm font-medium transition-colors ${
      on ? "text-fg" : "text-muted hover:text-fg"
    } ${FOCUS} focus-visible:-outline-offset-2`;
  const renderLink = (l: { id: SiteSection; label: string; href: string; name?: string }) => {
    const on = l.id === tab;
    return (
      <a key={l.id} href={l.href} onClick={onLeave} aria-current={on ? "page" : undefined} aria-label={l.name} className={itemClass(on)}>
        <TabIcon id={l.id} on={on} size={HEADER_ICON} />
        {l.label}
        {on && <span aria-hidden className="absolute inset-x-3 -bottom-px h-0.5 bg-game-tab" />}
      </a>
    );
  };
  return (
    <header
      className={`sticky top-0 z-[48] shrink-0 border-b border-line bg-ink pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] text-fg light:bg-surface ${className ?? ""}`}
      style={style}
    >
      {/* the page's whole width, with its gutters; the gaps 20 px below `lg`, so the beta's tabs and links fit at 768 px */}
      <div className={`flex items-stretch gap-5 lg:gap-8 ${HEADER_X}`} style={{ height: HEADER_PX }}>
        {homeHeading ? (
          <h1 className="flex shrink-0 items-center text-lg font-medium tracking-tight">Hasunosora Archive</h1>
        ) : (
          <a
            href={BASE}
            onClick={onLeave}
            className={`flex shrink-0 items-center text-lg font-medium tracking-tight text-fg transition-colors hover:text-action ${FOCUS} focus-visible:-outline-offset-2`}
          >
            Hasunosora Archive
          </a>
        )}
        {onChange ? (
          <div className="flex min-w-0 flex-1 items-stretch gap-1">
            <div ref={list} role="tablist" aria-label="Sections" onKeyDown={onKeyDown} className="flex items-stretch gap-1">
              {tabs.map((t) => {
                const on = t.id === tab;
                return (
                  <button key={t.id} {...tabProps(t, tab, tabs, onChange)} className={itemClass(on)}>
                    {/* the phone bar's icons (the user, 2026-12-22) */}
                    <TabIcon id={t.id} on={on} size={HEADER_ICON} />
                    {t.label}
                    {on && <span aria-hidden className="absolute inset-x-3 -bottom-px h-0.5 bg-game-tab" />}
                  </button>
                );
              })}
            </div>
            {LINKS.map(renderLink)}
            {__BETA__ && (
              <a href={STAGE_HREF} className={`flex items-center whitespace-nowrap px-3 text-sm font-medium text-muted transition-colors hover:text-fg ${FOCUS} focus-visible:-outline-offset-2`}>
                Stage
              </a>
            )}
          </div>
        ) : (
          <nav aria-label="Sections" className="flex min-w-0 flex-1 items-stretch gap-1">
            {tabs.map((t) => renderLink({ id: t.id, label: t.label, href: t.href, name: tabAriaLabel(t) }))}
            {LINKS.map(renderLink)}
            {__BETA__ && (
              <a href={STAGE_HREF} onClick={onLeave} className={`flex items-center whitespace-nowrap px-3 text-sm font-medium text-muted transition-colors hover:text-fg ${FOCUS} focus-visible:-outline-offset-2`}>
                Stage
              </a>
            )}
          </nav>
        )}
        {menu}
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// The menu: the game's HomeMenu

/**
 * The window (HomeMenuPanel, 964 units wide, its corners the content sprite's 60). The game's is 1590 tall, its boxes
 * from the top: スクールアイドルコネクト (882 x 218, its top 42 under the window's), 活動記録 60 under it, the gacha button
 * 57 under that, then the rhythm game's widget (stamina, School Idol Stage and Show) and, 60 under the widget, the Icons
 * grid (962 x 436, on the window's foot). The site keeps all but the widget, the grid 60 under the gacha button; the
 * beta keeps the widget's two halves too.
 */
const PANEL_W = 964;
const BOX = { w: 882, h: 218, top: 42, gap1: 60, gap2: 57 };
/** The Icons grid: 962 x 436 on the window's foot, eight 168 x 168 tiles (their centres 84 and 312 under its top) */
const ICONS_H = 436;
const ICONS_GAP = 60;
/**
 * The beta's game widget (GameWidget, 882 x 218, 63 under the gacha button): School Idol Stage's picture in its left half
 * and School Idol Show's in its right, 441 x 218 each (launcher_4_0, launcher_5_0: LauncherBannerImage.ImagePath's when no
 * launcherbanners.tsv row runs). Left out: its stamina gauge, between the halves' notches, and its white 70 % plate,
 * which only shows on the game's white window.
 */
const WIDGET = { w: 441, h: 218, gap: 63 };
/** A caption under its box, in English: its 36-unit line 10 under the box */
const CAPTION_BELOW = 46;
/** スクールアイドルコネクト's badges (TodayBadge: 29 units over the button's top right corner, its pivot top right) */
const BADGE_RISE = 29;
const BADGE_GAP = 16;
/** The gacha button's picture: 882 x 218 with 30 px of glow each side (gacha/launcher/<id>.webp) */
const GACHA_PIC = { w: 942, h: 278 };
/** The window's units on a wide screen: a 390 px phone's (347 px across) */
const WIDE_U = 0.36;
/** The launcher pictures (launcher_1_0, launcher_2_0): 978 x 314, 48 px of glow each side */
const LAUNCHER_PIC = { w: 978, h: 314 };

// DOTween's eases, sampled into CSS linear() (Chrome 113, Safari 17.2, Firefox 112; older browsers get a close bezier)
const linearOk = typeof CSS !== "undefined" && CSS.supports("animation-timing-function", "linear(0, 1)");
const sampled = (f: (t: number) => number, fallback: string) =>
  linearOk ? `linear(${Array.from({ length: 21 }, (_, i) => f(i / 20).toFixed(4)).join(", ")})` : fallback;
const OUT_CIRC = sampled((t) => Math.sqrt(1 - (t - 1) ** 2), "cubic-bezier(0, 0.55, 0.45, 1)");
const OUT_QUART = sampled((t) => 1 - (1 - t) ** 4, "cubic-bezier(0.25, 1, 0.5, 1)");
const IN_CUBIC = sampled((t) => t ** 3, "cubic-bezier(0.32, 0, 0.67, 0)");

/**
 * Where an element's animated opacity and transform are now (or `rest` if nothing animates it), its animations then
 * dropped: DOTween's tweens start from the current value, so a menu closed halfway through opening closes from there.
 */
function takeOver(el: Element, rest: { opacity: number; transform: string }) {
  const running = el.getAnimations();
  if (!running.length) return rest;
  const cs = getComputedStyle(el);
  const now = {
    opacity: Number(cs.opacity),
    transform: cs.transform === "none" ? "none" : cs.transform,
  };
  running.forEach((a) => a.cancel());
  return now;
}

const u = (n: number) => `calc(${n} * var(--u))`;

/** A 9-sliced sprite (Image type Sliced): `slice` is top, right, bottom, left in the sprite's pixels (= units). For the
 * light mode's window (GameMenu). Not src/gacha/TPopup.tsx's sliced(): that one takes px units and the gacha's own UI
 * folder, this one the menu's CSS `--u` and live/ui/home. */
const sliced = (sprite: string, slice: number): CSSProperties => ({
  borderStyle: "solid",
  borderColor: "transparent",
  borderWidth: u(slice),
  borderImage: `url("${assetUrl(`${UI}/${sprite}.png`)}") ${slice} fill / ${u(slice)}`,
});

/**
 * The Icons grid's tiles (HomeMenuCommonIcons), each a white 168 x 168 ProceduralImage (corner 40) over a soft black
 * shadow (150 x 150 at 11.76 %, its edge falling off over 50), with its icon (its name drawn in under it) at the sprite's
 * own size, nudged as the prefab places it. The site has one of their screens: Collection, here the 3D viewer.
 */
type IconTile = { name: string; label: string; x: number; y: number; icon?: { sprite: string; w: number; h: number; dx: number; dy: number } };
const ICON_TILES: IconTile[] = [
  { name: "Mission", label: "ミッション (missions)", x: -357, y: 84, icon: { sprite: "missionicon", w: 138, h: 115, dx: 1.5, dy: 0 } },
  { name: "PresentBox", label: "プレゼント (presents)", x: -119, y: 84, icon: { sprite: "presenticon", w: 141, h: 112, dx: 0, dy: 0 } },
  { name: "Shop", label: "ショップ (shop)", x: 119, y: 84, icon: { sprite: "shopicon", w: 112, h: 107, dx: 4.5, dy: 0 } },
  { name: "Collection", label: "コレクション: the 3D viewer", x: 357, y: 84, icon: { sprite: "collection", w: 139, h: 120, dx: 2, dy: 0 } },
  { name: "Circle", label: "サークル (circle)", x: -357, y: 312, icon: { sprite: "circleicon", w: 115, h: 125, dx: 1, dy: 5 } },
  { name: "Announce", label: "お知らせ (notices)", x: -119, y: 312, icon: { sprite: "announceicon", w: 116, h: 110, dx: 0.5, dy: -2.5 } },
  { name: "Friend", label: "フレンド (friends)", x: 119, y: 312, icon: { sprite: "friendicon", w: 106, h: 114, dx: 0.5, dy: 0.5 } },
  // SubMenu: four mini tiles (items, sound settings, settings, the rest)
  { name: "SubMenu", label: "アイテム・サウンド・設定・その他 (items, sound, settings and more)", x: 357, y: 312 },
];
/** SubMenu's mini tiles: 59 x 59 white (corner 15) at ±34.5, each over a 3.92 % black shadow, its 72 x 72 icon */
const SUB_TILES = [
  { sprite: "itemicon_mini", x: -34.5, y: -34.5 },
  { sprite: "soundsettingicon_mini", x: 34.5, y: -34.5 },
  { sprite: "settingicon_mini", x: -34.5, y: 34.5 },
  { sprite: "etcicon_mini", x: 34.5, y: 34.5 },
];
const TILE = 168;

/**
 * The grid, `top` units under the window's top: a list of the eight tiles, Collection a link and the rest marked as
 * not archived in the game's own look for a button it hadn't opened yet (ButtonStatusUnreleased: black at 40 % over the
 * tile, a 168 x 70 band of #5e6c75 across its middle, the label in white Noto Sans JP Medium 26). The game's label is
 * 近日オープン予定 ("opening soon"); the game has closed, so the band says what's true here.
 */
function IconGrid({ top, onCollection, onSettings }: { top: number; onCollection?: (e: React.MouseEvent) => void; onSettings?: () => void }) {
  return (
    <ul aria-label="More of the game's menu" className="absolute inset-x-0" style={{ top: u(top), height: u(ICONS_H) }}>
      {ICON_TILES.map((t) => {
        const live = t.name === "Collection";
        // SubMenu (items, sound, settings and more): the site's settings (the language, downloads, installing)
        const settings = t.name === "SubMenu" && onSettings;
        const face = (
          <>
            {/* ButtonShadow: mostly under the tile, its soft edge showing round it (SubMenu's is 20 % in the game: in light
                mode, on the game's white window, as the game has it) */}
            <span
              aria-hidden
              className={`absolute rounded-[inherit] ${t.icon ? "" : "light:[--tile-shadow:0.2]"}`}
              style={{ inset: u(9), boxShadow: `0 0 ${u(50)} rgba(0,0,0,var(--tile-shadow,0.1176))` }}
            />
            {/* ButtonBase: white; SubMenu's at 60 % in the game (over its bright home), solid here on the dark page and
                the game's 60 % again over the light mode's white window */}
            <span aria-hidden className={`absolute inset-0 rounded-[inherit] bg-white ${t.icon ? "" : "light:bg-white/60"}`} />
            {t.icon ? (
              <img
                src={assetUrl(`${UI}/ui_homemenu_${t.icon.sprite}.png`)}
                alt=""
                draggable={false}
                className="absolute max-w-none"
                style={{ width: u(t.icon.w), height: u(t.icon.h), left: `calc(50% + ${u(t.icon.dx - t.icon.w / 2)})`, top: `calc(50% - ${u(t.icon.dy + t.icon.h / 2)})` }}
              />
            ) : (
              SUB_TILES.map((m) => (
                <span
                  key={m.sprite}
                  aria-hidden
                  className="absolute bg-white"
                  style={{
                    width: u(59),
                    height: u(59),
                    left: `calc(50% + ${u(m.x - 29.5)})`,
                    top: `calc(50% + ${u(m.y - 29.5)})`,
                    borderRadius: u(15),
                    boxShadow: `0 0 ${u(20)} rgba(0,0,0,0.0392)`,
                  }}
                >
                  <img
                    src={assetUrl(`${UI}/ui_homemenu_${m.sprite}.png`)}
                    alt=""
                    draggable={false}
                    className="absolute max-w-none"
                    style={{ width: u(72), height: u(72), left: u(-6.5), top: u(-6.5) }}
                  />
                </span>
              ))
            )}
          </>
        );
        const place = { left: `calc(50% + ${u(t.x - TILE / 2)})`, top: u(t.y - TILE / 2), width: u(TILE), height: u(TILE), borderRadius: u(40) };
        return (
          <li key={t.name} className="absolute" style={place}>
            {live ? (
              <a
                href={`${BASE}?tab=characters`}
                aria-label={t.label}
                onClick={onCollection}
                // pressed: ButtonCommon's tint (#c8c8c8, 78 %, 0.1 s); hovered, its highlight (#f5f5f5)
                className="group absolute inset-0 rounded-[inherit] transition-[filter] duration-100 hover:brightness-[0.96] active:brightness-[0.784] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-game-accent"
              >
                {face}
              </a>
            ) : settings ? (
              <button
                type="button"
                aria-label="Settings"
                onClick={onSettings}
                className="group absolute inset-0 rounded-[inherit] transition-[filter] duration-100 hover:brightness-[0.96] active:brightness-[0.784] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-game-accent"
              >
                {face}
              </button>
            ) : (
              // not a link: no screen of the site behind it (not focusable, no hover or press)
              <span role="button" aria-label={`${t.label}: not archived`} aria-disabled="true" className="absolute inset-0 cursor-default rounded-[inherit]">
                {face}
                <span aria-hidden className="absolute inset-0 rounded-[inherit] bg-black/40" />
                <span
                  aria-hidden
                  className="absolute inset-x-0 flex flex-col items-center justify-center bg-[#5e6c75] text-center font-jp font-medium text-white"
                  // two lines, as the game's label (26 with its line spacing -40 %): one doesn't fit the tile's 168
                  style={{ top: u(49), height: u(70), fontSize: u(26), lineHeight: 1.05 }}
                >
                  <span>Not</span>
                  <span>archived</span>
                </span>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A badge for a box's top right in the look of the game's 本日配信 ones (ui_homemenu_batch_*, text drawn in): a 48-unit
 * pill in their left-to-right #ff7433 -> #fe5055 (sampled across ui_homemenu_batch_feslive: linear), white Poppins Medium
 * at their Latin's 21-unit cap height (30 units), 18 units each side, as they sit (TodayBadge: 29 over the box's top edge).
 */
function TextBadge({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute right-0 flex items-center whitespace-nowrap rounded-full bg-gradient-to-r from-[#ff7433] to-[#fe5055] font-poppins font-medium leading-none text-white"
      style={{ top: u(-BADGE_RISE), height: u(48), padding: `0 ${u(18)}`, fontSize: u(30) }}
    >
      {children}
    </span>
  );
}

/** A box of the window: `top` units under the window's top, centred, `w` x `h`; its picture centred on it. */
function MenuBox({
  top,
  w,
  h,
  left,
  href,
  label,
  title,
  pic,
  onClick,
  caption,
  captionBelow,
  children,
}: {
  top: number;
  w: number;
  h: number;
  left?: number;
  href: string;
  label: string;
  title?: string;
  pic: { src: string; w: number; h: number };
  onClick?: (e: React.MouseEvent) => void;
  /** in English, what the picture's own Japanese says (docs/standalone-app.md: captions beside the game's sprites) */
  caption?: string;
  /** the caption under the box (CAPTION_BELOW tall) rather than over its picture's foot */
  captionBelow?: boolean;
  children?: ReactNode;
}) {
  const lang = useUiLang();
  return (
    <a
      href={href}
      aria-label={label}
      title={title}
      onClick={onClick}
      className="group absolute flex items-center justify-center rounded-[calc(24*var(--u))] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-game-accent"
      style={{
        top: u(top),
        width: u(w),
        height: u(h),
        left: left === undefined ? `calc(50% - ${u(w / 2)})` : u(left),
      }}
    >
      {/* pressed: ButtonCommon's tint (#c8c8c8, 78 %, 0.1 s); hovered, its highlight (#f5f5f5) */}
      <img
        src={pic.src}
        alt=""
        draggable={false}
        className="pointer-events-none max-w-none transition-[filter] duration-100 group-hover:brightness-[0.96] group-active:brightness-[0.784]"
        style={{ width: u(pic.w), height: u(pic.h) }}
      />
      {caption && lang === "en" && captionBelow && (
        <span
          data-caption
          aria-hidden
          className="pointer-events-none absolute inset-x-0 text-center font-medium text-muted light:text-game-gray"
          style={{ top: `calc(100% + ${u(CAPTION_BELOW - 36)})`, fontSize: u(30), lineHeight: u(36) }}
        >
          {caption}
        </span>
      )}
      {caption && lang === "en" && !captionBelow && (
        <span
          data-caption
          aria-hidden
          className="pointer-events-none absolute rounded-full bg-black/60 font-medium text-white"
          style={{ left: u(24), bottom: u(18), padding: `${u(6)} ${u(18)}`, fontSize: u(30), lineHeight: 1.1 }}
        >
          {caption}
        </span>
      )}
      {children}
    </a>
  );
}

/**
 * The game widget's right half, School Idol Show (the rhythm game), not archived: the grid's look for it (black at 40 %,
 * a 70-unit #5e6c75 band, cut to the picture's shape). The band is low, beside the notch (where the game's own
 * unavailable picture, launcher_5_1, has its label), so the SCHOOL IDOL SHOW logo shows.
 */
function ShowHalf({ top, left }: { top: number; left: number }) {
  const src = assetUrl(`${UI}/launcher_5_0.webp`);
  const shape = `url("${src}")`;
  return (
    <span
      role="button"
      aria-label="School Idol Show: not archived"
      aria-disabled="true"
      className="absolute cursor-default"
      style={{ top: u(top), left: u(left), width: u(WIDGET.w), height: u(WIDGET.h) }}
    >
      {/* black at 40 % as a filter, so the picture needs no mask (only the band does); fetched with CORS like the mask, so
          the two share one request */}
      <img src={src} alt="" draggable={false} crossOrigin="anonymous" className="absolute inset-0 h-full w-full max-w-none brightness-[0.6]" />
      <span
        aria-hidden
        className="absolute inset-0 flex items-end justify-center font-jp font-medium text-white"
        style={{ maskImage: shape, WebkitMaskImage: shape, maskSize: "100% 100%", WebkitMaskSize: "100% 100%" }}
      >
        {/* the notch's edge is 172-205 units in over these rows: centred on the rest */}
        <span className="flex w-full items-center justify-center bg-[#5e6c75]" style={{ height: u(70), marginBottom: u(WIDGET.h - 143 - 70), paddingLeft: u(180), fontSize: u(26) }}>
          Not archived
        </span>
      </span>
    </span>
  );
}

type Launcher = { year: number; gacha: number; image: number; title: string };

/**
 * The menu, mounted while open or closing. On a phone it rises from the bar to sit on it, centred, as the game's sits on
 * its footer; on a wide screen it drops from the header under MENU, the game's tween turned upside down.
 */
export function GameMenu({
  open,
  primed,
  wide,
  onClose,
  onTab,
  onLeave,
  returnFocus,
}: {
  open: boolean;
  /** MENU has been pointed at, focused or opened: time to load the gacha picture */
  primed: boolean;
  wide: boolean;
  onClose: (refocus: boolean) => void;
  onTab?: (t: HomeTab) => void;
  onLeave?: (e: React.MouseEvent) => void;
  returnFocus: RefObject<HTMLButtonElement>;
}) {
  const lang = useUiLang();
  const [shown, setShown] = useState(open);
  const [launcher, setLauncher] = useState<Launcher | null>(null);
  // the SubMenu tile's settings sheet (src/app/SettingsSheet.tsx)
  const [settings, setSettings] = useState(false);
  const bgRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  if (open && !shown) setShown(true);
  // the layout, read by the tweens when they start: a resize across `md` only moves the window (its place is in the render)
  const wideRef = useRef(wide);
  wideRef.current = wide;

  // this day's gacha picture (the latest earlier year's), once MENU is first pointed at, focused or opened (not on every
  // page load); it may join the window a moment after it opens
  useEffect(() => {
    if (!primed) return;
    let live = true;
    void loadLaunchers().then((d) => {
      if (!live || !d) return;
      const latest = launchersOnThisDay(d, new Date())[0];
      if (!latest) return;
      // the box joins the window once its picture is in, so a slow download never leaves an empty slot in it
      const pic = new Image();
      pic.src = assetUrl(`/assets/gacha/launcher/${latest.row[1]}.webp`);
      void pic
        .decode()
        .then(() => {
          if (live)
            setLauncher({
              year: latest.year,
              gacha: latest.row[4],
              image: latest.row[1],
              title: d.titles[String(latest.row[4])] ?? "",
            });
        })
        .catch(() => {});
    });
    return () => {
      live = false;
    };
  }, [primed]);

  // a page restored from the back-forward cache (Back after a box's link): the menu shut at once, no tween, and the page's
  // scroll freed, so it never comes back open over a locked page. Nothing happens as the page is left: a closing tween
  // there only got as far as starting before the next page replaced it (the user, 2026-12-20)
  useEffect(() => {
    const shut = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      onClose(false);
      setShown(false);
      const html = document.documentElement;
      html.style.overflow = "";
      html.style.scrollbarGutter = "";
    };
    window.addEventListener("pageshow", shut);
    return () => window.removeEventListener("pageshow", shut);
  }, [onClose]);

  const gachaTop = BOX.top + 2 * BOX.h + BOX.gap1 + BOX.gap2;
  // the Icons grid 60 under the last box (the gacha button, once its picture is in, or 活動記録)
  const lastBottom = launcher ? gachaTop + BOX.h : gachaTop - BOX.gap2;
  const stageTop = lastBottom + WIDGET.gap;
  // School Idol Stage's caption, in English, under its picture: the grid moves down for it
  const stageCaption = lang === "en" ? "School Idol Stage" : undefined;
  const iconsTop = __BETA__ ? stageTop + WIDGET.h + (stageCaption ? CAPTION_BELOW : 0) + ICONS_GAP : lastBottom + ICONS_GAP;
  const panelH = iconsTop + ICONS_H;

  // the open and close tweens (HomeMenu.PlayOpenAnimation / PlayCloseAnimation), set before the first paint so the window
  // never shows a frame at rest before its opening pose (as src/gacha/GameMenu.tsx)
  useLayoutEffect(() => {
    const bg = bgRef.current;
    const panel = panelRef.current;
    const box = boxRef.current;
    if (!shown || !bg || !panel || !box) return;
    const still = reducedMotion();
    // off the screen's foot by its own height (the game), or up under the header (here, wide)
    const hidden = `translateY(${u(wideRef.current ? -panelH : panelH)})`;
    if (open) {
      // from out of sight, 20% wide and 80% tall at 10% opacity, into place in 0.3 s (OutQuart; its opacity in 0.2 s), the
      // dimming from where it is in 0.3 s (OutCirc)
      const dim = takeOver(bg, { opacity: 0, transform: "none" });
      takeOver(panel, { opacity: 0, transform: "none" });
      takeOver(box, { opacity: 1, transform: "none" });
      bg.animate([{ opacity: dim.opacity }, { opacity: 1 }], {
        duration: still ? 0 : 300,
        easing: OUT_CIRC,
        fill: "both",
      });
      panel.animate([{ opacity: 0.1 }, { opacity: 1 }], {
        duration: still ? 0 : 200,
        easing: OUT_QUART,
        fill: "both",
      });
      box.animate([{ transform: `${hidden} scale(0.2, 0.8)` }, { transform: "translateY(0) scale(1, 1)" }], {
        duration: still ? 0 : 300,
        easing: OUT_QUART,
        fill: "both",
      });
      box.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
      const onKey = (e: globalThis.KeyboardEvent) => {
        if (e.key !== "Escape" || document.querySelector(OVER_MENU)) return; // a sheet over the menu closes first
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose(true);
      };
      window.addEventListener("keydown", onKey, { capture: true });
      // focus gone on into the page (Tab on from MENU): closed, where the focus went (not into a sheet over the menu)
      const onFocus = (e: FocusEvent) => {
        const to = e.target as Node;
        if ((to as Element).closest?.(OVER_MENU)) return;
        if (!document.getElementById(MENU_ID)?.contains(to) && to !== returnFocus.current) onClose(false);
      };
      document.addEventListener("focusin", onFocus);
      const html = document.documentElement;
      const { overflow, scrollbarGutter } = html.style;
      html.style.overflow = "hidden";
      // keep the scrollbar's room, or the page shifts sideways while the menu is open
      html.style.scrollbarGutter = "stable";
      return () => {
        window.removeEventListener("keydown", onKey, { capture: true });
        document.removeEventListener("focusin", onFocus);
        html.style.overflow = overflow;
        html.style.scrollbarGutter = scrollbarGutter;
      };
    }
    // from where it is: out of sight, narrowing to 40%, fading, in 0.3 s (InCubic); then gone
    const d = still ? 0 : 300;
    const rest = { opacity: 1, transform: "translateY(0) scale(1, 1)" };
    const dim = takeOver(bg, rest);
    const fade = takeOver(panel, rest);
    const pose = takeOver(box, rest);
    bg.animate([{ opacity: dim.opacity }, { opacity: 0 }], {
      duration: d,
      easing: IN_CUBIC,
      fill: "both",
    });
    panel.animate([{ opacity: fade.opacity }, { opacity: 0 }], {
      duration: d,
      easing: IN_CUBIC,
      fill: "both",
    });
    const fly = box.animate([{ transform: pose.transform }, { transform: `${hidden} scale(0.4, 1)` }], {
      duration: d,
      easing: IN_CUBIC,
      fill: "both",
    });
    fly.onfinish = () => setShown(false);
    return () => {
      fly.onfinish = null;
    };
    // panelH (the gacha picture arriving) and the layout are left out: they change only where the next tween starts
  }, [open, shown, onClose]);

  if (!shown) return null;

  // the units: the game's canvas across the phone (540 px at most), or a 390 px phone's on a wide screen (WIDE_U);
  // smaller where the window wouldn't fit the screen's height (a phone on its side)
  const unit = wide
    ? `min(${WIDE_U}px, calc((100dvh - ${HEADER_PX + 24}px) / ${panelH}))`
    : `min(calc(min(100vw, 540px) / 1080), calc((100dvh - ${BAR_PX + 24}px - env(safe-area-inset-bottom)) / ${panelH}))`;
  // a box's link leaves the menu as it is while the next page loads (see the pageshow effect); the beta's 3D Viewer
  // switches the tab in place on the front page and closes it; a new-tab click leaves it open
  const plain = (e: React.MouseEvent) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0);
  const toTab = (t: HomeTab) => (e: React.MouseEvent) => {
    if (!onTab || !plain(e)) return;
    e.preventDefault();
    onTab(t);
    onClose(true);
  };

  return createPortal(
    // not aria-modal: MENU, which closes it, stays outside and reachable
    <div
      id={MENU_ID}
      role="dialog"
      aria-label="Menu"
      className="fixed inset-0 z-[45]"
      style={{ "--u": unit, top: wide ? HEADER_PX : 0 } as CSSProperties}
      onKeyDown={(e) => {
        // the menu sits at the end of the page's order (a portal), so Tab out of it, either way, goes back to MENU, which
        // leads on into the page
        if (e.key !== "Tab") return;
        const links = [...e.currentTarget.querySelectorAll<HTMLElement>("a, button")];
        if (document.activeElement === (e.shiftKey ? links[0] : links[links.length - 1])) {
          e.preventDefault();
          returnFocus.current?.focus();
        }
      }}
    >
      {/* HomeMenuBG; a tap on it closes the menu (HomeMenu.OnClickHomemenuBg). The game's is black at 14.9 % over its
          bright 3D home; over this dark page that hardly showed, so it's darker here, to set the window off the page. On
          the light page it's the game's own */}
      <div ref={bgRef} className="absolute inset-0 touch-none bg-black/60 light:bg-black/[0.149]" onClick={() => onClose(true)} />
      <div
        ref={panelRef}
        // wide: under MENU, the window's right edge on the header's content edge (its gutter)
        className={`pointer-events-none absolute ${wide ? MENU_RIGHT : ""}`}
        style={
          wide
            ? {
                top: 12,
                width: u(PANEL_W),
                height: u(panelH),
              }
            : // on the bar, centred (the game draws the whole menu at 95 % about the screen's centre, which lifts the
              // window off its footer by 5 % of half the 1920-unit screen)
              {
                bottom: `calc(${BAR_PX}px + env(safe-area-inset-bottom) + ${u((0.05 * 1920) / 2)})`,
                left: `calc(50% - ${u(PANEL_W / 2)})`,
                width: u(PANEL_W),
                height: u(panelH),
              }
        }
      >
        {/* the window grows from its pivot: the bottom centre (the game), or the top right under MENU (wide) */}
        <div
          ref={boxRef}
          className={`pointer-events-auto absolute inset-0 ${wide ? "origin-top-right" : "origin-bottom"}`}
          style={{ scale: wide ? undefined : "0.95" }}
        >
          {/* HomeMenuContent: the game's window is white at 30 % over its bright 3D home; on this dark page it's the
              page's own panel (`surface` with a `line` edge, the user: "blend in with dark mode"), at the sprite's 60-unit
              corners, the game's boxes on it as they are. In light mode it's the game's window: white, under its sprite
              (ui_homemenu_contentwindow_kado60, 9-sliced 80, 13 units past the panel each way for its shadow) */}
          <div
            aria-hidden
            className="absolute border border-line bg-surface shadow-[0_8px_32px_rgba(0,0,0,0.5)] light:border-0 light:bg-white light:shadow-none"
            style={{ inset: 0, borderRadius: u(60) }}
          >
            <div aria-hidden className="pointer-events-none absolute hidden light:block" style={{ inset: u(-13), ...sliced("ui_homemenu_contentwindow_kado60", 80) }} />
          </div>
          <MenuBox
            top={BOX.top}
            w={BOX.w}
            h={BOX.h}
            href={`${BASE}live.html`}
            label="スクールアイドルコネクト: every Fes×LIVE and With×MEETS"
            caption="School Idol Connect · Lives"
            pic={{ src: assetUrl(`${UI}/launcher_1_0.webp`), ...LAUNCHER_PIC }}
            onClick={onLeave}
          >
            {/* its badges at its top right, as SchoolConnectBadgeChanger shows them (one at a time in the game: here both,
                as the archive list has both) */}
            <span aria-hidden className="pointer-events-none absolute right-0 flex items-start" style={{ top: u(-BADGE_RISE), gap: u(BADGE_GAP) }}>
              <img src={assetUrl(`${UI}/ui_homemenu_batch_feslive.png`)} alt="" style={{ width: u(280), height: u(48) }} />
              <img src={assetUrl(`${UI}/ui_homemenu_batch_withmeets.png`)} alt="" style={{ width: u(330), height: u(48) }} />
            </span>
          </MenuBox>
          <MenuBox
            top={BOX.top + BOX.h + BOX.gap1}
            w={BOX.w}
            h={BOX.h}
            href={`${BASE}?menu=1`}
            label="活動記録: the story, every chapter"
            caption="Activity Records · Story"
            pic={{ src: assetUrl(`${UI}/launcher_2_0.webp`), ...LAUNCHER_PIC }}
            onClick={onLeave}
          />
          {launcher && (
            <MenuBox
              top={gachaTop}
              w={BOX.w}
              h={BOX.h}
              href={sharePath(BASE, launcher.gacha)}
              label={`Gacha: ${launcher.title}, this day in ${launcher.year}`}
              title={launcher.title}
              pic={{
                src: assetUrl(`/assets/gacha/launcher/${launcher.image}.webp`),
                ...GACHA_PIC,
              }}
              onClick={onLeave}
            >
              {/* the year it's from, in the look of the lives box's badges */}
              <TextBadge>On this day in {launcher.year}</TextBadge>
            </MenuBox>
          )}
          {__BETA__ && (
            <>
              <MenuBox
                top={stageTop}
                w={WIDGET.w}
                h={WIDGET.h}
                left={(PANEL_W - BOX.w) / 2}
                href={STAGE_HREF}
                label="School Idol Stage, the card game"
                caption={stageCaption}
                // its picture's foot, beside the notch, is too narrow for it (the user: not over the picture)
                captionBelow
                pic={{ src: assetUrl(`${UI}/launcher_4_0.webp`), w: WIDGET.w, h: WIDGET.h }}
                onClick={onLeave}
              />
              <ShowHalf top={stageTop} left={(PANEL_W - BOX.w) / 2 + WIDGET.w} />
            </>
          )}
          {/* the Icons grid; Collection opens the 3D Viewer tab (in place on the front page) */}
          <IconGrid top={iconsTop} onCollection={onTab ? toTab("characters") : onLeave} onSettings={() => setSettings(true)} />
        </div>
      </div>
      {settings && <SettingsSheet onClose={() => setSettings(false)} />}
    </div>,
    document.body,
  );
}

/** MENU and its menu, wired: the button for a bar or header, and the menu portalled over the page. */
export function useGameMenu(wide: boolean, onTab?: (t: HomeTab) => void, onLeave?: (e: React.MouseEvent) => void) {
  const [open, setOpen] = useState(false);
  const [primed, setPrimed] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const onClose = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus({ preventScroll: true });
  }, []);
  const button = (
    <MenuToggle
      open={open}
      onToggle={() => {
        setPrimed(true);
        if (open) onClose(true);
        else setOpen(true);
      }}
      onPrime={() => setPrimed(true)}
      buttonRef={buttonRef}
      className={wide ? "w-14 shrink-0" : "h-full w-full"}
    />
  );
  const menu = <GameMenu open={open} primed={primed} wide={wide} onClose={onClose} onTab={onTab} onLeave={onLeave} returnFocus={buttonRef} />;
  return { open, close: onClose, button, menu };
}

const MOBILE_DRAWER_ID = "mobile-site-nav";

/**
 * Slide-out navigation drawer for mobile subpages (below `md`): keeps subpages at full vertical height while keeping
 * every section one tap behind the header's hamburger button.
 */
function MobileNavDrawer({
  open,
  active,
  onClose,
  onLeave,
}: {
  open: boolean;
  active: SiteSection | null;
  onClose: (refocus: boolean) => void;
  onLeave?: (e: React.MouseEvent) => void;
}) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const tabs = withDownloads(HOME_TABS, useDownloadsAvailable());

  if (open && !mounted) setMounted(true);

  useEffect(() => {
    const shut = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      onClose(false);
      setShown(false);
      setMounted(false);
      document.documentElement.style.overflow = "";
    };
    window.addEventListener("pageshow", shut);
    return () => window.removeEventListener("pageshow", shut);
  }, [onClose]);

  useEffect(() => {
    if (!mounted) return;
    if (open) {
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setShown(true));
      });
      closeRef.current?.focus({ preventScroll: true });
      const onKey = (e: globalThis.KeyboardEvent) => {
        if (e.key !== "Escape" || document.querySelector(OVER_MENU)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose(true);
      };
      window.addEventListener("keydown", onKey, { capture: true });
      const html = document.documentElement;
      const prevOverflow = html.style.overflow;
      html.style.overflow = "hidden";
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
        window.removeEventListener("keydown", onKey, { capture: true });
        html.style.overflow = prevOverflow;
      };
    }
    setShown(false);
    const ms = reducedMotion() ? 0 : 220;
    const t = window.setTimeout(() => setMounted(false), ms);
    return () => window.clearTimeout(t);
  }, [open, mounted, onClose]);

  if (!mounted) return null;

  const sections: { id: SiteSection; label: string; href: string; name?: string }[] = [
    ...tabs.map((t) => ({ id: t.id, label: t.label, href: t.href, name: tabAriaLabel(t) })),
    ...LINKS,
  ];

  return createPortal(
    <div
      id={MOBILE_DRAWER_ID}
      role="dialog"
      aria-modal="true"
      aria-label="Navigation"
      className="fixed inset-0 z-[60] flex"
      onKeyDown={(e) => {
        if (e.key !== "Tab") return;
        const focusables = [...(panelRef.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? [])];
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }}
    >
      <div
        aria-hidden
        onClick={() => onClose(true)}
        className={`absolute inset-0 touch-none bg-black/60 transition-opacity duration-200 motion-reduce:transition-none ${shown ? "opacity-100" : "opacity-0"}`}
      />
      <div
        ref={panelRef}
        className={`relative flex h-full w-[min(17.5rem,82vw)] flex-col border-r border-line bg-ink text-fg shadow-2xl transition-transform duration-200 ease-out motion-reduce:transition-none ${shown ? "translate-x-0" : "-translate-x-full"}`}
        style={{
          paddingTop: "env(safe-area-inset-top)",
          paddingBottom: "env(safe-area-inset-bottom)",
          paddingLeft: "env(safe-area-inset-left)",
        }}
      >
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line pl-4 pr-1.5">
          <a
            href={BASE}
            onClick={onLeave}
            className={`truncate text-base font-medium tracking-tight text-fg transition-colors hover:text-action ${FOCUS} focus-visible:-outline-offset-2`}
          >
            Hasunosora Archive
          </a>
          <button
            ref={closeRef}
            type="button"
            onClick={() => onClose(true)}
            aria-label="Close navigation"
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-fg ${FOCUS}`}
          >
            <X size={20} />
          </button>
        </div>
        <nav aria-label="Sections" className="flex-1 overflow-y-auto overscroll-contain p-2.5">
          <ul className="space-y-1">
            {sections.map((s) => {
              const on = s.id === active;
              return (
                <li key={s.id}>
                  <a
                    href={s.href}
                    onClick={onLeave}
                    aria-current={on ? "page" : undefined}
                    aria-label={s.name}
                    className={`relative flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      on ? "bg-surface text-fg" : "text-muted hover:bg-surface/60 hover:text-fg"
                    } ${FOCUS} focus-visible:-outline-offset-2`}
                  >
                    {on && <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-r bg-game-tab" />}
                    <TabIcon id={s.id} on={on} size="h-5 w-6" />
                    <span>{s.label}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="shrink-0 border-t border-line px-4 py-3">
          <a
            href={`${BASE}?credits=1`}
            onClick={onLeave}
            className={`inline-flex min-h-9 items-center rounded text-xs text-muted transition-colors hover:text-fg ${FOCUS}`}
          >
            Credits
          </a>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * The site-wide navigation for subpages:
 * - On wide screens (`md` and up), mounts `WideHeader` + `MENU`'s `GameMenu` and keeps `scroll-padding-top` clear.
 * - On phones (below `md`), keeps vertical height completely free (no bottom bar) and provides a hamburger trigger
 *   (`homeOrMenu` / `mobileMenuButton`) that opens a slide-out `MobileNavDrawer` listing every section.
 * Hides cleanly when `enabled` is false (e.g. fullscreen / Hide UI).
 */
export function useSiteNav(
  active: SiteSection | null,
  {
    onTab,
    onLeave,
    homeHeading = false,
    extraRight,
    enabled = true,
    headerClassName,
    headerStyle,
  }: {
    onTab?: (t: HomeTab) => void;
    onLeave?: (e: React.MouseEvent) => void;
    homeHeading?: boolean;
    extraRight?: ReactNode;
    enabled?: boolean;
    headerClassName?: string;
    headerStyle?: CSSProperties;
  } = {},
) {
  const wide = useWide();
  const wideShown = enabled && wide;
  const mobileShown = enabled && !wide;
  const menu = useGameMenu(wide, onTab, onLeave);
  const closeGameMenu = menu.close;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerTriggerRef = useRef<HTMLButtonElement>(null);

  const closeDrawer = useCallback((refocus: boolean) => {
    setDrawerOpen(false);
    if (refocus) drawerTriggerRef.current?.focus({ preventScroll: true });
  }, []);

  const closeMenu = useCallback(
    (refocus: boolean) => {
      closeGameMenu(refocus);
      closeDrawer(refocus);
    },
    [closeGameMenu, closeDrawer],
  );

  // entering fullscreen / Hide UI or crossing `md` closes whichever menu was open so it never lingers
  useEffect(() => {
    if (!wideShown) closeGameMenu(false);
  }, [wideShown, closeGameMenu]);
  useEffect(() => {
    if (!mobileShown) closeDrawer(false);
  }, [mobileShown, closeDrawer]);

  // keyboard focus and in-page scrolls stop clear of the wide header, not under it (WCAG 2.4.11)
  useEffect(() => {
    if (!wideShown) return;
    const root = document.documentElement;
    root.style.scrollPaddingTop = `${HEADER_PX}px`;
    return () => {
      root.style.scrollPaddingTop = "";
    };
  }, [wideShown]);

  const header = wideShown ? (
    <WideHeader
      tab={active}
      onChange={onTab}
      onLeave={onLeave}
      homeHeading={homeHeading}
      menu={
        extraRight ? (
          <div className="flex shrink-0 items-stretch gap-1">
            {extraRight}
            {menu.button}
          </div>
        ) : (
          menu.button
        )
      }
      className={headerClassName}
      style={headerStyle}
    />
  ) : null;

  const mobileMenuButton = ({ className = "", size = 18, children }: { className?: string; size?: number; children?: ReactNode } = {}) =>
    mobileShown ? (
      <button
        ref={drawerTriggerRef}
        type="button"
        onClick={() => setDrawerOpen((o) => !o)}
        aria-label="Open navigation"
        aria-expanded={drawerOpen}
        aria-controls={MOBILE_DRAWER_ID}
        aria-haspopup="dialog"
        title="Navigation"
        className={`flex shrink-0 items-center justify-center ${className}`}
      >
        <Menu size={size} aria-hidden="true" />
        {children}
      </button>
    ) : null;

  const homeOrMenu = ({ className = "", size = 16, onClick }: { className?: string; size?: number; onClick?: (e: React.MouseEvent) => void } = {}) =>
    mobileShown ? mobileMenuButton({ className, size }) : <HomeLink className={className} size={size} onClick={onClick} />;

  return {
    wide,
    header,
    menu: wideShown ? (
      menu.menu
    ) : mobileShown ? (
      <MobileNavDrawer open={drawerOpen} active={active} onClose={closeDrawer} onLeave={onLeave} />
    ) : null,
    mobileMenuButton,
    homeOrMenu,
    closeMenu,
    menuOpen: wideShown ? menu.open : drawerOpen,
  };
}
