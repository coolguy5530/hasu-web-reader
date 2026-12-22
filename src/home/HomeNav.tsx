import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { assetUrl } from "../remoteAssets";
import { sharePath } from "../gacha/share";
import { launchersOnThisDay, loadLaunchers } from "./gacha";

/**
 * The front page's navigation (beta, docs/ui.md "Navigation"): the sections switch the page below in place (`?tab=`), and
 * the game's MENU button opens the game's home menu, whose boxes lead into the viewers.
 * - On a phone (below `md`), a bar flush with the screen's foot: Lives · Story · MENU · Gacha · Cards, each tab the game's
 *   line icon over a Poppins label (in the game's #65defc -> #938aff gradient when chosen, the icon as a mask in `muted`
 *   when not; the icons are scripts/export_home_tabs_ui.py's), MENU in the middle as in the game's footer. Cards is a
 *   link to the card collection (cards.html), not a tab; SEKAI is a tab on a wide screen only (the user, 2026-12-21).
 * - On a wide screen, the page's own header: the title, the five sections as text tabs, and MENU at its right.
 * The menu is the game's HomeMenu window (HeadFootCanvas/Footer/HomeMenu in the client's data.unity3d): スクールアイドル
 * コネクト (the lives), 活動記録 (the story), the gacha button with this day's picture, and the game's eight icon tiles (Collection: the game's
 * コレクション screen, with メンバー, the 3D Viewer, which has no slot in the phone's bar, and カード, the card collection),
 * with the game's open and close tweens and MENU's own clips.
 * In the front page's light mode (src/home/theme.ts; docs/ui.md "Light mode") the bar and the header are the game's white
 * (`surface`) on its #e7e9ea (`line`), the unchosen icons the _gray twins' #9cacb4, the labels `muted` and `fg` when chosen
 * (the gradient and #9cacb4 are 2.3:1 and under on white), and the menu is the game's own window and backdrop.
 */

const BASE = import.meta.env.BASE_URL;
const UI = "/assets/live/ui/home";
/** a plain click (no modifier, the main button): one that can be handled in place; others open the link as the browser does */
const plain = (e: React.MouseEvent) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0);
const ALL_TABS = [
  { id: "lives", label: "Lives" },
  { id: "story", label: "Story" },
  // the character viewer (characters.html); the id stays "characters" so ?tab=characters links (and the icon) keep working
  { id: "characters", label: "3D Viewer" },
  { id: "gacha", label: "Gacha" },
  // Project SEKAI's MVs (the MV player, live.html?mv=); short so it fits a fifth of a 360 px phone
  { id: "sekai", label: "SEKAI", name: "Project SEKAI MVs" },
] as const;
type TabDef = (typeof ALL_TABS)[number];
export type HomeTab = TabDef["id"];
/** The character viewer, the gacha and the MV player are on the beta only (docs/beta.md), and so are their tabs */
const HOME_TABS: readonly TabDef[] = __BETA__ ? ALL_TABS : ALL_TABS.filter((t) => t.id === "lives" || t.id === "story");
/**
 * The phone's bar has four slots around MENU: the 3D Viewer is in the menu's コレクション screen there, and SEKAI gave its slot to
 * the card collection's link (the user, 2026-12-21; beta only, as the cards are)
 */
const BAR_TABS = HOME_TABS.filter((t) => t.id !== "characters" && t.id !== "sekai");
const BAR_CARDS = __BETA__;

const isTab = (v: string | null): v is HomeTab => HOME_TABS.some((t) => t.id === v);

/**
 * The open tab, kept in the address (`?tab=`) so a shared link or a reload opens it; replaced, not pushed, so Back leaves
 * the page rather than stepping back through the tabs. Without `?tab=`: Lives, also for someone part-way through a part
 * (the user, 2026-12-20; Continue reading is on the Story tab).
 */
