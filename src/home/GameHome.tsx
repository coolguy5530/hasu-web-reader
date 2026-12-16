import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { assetUrl } from "../remoteAssets";

/**
 * The front page's first screen as the game's home: the home wallpaper, the game's footer (Back, MENU, Home) and the
 * menu MENU opens, with the two banners whose screens the site has (スクールアイドルコネクト: the lives, 活動記録: the
 * story). Layout, sprites and motion are the game's own: the HeadFootCanvas prefab's Footer (CommonFooter) and
 * HomeMenu in the client's built-in data, HomeMenu.PlayOpenAnimation / PlayCloseAnimation, and the MENU button's
 * FooterMenuBtn_In / _Out clips (docs/ui.md, "The game's home"). Sprites: scripts/export_home_menu_ui.py.
 */
const BASE = import.meta.env.BASE_URL;
/** The front page's pictures from the game (and the easter egg's stamp): the bucket's live/ui/home/. */
export const HOME_UI = "/assets/live/ui/home";
const UI = HOME_UI;

/**
 * The game's canvas is 1080 units wide (CanvasScaler: 1080×1920, matched on width), so one unit is the screen's width
 * / 1080. Wider screens stop at a phone's width (540 px), or the footer would be a quarter of a monitor tall.
 */
const UNIT = "calc(min(100vw, 540px) / 1080)";
const u = (n: number) => `calc(${n} * var(--u))`;

/** The footer panel's height (FootPanel); its white bar (FooterBG) starts 22 units above it. */
const FOOT_H = 160;
const FOOT_BG_TOP = 22;
/**
 * The menu window (HomeMenuPanel, 964 wide). The game's is 1590 tall, with the gacha banner, the stamina gauge, the two
 * rhythm-game banners and eight icons under these two; the site has none of those screens, so the window keeps the
 * top two banners and their spacing: 42 above, 218 each, 60 between, and 42 below to match.
 */
const PANEL_W = 964;
const BANNER = { w: 882, h: 218, gap: 60, pad: 42 };
const PANEL_H = BANNER.pad * 2 + BANNER.h * 2 + BANNER.gap;
/** HomeMenu.PlayOpenAnimation's target: the window's bottom 160 units up (_panelHeight), on top of the footer. */
const PANEL_Y = 160;

// DOTween's eases, sampled into CSS linear() (Chrome 113, Safari 17.2, Firefox 112; older browsers get a close bezier)
const linearOk = typeof CSS !== "undefined" && CSS.supports("animation-timing-function", "linear(0, 1)");
const sampled = (f: (t: number) => number, fallback: string) =>
  linearOk ? `linear(${Array.from({ length: 21 }, (_, i) => f(i / 20).toFixed(4)).join(", ")})` : fallback;
const OUT_CIRC = sampled((t) => Math.sqrt(1 - (t - 1) ** 2), "cubic-bezier(0, 0.55, 0.45, 1)");
const OUT_QUART = sampled((t) => 1 - (1 - t) ** 4, "cubic-bezier(0.25, 1, 0.5, 1)");
const IN_CUBIC = sampled((t) => t ** 3, "cubic-bezier(0.32, 0, 0.67, 0)");

/**
 * The MENU button's clips (60 fps, 1/3 s): its two lines meet and turn ±45° into a cross (In), and back (Out). Each
 * channel is the clip's cubic segments, [start time, c3, c2, c1, c0] in the segment's own time; Unity's y and z
 * rotation point up and anticlockwise, CSS's down and clockwise.
 */
