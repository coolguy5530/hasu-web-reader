import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useEscape } from "./escape";
import type { Strings } from "./strings";
import { FOCUS, INK, JP, NUM, fit, rect, sliced, ui, useCanvasUnit } from "./TPopup";

/**
 * The gacha page's menu, as the game's MENU (the APK's data.unity3d, HeadFootCanvas: HomeMenu over CommonFooter): the
 * footer bar (ui_footer_bg, sliced) with its MENU lines crossed into an X while the menu is open, 戻る on the left and
 * ホーム on the right; above it HomeMenuPanel (964 wide, its bottom at _panelHeight 160) in its window
 * (ui_homemenu_contentwindow_kado60, sliced 80): the GameWidget band (882 × 218, ui_homemenu_gamewidget_kado60, sliced
 * 90), here the site's tallies where the game had its stamina, and the Icons grid (962 wide; 168 × 168 white cells,
 * radius 40, centres 238 apart at ±119 / ±357, rows 228 apart from 84 down). The game's own icons where an entry is the
 * game's (コレクション, ショップ: their labels drawn in); the SubMenu's mini icons (sound, settings, a list) for the
 * site's own entries that match them, a label alone for the rest. The game's banners (lives, 活動記録, ガチャ) and the
 * entries the site doesn't have (missions, presents, circles, friends, announcements) are left out.
 */

export interface MenuEntry {
  key: string;
  /** what a screen reader and the tooltip say */
  name: string;
  /** the game's icon (its label drawn in) */
  icon?: keyof typeof ICONS;
  /** a SubMenu mini icon (72 × 72) above `label` */
  mini?: string;
  label?: string;
  /** a toggle's state, under the label */
  state?: boolean;
  danger?: boolean;
  href?: string;
  onClick?: () => void;
}

/** the site's action gradient (tailwind's bg-action-gradient: the game's #65defc→#938aff) on text */
const GRADIENT_TEXT = "bg-action-gradient bg-clip-text text-transparent";

/** the game's icons' sprite sizes (each is drawn at its own size, ContentSizeFitter) and ButtonIcon's offsets */
const ICONS = {
  ui_homemenu_collection: { w: 139, h: 120, x: 2 },
  ui_homemenu_shopicon: { w: 112, h: 107, x: 4.5 },
};

const COLS = [125, 363, 601, 839];

// HomeMenu.PlayOpenAnimation / PlayCloseAnimation's DOTween eases, sampled into CSS linear() (the home-game-menu branch's
// port, src/home/GameHome.tsx there); older browsers get a close bezier
const linearOk = typeof CSS !== "undefined" && CSS.supports("animation-timing-function", "linear(0, 1)");
const sampled = (f: (t: number) => number, fallback: string) =>
  linearOk ? `linear(${Array.from({ length: 21 }, (_, i) => f(i / 20).toFixed(4)).join(", ")})` : fallback;
const OUT_CIRC = sampled((t) => Math.sqrt(1 - (t - 1) ** 2), "cubic-bezier(0, 0.55, 0.45, 1)");
const OUT_QUART = sampled((t) => 1 - (1 - t) ** 4, "cubic-bezier(0.25, 1, 0.5, 1)");
const IN_CUBIC = sampled((t) => t ** 3, "cubic-bezier(0.32, 0, 0.67, 0)");

/** FooterMenuBtn_In (60 fps, 1/3 s): the MENU button's two lines meet and turn ±45° into a cross. Each channel is the
 * clip's cubic segments, [start, c3, c2, c1, c0] in the segment's own time; Unity's rotation is anticlockwise, y up. */
type Seg = [number, number, number, number, number];
const LINES_IN = {
  1: { rot: [[0, -3727.55, 1497.316, 29.713, 0], [10 / 60, 2361.264, -1137.02, 218.19, 29.287]] as Seg[], y: [[0, 474.255, -213.488, -17.532, 12]] as Seg[] },
  2: { rot: [[0, 3388.029, -1397.054, -40.099, 0], [10 / 60, -2794.278, 1259.382, -223.448, -29.805]] as Seg[], y: [[0, -810, 405, 0, -15]] as Seg[] },
};
const CLIP_S = 1 / 3;
function evalCurve(segs: Seg[], t: number): number {
  let s = segs[0];
  for (const seg of segs) if (t >= seg[0]) s = seg;
  const x = t - s[0];
  return ((s[1] * x + s[2]) * x + s[3]) * x + s[4];
}
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const CELL = 168;
const ROW = 228;
const PANEL_W = 964;
const WIDGET_H = 218;
const FOOTER_H = 150;
/** HomeMenu._panelHeight: the window's bottom 160 units up, on the footer */
const PANEL_Y = 160;