export function useHomeTab(): [HomeTab, (t: HomeTab) => void] {
  const [tab, setTabState] = useState<HomeTab>(() => {
    const asked = new URLSearchParams(location.search).get("tab");
    return isTab(asked) ? asked : "lives";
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
/** Whether a tab of that id is on screen (the phone's bar has no 3D Viewer tab) */
export const hasTabButton = (t: HomeTab, wide: boolean) => (wide ? HOME_TABS : BAR_TABS).some((x) => x.id === t);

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
/** The wide header's height */
export const HEADER_PX = 56;

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The arrow keys, Home and End move between the tabs and open the one they land on (WAI-ARIA tabs, automatic
 * activation).
 */
function useTabKeys(tabs: readonly TabDef[], tab: HomeTab, onChange: (t: HomeTab) => void) {
  const list = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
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

/** A tab's shared attributes; with no tab of the list open (the 3D Viewer on a phone), the first takes the focus stop. */
const tabProps = (t: TabDef, tab: HomeTab, tabs: readonly TabDef[], onChange: (t: HomeTab) => void) => {
  const on = t.id === tab;
  const stop = on || (!tabs.some((x) => x.id === tab) && t === tabs[0]);
  return {
    type: "button" as const,
    role: "tab",
    id: tabId(t.id),
    "aria-selected": on,
    // only the open tab's panel is mounted
    "aria-controls": on ? panelId(t.id) : undefined,
    "aria-label": "name" in t ? t.name : undefined,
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
  const first = useRef(true);
  // the lines play their clip on every change (not on the first render), ending where the clip ends
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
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

/** Icons that aren't line icons (the gacha's card ticket, in colour): drawn as their shape in the gradient when chosen. */
const SILHOUETTES = new Set<string>(["gacha"]);

/** A tab's icon: the game's line icon in its gradient when chosen, else its shape in `muted` (the game's _gray twin; in light
 * mode its own #9cacb4) */
function TabIcon({ id, on }: { id: HomeTab | "cards"; on: boolean }) {
  const icon = assetUrl(`${UI}/tab_icon_${id}.png`);
  const mask = { mask: `url(${icon}) center / contain no-repeat`, WebkitMask: `url(${icon}) center / contain no-repeat` };
  if (on && SILHOUETTES.has(id)) return <span aria-hidden className="h-[22px] w-7 bg-game-grad" style={mask} />;
  return on ? (
    <img src={icon} alt="" draggable={false} className="h-[22px] w-7 object-contain" />
  ) : (
    <span
      aria-hidden
      className="h-[22px] w-7 bg-muted light:bg-game-gray"
      style={{
        mask: `url(${icon}) center / contain no-repeat`,
        WebkitMask: `url(${icon}) center / contain no-repeat`,
      }}
    />
  );
}

/**
 * The phone's bar: flush with the screen's foot (over the home indicator's safe area), `ink` with the page's `line` along
 * its top; four tabs and MENU in the middle.
 */
export function PhoneTabBar({
  tab,
  onChange,
  menu,
  className,
  style,
}: {
  tab: HomeTab;
  onChange: (t: HomeTab) => void;
  menu: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const { list, onKeyDown } = useTabKeys(BAR_TABS, tab, onChange);
  // MENU's slot in the middle (the third of five on the beta, the Cards link the last; the second of three where only
  // Lives and Story are tabs)
  const half = Math.ceil((BAR_TABS.length + (BAR_CARDS ? 1 : 0)) / 2);
  const slots = BAR_TABS.length + 1 + (BAR_CARDS ? 1 : 0);
  return (
    <nav
      aria-label="Sections"
      className={`fixed inset-x-0 bottom-0 z-40 border-t border-line bg-ink pb-[env(safe-area-inset-bottom)] light:bg-surface ${className ?? ""}`}
      style={style}
    >
      <div className="relative mx-auto max-w-md" style={{ height: BAR_PX }}>
        {/* the tabs fill the slots either side of MENU's, which sits in the middle (outside the tablist: it isn't a tab) */}
        <div
          ref={list}
          role="tablist"
          aria-label="Sections"
          onKeyDown={onKeyDown}
          className="grid h-full"
          style={{ gridTemplateColumns: `repeat(${slots}, minmax(0, 1fr))` }}
        >
          {BAR_TABS.map((t, i) => {
            const on = t.id === tab;
            return (
              <button
                key={t.id}
                {...tabProps(t, tab, BAR_TABS, onChange)}
                style={{ gridColumnStart: i < half ? i + 1 : i + 2 }}
                className={`flex min-w-0 flex-col items-center justify-center gap-1 ${FOCUS} focus-visible:-outline-offset-2`}
              >
                <TabIcon id={t.id} on={on} />
                <span
                  className={`font-poppins text-[10px] font-medium uppercase leading-none tracking-[0.02em] ${on ? "bg-game-grad bg-clip-text text-transparent light:bg-none light:text-fg" : "text-muted"}`}
                >
                  {t.label}
                </span>
              </button>
            );
          })}
        </div>
        <div className="absolute inset-y-0" style={{ left: `${(100 * half) / slots}%`, width: `${100 / slots}%` }}>
          {menu}
        </div>
        {BAR_CARDS && (
          // the card collection, its own page (outside the tablist, as MENU is)
          <a
            href={`${BASE}cards.html`}
            className={`absolute inset-y-0 flex flex-col items-center justify-center gap-1 ${FOCUS} focus-visible:-outline-offset-2`}
            style={{ left: `${(100 * (slots - 1)) / slots}%`, width: `${100 / slots}%` }}
          >
            <TabIcon id="cards" on={false} />
            <span className="font-poppins text-[10px] font-medium uppercase leading-none tracking-[0.02em] text-muted">Cards</span>
          </a>
        )}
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
  menu,
  className,
  style,
}: {
  tab: HomeTab;
  onChange: (t: HomeTab) => void;
  menu: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const { list, onKeyDown } = useTabKeys(HOME_TABS, tab, onChange);
  return (
    <header className={`sticky top-0 z-40 border-b border-line bg-ink light:bg-surface ${className ?? ""}`} style={style}>
      <div className="mx-auto flex max-w-5xl items-stretch gap-8 px-6" style={{ height: HEADER_PX }}>
        <h1 className="flex shrink-0 items-center text-lg font-medium tracking-tight">Hasunosora Archive</h1>
        <div ref={list} role="tablist" aria-label="Sections" onKeyDown={onKeyDown} className="flex min-w-0 flex-1 items-stretch gap-1">
          {HOME_TABS.map((t) => {
            const on = t.id === tab;
            return (
              <button
                key={t.id}
                {...tabProps(t, tab, HOME_TABS, onChange)}
                className={`relative flex items-center whitespace-nowrap px-3 text-sm font-medium transition-colors ${on ? "text-fg" : "text-muted hover:text-fg"} ${FOCUS} focus-visible:-outline-offset-2`}
              >
                {t.label}
                {on && <span aria-hidden className="absolute inset-x-3 -bottom-px h-0.5 bg-game-tab" />}
              </button>
            );
          })}
        </div>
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
 * grid (962 x 436, on the window's foot). The site keeps all but the widget, the grid 60 under the gacha button.
 */
const PANEL_W = 964;
const BOX = { w: 882, h: 218, top: 42, gap1: 60, gap2: 57, bottom: 42 };
/** The Icons grid: 962 x 436 on the window's foot, eight 168 x 168 tiles (their centres 84 and 312 under its top) */
const ICONS_H = 436;
const ICONS_GAP = 60;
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
 * own size, nudged as the prefab places it. The site has one of their screens: Collection, the game's コレクション screen (CollectionScreen: メンバー, the 3D viewer,
 * and カード, the card collection).
 */
type IconTile = { name: string; label: string; x: number; y: number; icon?: { sprite: string; w: number; h: number; dx: number; dy: number } };
const ICON_TILES: IconTile[] = [
  { name: "Mission", label: "ミッション (missions)", x: -357, y: 84, icon: { sprite: "missionicon", w: 138, h: 115, dx: 1.5, dy: 0 } },
  { name: "PresentBox", label: "プレゼント (presents)", x: -119, y: 84, icon: { sprite: "presenticon", w: 141, h: 112, dx: 0, dy: 0 } },
  { name: "Shop", label: "ショップ (shop)", x: 119, y: 84, icon: { sprite: "shopicon", w: 112, h: 107, dx: 4.5, dy: 0 } },
  { name: "Collection", label: "コレクション: the card collection and the 3D viewer", x: 357, y: 84, icon: { sprite: "collection", w: 139, h: 120, dx: 2, dy: 0 } },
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
function IconGrid({ top, onCollection }: { top: number; onCollection: (e: React.MouseEvent) => void }) {
  return (
    <ul aria-label="More of the game's menu" className="absolute inset-x-0" style={{ top: u(top), height: u(ICONS_H) }}>
      {ICON_TILES.map((t) => {
        const live = t.name === "Collection";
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
                // (a new-tab click opens the card collection; a plain one the コレクション screen)
                href={`${BASE}collection.html`}
                aria-label={t.label}
                aria-haspopup="dialog"
                onClick={onCollection}
                // pressed: ButtonCommon's tint (#c8c8c8, 78 %, 0.1 s); hovered, its highlight (#f5f5f5)
                className="group absolute inset-0 rounded-[inherit] transition-[filter] duration-100 hover:brightness-[0.96] active:brightness-[0.784] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-game-accent"
              >
                {face}
              </a>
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
 * The game's コレクション screen (Collection.unity, level25: CollectionTopPanel), which the menu's Collection tile opens:
 * on its white page (ImgBack) the screens' title band (SceneTitle: ui_common_title_bg, 100 high, 「コレクション」 in white
 * Noto Sans JP Medium 42, 30 in from the left) over a list of 224-unit cells 20 in from each side (View, a
 * VerticalLayoutGroup): each a white sliced button (ui_common_base_white, 36) with its 56 x 56 icon 67 in, its name (Noto
 * Sans JP Medium 36, #5e6d75) 23 over the middle and its English (Poppins Medium 26, #73a1ff) 27 under it, both from 180
 * in, and the arrow (ui_collection_arrow) 44 from the right; the names are the game's TextManager texts. The game's cells
 * are ステッカー, ミュージック, りんく！らいふ！ラブライブ！ and メンバー, then カード (collection_card_list, a fifth cell
 * the 5.1.0 scene has but keeps off). The site has two of their screens: メンバー, the 3D viewer, and カード, the card
 * collection (collection.html). The other three are drawn as the game drew a cell it had closed (PanelMaintenance:
 * ui_common_base_black over it, 12 in, with a 340 x 40 ui_common_obi_black_h40 band 30 from the right), the band saying
 * what's true here, as the menu's tiles do. 戻る on the game's footer (ui_footer_bg, ui_footer_returnbtn), or Escape,
 * closes it. A phone gets the whole screen; a wide screen the game's portrait screen as a column under the header.
 */
type CollectionCell = { key: string; ja: string; en: string; icon: string; open?: "member" | "cards" };
const COLLECTION_CELLS: CollectionCell[] = [
  { key: "sticker", ja: "ステッカー", en: "STICKER", icon: "stickerlist" },
  { key: "music", ja: "ミュージック", en: "MUSIC", icon: "musiclist" },
  { key: "comic", ja: "りんく！らいふ！ラブライブ！", en: "Link！Life！LoveLive！", icon: "comic" },
  { key: "member", ja: "メンバー", en: "MEMBER", icon: "schoolidol", open: "member" },
  { key: "cards", ja: "カード", en: "CARD LIST", icon: "cardlist", open: "cards" },
];
const CELL_H = 224;
const TITLE_H = 100;
const FOOTER_H = 150;

function CollectionScreen({ wide, onClose, onMember }: { wide: boolean; onClose: () => void; onMember: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
    // Escape closes it only while it's the top dialog (not under the beta's feedback form, its own root)
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      const dialogs = document.querySelectorAll('[role="dialog"]');
      if (dialogs[dialogs.length - 1] !== ref.current?.closest('[role="dialog"]')) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    // the page under it doesn't scroll, and keeps the scrollbar's room so it doesn't shift sideways (as GameMenu does)
    const html = document.documentElement;
    const { overflow, scrollbarGutter } = html.style;
    html.style.overflow = "hidden";
    html.style.scrollbarGutter = "stable";
    return () => {
      document.removeEventListener("keydown", onKey);
      html.style.overflow = overflow;
      html.style.scrollbarGutter = scrollbarGutter;
    };
  }, [onClose]);
  // the units: the game's 1080-unit canvas across the phone (540 px at most), or a 390 px phone's on a wide screen
  const unit = wide ? `${WIDE_U}px` : "calc(min(100vw, 540px) / 1080)";
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="コレクション"
      className="fixed inset-0 z-40"
      style={{ "--u": unit } as CSSProperties}
      onKeyDown={(e) => {
        // keep Tab inside the screen
        if (e.key !== "Tab") return;
        const items = [...e.currentTarget.querySelectorAll<HTMLElement>("a, button")];
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey ? document.activeElement === first : document.activeElement === last) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
      }}
    >
      {/* a wide screen dims the page, its header too (the screen is modal), round the column; a tap there closes it, as
          戻る does */}
      {wide && <div aria-hidden className="absolute inset-0 touch-none bg-black/60 light:bg-black/[0.149]" onClick={onClose} />}
      <div
        ref={ref}
        className={`absolute flex flex-col bg-white ${wide ? "bottom-0 shadow-[0_8px_32px_rgba(0,0,0,0.5)]" : "inset-0"}`}
        style={wide ? { top: HEADER_PX, width: u(1080), left: `calc(50% - ${u(540)})` } : { width: "100%" }}
      >
        {/* SceneTitle */}
        <div className="relative shrink-0" style={{ height: u(TITLE_H), borderStyle: "solid", borderWidth: `0 ${u(200)} 0 0`, borderImage: `url("${assetUrl(`${UI}/ui_common_title_bg.png`)}") 0 200 0 0 fill / 0 ${u(200)} 0 0` }}>
          <h2 className="absolute inset-y-0 flex items-center font-jp font-medium text-white" style={{ left: u(30), fontSize: u(42) }}>
            コレクション
          </h2>
        </div>
        {/* View: the cells, 20 in from each side; it scrolls where the screen is short */}
        <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain" style={{ padding: `0 ${u(20)}` }}>
          {COLLECTION_CELLS.map((c) => {
            // (the cell's children are placed from inside its 36-unit sliced border: B = that border, taken off the game's
            // offsets from the cell's edge)
            const B = 36;
            const face = (
              <>
                <img src={assetUrl(`${UI}/ui_collection_icon_${c.icon}.png`)} alt="" className="absolute max-w-none" style={{ left: u(67 - B), top: `calc(50% - ${u(28)})`, width: u(56), height: u(56) }} />
                <span className="absolute flex items-center truncate font-jp font-medium text-[#5e6d75]" style={{ left: u(180 - B), right: u(-B), top: `calc(50% - ${u(23 + 27)})`, height: u(54), fontSize: u(36) }}>
                  {c.ja}
                </span>
                <span className="absolute flex items-center truncate font-poppins font-medium text-[#73a1ff]" style={{ left: u(182 - B), right: u(-B), top: `calc(50% + ${u(27 - 19)})`, height: u(38), fontSize: u(26) }}>
                  {c.en}
                </span>
              </>
            );
            const cell = { height: u(CELL_H), ...sliced("ui_common_base_white", 36) };
            return (
              <li key={c.key} className="relative">
                {c.open ? (
                  <a
                    href={c.open === "cards" ? `${BASE}collection.html` : `${BASE}?tab=characters`}
                    onClick={(e) => {
                      if (c.open !== "member" || !plain(e)) return;
                      // the 3D viewer is a tab of this page: switch it in place, the screen gone
                      e.preventDefault();
                      onMember();
                    }}
                    aria-label={`${c.ja} (${c.en})`}
                    className="relative block transition-[filter] duration-100 hover:brightness-[0.96] active:brightness-[0.784] focus-visible:outline focus-visible:outline-[3px] focus-visible:-outline-offset-[3px] focus-visible:outline-game-accent"
                    style={cell}
                  >
                    {face}
                    <img src={assetUrl(`${UI}/ui_collection_arrow.png`)} alt="" className="absolute max-w-none" style={{ right: u(44 - B), top: `calc(50% - ${u(18)})`, width: u(24), height: u(36) }} />
                  </a>
                ) : (
                  <div role="button" aria-disabled="true" aria-label={`${c.ja} (${c.en}): not archived`} className="relative cursor-default" style={cell}>
                    {face}
                    {/* PanelMaintenance: the black base over the cell, 12 in, and its band */}
                    <span aria-hidden className="absolute" style={{ inset: u(12 - B), ...sliced("ui_common_base_black", 24) }} />
                    <span
                      aria-hidden
                      className="absolute flex items-center justify-center font-jp font-medium text-white"
                      style={{
                        right: u(30 - B),
                        top: `calc(50% - ${u(20)})`,
                        width: u(340),
                        height: u(40),
                        fontSize: u(26),
                        borderStyle: "solid",
                        borderWidth: `0 ${u(24)}`,
                        borderImage: `url("${assetUrl(`${UI}/ui_common_obi_black_h40.png`)}") 0 24 fill / 0 ${u(24)}`,
                      }}
                    >
                      Not archived
                    </span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {/* the footer's 戻る (the game's ui_footer_bg, sliced 60 each side and 80 at the top) */}
        <div
          className="relative flex shrink-0 items-center"
          style={{
            height: `calc(${u(FOOTER_H)} + env(safe-area-inset-bottom))`,
            paddingBottom: "env(safe-area-inset-bottom)",
            borderStyle: "solid",
            borderWidth: `${u(80)} ${u(60)} 0`,
            borderImage: `url("${assetUrl(`${UI}/ui_footer_bg.png`)}") 80 60 0 fill / ${u(80)} ${u(60)} 0`,
          }}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="戻る (back)"
            className="absolute flex items-center justify-center rounded-full focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-game-accent"
            style={{ left: `calc(${u(1080 / 6)} - ${u(60)} - ${u(48)})`, top: `calc(${u(-80)} + ${u((FOOTER_H - 96) / 2)})`, width: u(96), height: u(96) }}
          >
            <img src={assetUrl(`${UI}/ui_footer_returnbtn.png`)} alt="" style={{ width: u(84), height: u(61) }} />
          </button>
        </div>
      </div>
    </div>,
    document.body,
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
  children?: ReactNode;
}) {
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
      {children}
    </a>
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
  onCollection,
  returnFocus,
}: {
  open: boolean;
  /** MENU has been pointed at, focused or opened: time to load the gacha picture */
  primed: boolean;
  wide: boolean;
  onClose: (refocus: boolean) => void;
  /** the Collection tile: the game's コレクション screen (CollectionScreen) */
  onCollection: () => void;
  returnFocus: RefObject<HTMLButtonElement>;
}) {
  const [shown, setShown] = useState(open);
  const [launcher, setLauncher] = useState<Launcher | null>(null);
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
    if (!__BETA__ || !primed) return;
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
  const iconsTop = (launcher ? gachaTop + BOX.h : gachaTop - BOX.gap2) + ICONS_GAP;
  // the gacha and the 3D viewer are on the beta only (docs/beta.md): elsewhere the window holds the two banners
  const panelH = __BETA__ ? iconsTop + ICONS_H : gachaTop - BOX.gap2 + BOX.bottom;

  // the open and close tweens (HomeMenu.PlayOpenAnimation / PlayCloseAnimation)
  useEffect(() => {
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
      const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose(true);
      document.addEventListener("keydown", onKey);
      // focus gone on into the page (Tab on from MENU): closed, where the focus went
      const onFocus = (e: FocusEvent) => {
        const to = e.target as Node;
        if (!document.getElementById(MENU_ID)?.contains(to) && to !== returnFocus.current) onClose(false);
      };
      document.addEventListener("focusin", onFocus);
      const html = document.documentElement;
      const { overflow, scrollbarGutter } = html.style;
      html.style.overflow = "hidden";
      // keep the scrollbar's room, or the page shifts sideways while the menu is open
      html.style.scrollbarGutter = "stable";
      return () => {
        document.removeEventListener("keydown", onKey);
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
  // a box's link leaves the menu as it is while the next page loads (see the pageshow effect); the Collection tile closes it
  // and opens the コレクション screen; a new-tab click leaves it open

  return createPortal(
    // not aria-modal: MENU, which closes it, stays outside and reachable
    <div
      id={MENU_ID}
      role="dialog"
      aria-label="Menu"
      className="fixed inset-0 z-30"
      style={{ "--u": unit, top: wide ? HEADER_PX : 0 } as CSSProperties}
      onKeyDown={(e) => {
        // the menu sits at the end of the page's order (a portal), so Tab out of it, either way, goes back to MENU, which
        // leads on into the page
        if (e.key !== "Tab") return;
        const links = [...e.currentTarget.querySelectorAll<HTMLElement>("a")];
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
        className="pointer-events-none absolute"
        style={
          wide
            ? // under MENU: the window's right edge on the header's content edge
              {
                top: 12,
                right: "max(24px, calc((100vw - 1024px) / 2 + 24px))",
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
            pic={{ src: assetUrl(`${UI}/launcher_1_0.webp`), ...LAUNCHER_PIC }}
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
            pic={{ src: assetUrl(`${UI}/launcher_2_0.webp`), ...LAUNCHER_PIC }}
          />
          {__BETA__ && launcher && (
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
            >
              {/* the year it's from, in the look of the lives box's badges */}
              <TextBadge>On this day in {launcher.year}</TextBadge>
            </MenuBox>
          )}
          {/* the Icons grid; Collection opens the game's コレクション screen (the 3D viewer and the card collection) */}
          {__BETA__ && (
            <IconGrid
              top={iconsTop}
              onCollection={(e) => {
                if (!plain(e)) return;
                e.preventDefault();
                onClose(false);
                onCollection();
              }}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** MENU and its menu, wired: the button for a bar or header, and the menu portalled over the page. */
export function useGameMenu(wide: boolean, onTab: (t: HomeTab) => void) {
  const [open, setOpen] = useState(false);
  const [collection, setCollection] = useState(false);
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
  const closeCollection = useCallback(() => {
    setCollection(false);
    buttonRef.current?.focus({ preventScroll: true });
  }, []);
  // a page restored from the back-forward cache (Back from カード) comes back without the screen, its scroll freed by
  // the screen's own cleanup, as the menu does (GameMenu's pageshow)
  useEffect(() => {
    const shut = (e: PageTransitionEvent) => e.persisted && setCollection(false);
    window.addEventListener("pageshow", shut);
    return () => window.removeEventListener("pageshow", shut);
  }, []);
  const menu = (
    <>
      <GameMenu open={open} primed={primed} wide={wide} onClose={onClose} onCollection={() => setCollection(true)} returnFocus={buttonRef} />
      {collection && (
        <CollectionScreen
          wide={wide}
          onClose={closeCollection}
          onMember={() => {
            onTab("characters");
            closeCollection();
          }}
        />
      )}
    </>
  );
  return { open, close: onClose, button, menu };
}