type Seg = [number, number, number, number, number];
const MENU_CLIPS: Record<"in" | "out", { rot1: Seg[]; rot2: Seg[]; y1: Seg[]; y2: Seg[] }> = {
  in: {
    rot1: [[0, -3727.55, 1497.316, 29.713, 0], [10 / 60, 2361.264, -1137.02, 218.19, 29.287]],
    rot2: [[0, 3388.029, -1397.054, -40.099, 0], [10 / 60, -2794.278, 1259.382, -223.448, -29.805]],
    y1: [[0, 474.255, -213.488, -17.532, 12]],
    y2: [[0, -810, 405, 0, -15]],
  },
  out: {
    rot1: [[0, -8881.767, 937.135, -35.955, 45], [7 / 60, 3291.991, -723.169, -179.962, 39.457]],
    rot2: [[0, 11235.089, -1208.86, 36.511, -45], [7 / 60, -2342.205, 361.731, 213.21, -39.353]],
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
/** A line's transform at the clip's end, which is also the other clip's start. */
const lineTransform = (y: number, rot: number) => `translateY(${u(-y)}) rotate(${-rot}deg)`;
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

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Where an element's animated opacity and transform are now (or `rest` if nothing animates it yet), its animations then
 * dropped: DOTween's tweens start from the current value, so a menu closed halfway through opening closes from there.
 */
function takeOver(el: Element, rest: { opacity: number; transform: string }) {
  const running = el.getAnimations();
  if (!running.length) return rest;
  const cs = getComputedStyle(el);
  const now = { opacity: Number(cs.opacity), transform: cs.transform === "none" ? "none" : cs.transform };
  running.forEach((a) => a.cancel());
  return now;
}

/**
 * Where an element of the footer panel sits: Unity's anchored position from the panel's centre (y up) and size, in
 * units.
 */
const place = (x: number, y: number, w: number, h: number): CSSProperties => ({
  position: "absolute",
  left: `calc(50% + ${u(x - w / 2)})`,
  top: `calc(50% - ${u(y + h / 2)})`,
  width: u(w),
  height: u(h),
});

/** A 9-sliced sprite (Image type Sliced): `slice` is top, right, bottom, left in the sprite's pixels (= units). */
const sliced = (sprite: string, slice: [number, number, number, number]): CSSProperties => ({
  borderStyle: "solid",
  borderColor: "transparent",
  borderWidth: slice.map(u).join(" "),
  borderImage: `url("${assetUrl(`${UI}/${sprite}.png`)}") ${slice.join(" ")} fill / ${slice.map(u).join(" ")}`,
});

export default function GameHome({ children }: { children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  // mounted while open or closing (the close animation plays before it goes)
  const [shown, setShown] = useState(false);
  const bgRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const line1 = useRef<HTMLSpanElement>(null);
  const line2 = useRef<HTMLSpanElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  // Back only when there is somewhere on the site to go back to
  const [canGoBack] = useState(() => {
    try {
      return history.length > 1 && !!document.referrer && new URL(document.referrer).origin === location.origin;
    } catch {
      return false;
    }
  });

  const toggle = (next: boolean) => {
    if (next === open) return;
    if (next) {
      // the menu sits on the footer, which is at the bottom of the first screen
      window.scrollTo({ top: 0 });
      setShown(true);
    }
    setOpen(next);
    const still = reducedMotion();
    for (const [el, line] of [[line1.current, 1], [line2.current, 2]] as const) {
      if (!el) continue;
      el.style.transform = (next ? LINE_CROSS : LINE_REST)[line];
      if (!still) el.animate(lineFrames(next ? "in" : "out", line), { duration: CLIP_S * 1000 });
    }
  };

  // Home on the home screen: the menu closed, the page back at its top
  const goHome = () => {
    toggle(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // the menu's open and close animations (HomeMenu.PlayOpenAnimation / PlayCloseAnimation)
  useEffect(() => {
    const bg = bgRef.current;
    const panel = panelRef.current;
    if (!shown || !bg || !panel) return;
    const still = reducedMotion();
    const hidden = `translateY(${u(PANEL_H)})`;
    if (open) {
      // from below the screen, 20% wide and 80% tall at 10% opacity (the window always starts there: the open
      // animation's first callback puts it there), up onto the footer in 0.3 s; the dimming from where it is in 0.3 s
      const dim = takeOver(bg, { opacity: 0, transform: "none" });
      takeOver(panel, { opacity: 0, transform: "none" });
      takeOver(panel.firstElementChild!, { opacity: 1, transform: "none" });
      bg.animate([{ opacity: dim.opacity }, { opacity: 1 }], { duration: still ? 0 : 300, easing: OUT_CIRC, fill: "both" });
      panel.animate([{ opacity: 0.1 }, { opacity: 1 }], { duration: still ? 0 : 200, easing: OUT_QUART, fill: "both" });
      panel.firstElementChild!.animate(
        [{ transform: `${hidden} scale(0.2, 0.8)` }, { transform: "translateY(0) scale(1, 1)" }],
        { duration: still ? 0 : 300, easing: OUT_QUART, fill: "both" },
      );
      panel.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
      const onKey = (e: KeyboardEvent) => e.key === "Escape" && toggle(false);
      document.addEventListener("keydown", onKey);
      const html = document.documentElement;
      const { overflow, scrollbarGutter } = html.style;
      html.style.overflow = "hidden";
      // keep the scrollbar's room, or the page (and the footer, centred on it) shifts sideways while the menu is open
      html.style.scrollbarGutter = "stable";
      return () => {
        document.removeEventListener("keydown", onKey);
        html.style.overflow = overflow;
        html.style.scrollbarGutter = scrollbarGutter;
      };
    }
    // from where it is: down off the screen, narrowing to 40%, fading, in 0.3 s; then gone
    const d = still ? 0 : 300;
    const rest = { opacity: 1, transform: "translateY(0) scale(1, 1)" };
    const dim = takeOver(bg, rest);
    const fade = takeOver(panel, rest);
    const pose = takeOver(panel.firstElementChild!, rest);
    bg.animate([{ opacity: dim.opacity }, { opacity: 0 }], { duration: d, easing: IN_CUBIC, fill: "both" });
    panel.animate([{ opacity: fade.opacity }, { opacity: 0 }], { duration: d, easing: IN_CUBIC, fill: "both" });
    const fly = panel.firstElementChild!.animate(
      [{ transform: pose.transform }, { transform: `${hidden} scale(0.4, 1)` }],
      { duration: d, easing: IN_CUBIC, fill: "both" },
    );
    fly.onfinish = () => setShown(false);
    menuButton.current?.focus({ preventScroll: true });
    return () => {
      fly.onfinish = null;
    };
    // toggle only reads state that's current when the effect runs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, shown]);

  return (
    <section
      className="relative flex h-[100svh] flex-col overflow-hidden bg-ink"
      style={{ "--u": UNIT } as CSSProperties}
      aria-label="Home"
    >
      <img
        src={assetUrl(`${UI}/image_home_wallpaper_default.webp`)}
        alt=""
        className="absolute inset-0 h-full w-full object-cover md:object-[50%_42%]"
      />
      <div className="relative flex-1">{children}</div>

      {shown && (
        // not aria-modal: the footer's MENU button, which closes it, is outside the dialog and must stay reachable
        <div role="dialog" aria-label="Menu" className="fixed inset-0 z-10">
          {/* HomeMenuBG: the dimming; a tap on it closes the menu (HomeMenu.OnClickHomemenuBg) */}
          <div ref={bgRef} className="absolute inset-0 touch-none bg-black/[0.149]" onClick={() => toggle(false)} />
          {/* HomeMenu is drawn at 95% about the screen's centre, inside the safe area */}
          <div
            className="pointer-events-none absolute inset-0 scale-[0.95]"
            style={{ inset: "env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)" }}
          >
            <div ref={panelRef} className="absolute left-1/2" style={{ bottom: u(PANEL_Y), width: u(PANEL_W), height: u(PANEL_H), marginLeft: u(-PANEL_W / 2) }}>
              {/* the window grows from its bottom centre (the panel's pivot) */}
              <div className="pointer-events-auto absolute inset-0 origin-bottom">
                {/* HomeMenuContent: 13 units past the window each way for its shadow */}
                <div className="absolute" style={{ inset: u(-13), ...sliced("ui_homemenu_contentwindow_kado60", [80, 80, 80, 80]) }} />
                <Banner y={BANNER.pad + BANNER.h + BANNER.gap} href={`${BASE}live.html`} sprite="launcher_1_0" label="Lives" />
                <Banner y={BANNER.pad} href={`${BASE}?menu=1`} sprite="launcher_2_0" label="Story" />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FootPanel: drawn over the menu; its white bar runs down to the screen's edge (past the safe area, where the page has one) */}
      <nav className="relative z-20 shrink-0" style={{ paddingBottom: "env(safe-area-inset-bottom)" }} aria-label="Game menu">
        <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: u(-FOOT_BG_TOP), ...sliced("ui_footer_bg", [80, 60, 0, 60]) }} />
        {/* the two dividers (#E4E7E7, 2×125, centred 179 left and 181 right), from 37 units under the bar's top */}
        {[-179, 181].map((x) => (
          <span key={x} className="pointer-events-none absolute bg-[#e4e7e7]" style={{ left: `calc(50% + ${u(x - 1)})`, top: u(37 - FOOT_BG_TOP), width: u(2), height: u(125) }} />
        ))}
        <div className="relative" style={{ height: u(FOOT_H) }}>
          <FooterButton style={place(-358.5, 0.5, 277.62, 112.1)} label="Back" hidden={!canGoBack} onClick={() => history.back()}>
            <img src={assetUrl(`${UI}/ui_footer_returnbtn.png`)} alt="" style={{ width: u(84), height: u(61) }} />
          </FooterButton>
          <button
            ref={menuButton}
            type="button"
            aria-label={open ? "Close menu" : "Menu"}
            aria-expanded={open}
            onClick={() => toggle(!open)}
            className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
            style={place(0, 0, 300, 112)}
          >
            {/* Line1 and Line2: 100×6, 12 units up and 15 down */}
            {([1, 2] as const).map((n) => (
              <span
                key={n}
                ref={n === 1 ? line1 : line2}
                className="absolute left-1/2 top-1/2"
                style={{
                  width: u(100),
                  height: u(6),
                  margin: `${u(-3)} 0 0 ${u(-50)}`,
                  background: `url("${assetUrl(`${UI}/ui_footer_menubtn_line.png`)}") center / 100% 100%`,
                  transform: LINE_REST[n],
                }}
              />
            ))}
          </button>
          <FooterButton style={place(361.5, 0.5, 277.62, 112.1)} label="Home" onClick={goHome}>
            <img src={assetUrl(`${UI}/ui_footer_homebtn.png`)} alt="" style={{ width: u(78), height: u(73) }} />
          </FooterButton>
        </div>
      </nav>
    </section>
  );
}

/**
 * Back and Home: the touch area is the button's transparent 278×112 child, the icon its centre; pressed, the icon
 * dims to 78% (ButtonCommon's colour tint, 0.1 s).
 */
function FooterButton({ style, label, hidden, onClick, children }: { style: CSSProperties; label: string; hidden?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={`flex items-center justify-center [&>img]:transition-[filter] [&>img]:duration-100 active:[&>img]:brightness-[0.784] focus-visible:outline focus-visible:outline-2 focus-visible:outline-action ${hidden ? "invisible" : ""}`}
      style={style}
    >
      {children}
    </button>
  );
}

/** A menu banner (882×218 button; its picture, 978×314 with its glow, centred on it), `y` units up the window. */
function Banner({ y, href, sprite, label }: { y: number; href: string; sprite: string; label: string }) {
  return (
    <a
      href={href}
      aria-label={label}
      className="group absolute left-1/2 flex items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
      style={{ bottom: u(y), width: u(BANNER.w), height: u(BANNER.h), marginLeft: u(-BANNER.w / 2) }}
    >
      <img
        src={assetUrl(`${UI}/${sprite}.webp`)}
        alt=""
        draggable={false}
        className="pointer-events-none max-w-none transition-[filter] duration-100 group-active:brightness-[0.784]"
        style={{ width: u(978), height: u(314) }}
      />
    </a>
  );
}