export function GameMenu({ t, stats, entries, note, homeHref, onClose }: {
  t: Strings;
  stats: { label: string; value: string }[];
  entries: MenuEntry[];
  /** a line under the grid (the site's own explanations, which a touch screen's tooltips can't show) */
  note?: string;
  homeHref: string;
  onClose: () => void;
}) {
  const u = useCanvasUnit();
  const [closing, setClosing] = useState(false);
  const close = () => setClosing(true);
  useEscape(close, !closing);
  const bgRef = useRef<HTMLDivElement>(null);
  const fadeRef = useRef<HTMLDivElement>(null);
  const flyRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<(HTMLImageElement | null)[]>([]);
  const firstRef = useRef<HTMLDivElement>(null);
  const rows = Math.ceil(entries.length / 4);
  const noteH = note ? 70 : 0;
  const iconsH = 84 + (rows - 1) * ROW + CELL / 2 + 48 + noteH;
  const panelH = 41 + WIDGET_H + 60 + iconsH;
  const column: CSSProperties = { width: 1080 * u, translate: "calc(var(--gacha-popup-x, 50vw) - 50vw) 0" };
  // open: from below the screen, 20% wide and 80% tall at 10% opacity, up onto the footer in 0.3 s, the dimming in
  // 0.3 s, and the MENU lines crossing; close: down off the screen, narrowing to 40% and fading in 0.3 s, then gone
  // (a layout effect: the start keyframe is on before the first paint, so the window doesn't flash open for a frame)
  useLayoutEffect(() => {
    const [bg, fade, fly] = [bgRef.current, fadeRef.current, flyRef.current];
    if (!bg || !fade || !fly) return;
    const d = reducedMotion() ? 0 : 300;
    const hidden = `translateY(${panelH * u}px)`;
    if (!closing) {
      bg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: d, easing: OUT_CIRC, fill: "both" });
      fade.animate([{ opacity: 0.1 }, { opacity: 1 }], { duration: d ? 200 : 0, easing: OUT_QUART, fill: "both" });
      fly.animate([{ transform: `${hidden} scale(0.2, 0.8)` }, { transform: "none" }], { duration: d, easing: OUT_QUART, fill: "both" });
      // focus into the dialog (its first cell), as the gacha's other popups do
      firstRef.current?.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true });
      lineRefs.current.forEach((el, i) => {
        if (!el) return;
        const c = LINES_IN[(i + 1) as 1 | 2];
        el.animate(
          Array.from({ length: 21 }, (_, k) => {
            const t = (k / 20) * CLIP_S;
            return { transform: `translateY(${-evalCurve(c.y, t) * u}px) rotate(${-evalCurve(c.rot, t)}deg)` };
          }),
          { duration: d ? CLIP_S * 1000 : 0, fill: "both" },
        );
      });
      return;
    }
    bg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: d, easing: IN_CUBIC, fill: "both" });
    fade.animate([{ opacity: 1 }, { opacity: 0 }], { duration: d, easing: IN_CUBIC, fill: "both" });
    const out = fly.animate([{ transform: "none" }, { transform: `${hidden} scale(0.4, 1)` }], { duration: d, easing: IN_CUBIC, fill: "both" });
    out.onfinish = onClose;
    return () => void (out.onfinish = null);
    // the open animation plays once, on mount; panelH and u only move it while it's open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing]);
  return (
    <div className="absolute inset-0 z-30 flex justify-center" onClick={close}>
      {/* HomeMenuBG: the screen behind, blurred and dimmed (the game shows a blurred capture under its 30%-white window) */}
      <div ref={bgRef} className="absolute inset-0 bg-black/35" style={{ backdropFilter: `blur(${Math.max(6, 28 * u)}px)`, WebkitBackdropFilter: `blur(${Math.max(6, 28 * u)}px)` }} />
      <div role="dialog" aria-modal="true" aria-label={t.menu} className="relative h-full" style={column}>
        {/* HomeMenuPanel: the window, its bottom at _panelHeight 160 */}
        <div ref={fadeRef} className="absolute" onClick={(e) => e.stopPropagation()} style={{ left: ((1080 - PANEL_W) / 2) * u, bottom: `calc(${PANEL_Y * u}px + env(safe-area-inset-bottom))`, width: PANEL_W * u, height: panelH * u }}>
          <div ref={flyRef} className="absolute inset-0">
          <div className="absolute inset-0" style={sliced(u, "ui_homemenu_contentwindow_kado60", 80, 80, 80, 80)} />
          {/* GameWidget: the site's tallies */}
          {/* (ui_homemenu_gamewidget_kado60 is a 180 px disc sliced 90 all round, white at 70%: drawn as the rounded box it
              makes, which CSS can't stretch from a sprite with no middle) */}
          <div className="absolute flex items-center justify-around" style={{ ...rect(u, (PANEL_W - 882) / 2, 41, 882, WIDGET_H), background: "rgba(255, 255, 255, 0.7)", borderRadius: 90 * u }}>
            {stats.map((s) => (
              <div key={s.label} className="flex flex-col items-center" style={{ gap: 8 * u }}>
                <span style={{ ...JP, fontSize: 28 * u, lineHeight: 1 }}>{s.label}</span>
                <span className={GRADIENT_TEXT} style={{ ...NUM, color: undefined, fontSize: 56 * u, lineHeight: 1 }}>{s.value}</span>
              </div>
            ))}
          </div>
          {/* Icons */}
          <div ref={firstRef} className="absolute" style={rect(u, 0, 41 + WIDGET_H + 60, PANEL_W, iconsH)}>
            {entries.map((e, i) => (
              <MenuCell key={e.key} u={u} e={e} x={COLS[i % 4]} y={84 + Math.floor(i / 4) * ROW} t={t} />
            ))}
            {note && (
              <p className="absolute text-center" style={{ ...JP, left: 60 * u, right: 60 * u, bottom: 36 * u, fontSize: 22 * u, lineHeight: 1.35 }}>
                {note}
              </p>
            )}
          </div>
          </div>
        </div>
        {/* CommonFooter: 戻る, the MENU lines crossed (the menu is open: closing it), ホーム */}
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-around" onClick={(e) => e.stopPropagation()} style={{ height: `calc(${FOOTER_H * u}px + env(safe-area-inset-bottom))`, paddingBottom: "env(safe-area-inset-bottom)", ...sliced(u, "ui_footer_bg", 60, 80, 60, 0) }}>
          <FooterButton u={u} label={t.menuBack} onClick={close}>
            <img src={ui("ui_footer_returnbtn")} alt="" style={{ width: 84 * u, height: 61 * u }} />
          </FooterButton>
          <FooterButton u={u} label={t.close} onClick={close}>
            {/* ui_footer_menubtn: Line1 and Line2 (100 × 6), crossed by FooterMenuBtn_In */}
            <span className="relative block" style={{ width: 100 * u, height: 100 * u }}>
              {[45, -45].map((r, i) => (
                <img
                  key={r}
                  ref={(el) => void (lineRefs.current[i] = el)}
                  src={ui("ui_footer_menubtn_line")}
                  alt=""
                  className="absolute left-0"
                  style={{ top: 47 * u, width: 100 * u, height: 6 * u, transform: `rotate(${r}deg)` }}
                />
              ))}
            </span>
          </FooterButton>
          <a href={homeHref} aria-label={t.menuHome} title={t.menuHome} className={`flex items-center justify-center ${FOCUS}`} style={{ width: 280 * u, height: 112 * u }}>
            <img src={ui("ui_footer_homebtn")} alt="" style={{ width: 78 * u, height: 73 * u }} />
          </a>
        </div>
      </div>
    </div>
  );
}

function FooterButton({ u, label, onClick, children }: { u: number; label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={`flex items-center justify-center ${FOCUS}`} style={{ width: 280 * u, height: 112 * u }}>
      {children}
    </button>
  );
}

/** One of HomeMenuCommonIcons' buttons: ButtonBase (168 × 168, white, radius 40) over ButtonShadow, its icon centred. */
function MenuCell({ u, e, x, y, t }: { u: number; e: MenuEntry; x: number; y: number; t: Strings }) {
  const style: CSSProperties = {
    ...rect(u, x - CELL / 2, y - CELL / 2, CELL, CELL),
    borderRadius: 40 * u,
    background: "#fff",
    boxShadow: `0 ${4 * u}px ${16 * u}px rgba(0, 0, 0, 0.12)`,
  };
  const off = e.state === false;
  const body = (
    <>
      {e.icon && <img src={ui(e.icon)} alt="" className="max-w-none" style={{ width: ICONS[e.icon].w * u, height: ICONS[e.icon].h * u, translate: `${ICONS[e.icon].x * u}px 0` }} />}
      {e.mini && <img src={ui(e.mini)} alt="" style={{ width: 72 * u, height: 72 * u, opacity: off ? 0.4 : 1 }} />}
      {/* the gradient paints only the span's box, so it's padded down past the descenders (English's g) and the padding
          taken back out of the layout */}
      {e.label && (
        <span className={`block whitespace-nowrap text-center ${e.danger ? "" : GRADIENT_TEXT}`} style={{ ...JP, color: e.danger ? "#ff6b8a" : undefined, fontSize: fit(e.label, 28, 16, 144) * u, lineHeight: 1.15, padding: "0.15em 0", marginTop: `calc(${e.mini ? 6 * u : 0}px - 0.15em)`, marginBottom: "-0.15em" }}>
          {e.label}
        </span>
      )}
      {e.state !== undefined && <span style={{ ...NUM, color: off ? "#9aa5ad" : INK, fontSize: 20 * u, lineHeight: 1, marginTop: 4 * u }}>{e.state ? t.menuOn : t.menuOff}</span>}
    </>
  );
  const cls = `absolute flex flex-col items-center justify-center transition active:scale-95 hover:brightness-[0.97] ${FOCUS}`;
  if (e.href) {
    return (
      <a href={e.href} className={cls} style={style} aria-label={e.name} title={e.name}>
        {body}
      </a>
    );
  }
  return (
    <button type="button" onClick={e.onClick} className={cls} style={style} aria-label={e.name} title={e.name} aria-pressed={e.state}>
      {body}
    </button>
  );
}
