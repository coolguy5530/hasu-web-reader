import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { assetUrl } from "../remoteAssets";
import { hideCardHover } from "./CardViewer";

/**
 * The game's white TPopup and its parts (docs/gacha.md, "The exchange"), for the exchange popups (GameExchange.tsx) and
 * the pull's confirm (GameConfirm.tsx): in the game's canvas units (1080 × 1920; `u` is CSS px per unit) with its own
 * sprites (scripts/export_gacha_ui.py → gacha/ui/). Rects are from the popup's top left, y down.
 */

export const INK = "#5E6C75";
export const ui = (name: string) => assetUrl(`/assets/gacha/ui/${name}.webp`);
export const JP: CSSProperties = { fontFamily: '"Noto Sans JP", sans-serif', fontWeight: 500, color: INK };
export const NUM: CSSProperties = { fontFamily: "Poppins, sans-serif", fontWeight: 500, color: INK };
export const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#73A1FF]";

/** The canvas unit for a popup: the 1080 × 1920 canvas fitted to the window. */
export function useCanvasUnit(): number {
  const [u, setU] = useState(() => Math.min(innerWidth / 1080, innerHeight / 1920));
  useEffect(() => {
    const on = () => setU(Math.min(innerWidth / 1080, innerHeight / 1920));
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  return u;
}

/** A RectTransform from its parent's top left: `x`, `y`, `w`, `h` in units. */
export function rect(u: number, x: number, y: number, w: number, h: number): CSSProperties {
  return { position: "absolute", left: x * u, top: y * u, width: w * u, height: h * u };
}

/** A 9-sliced sprite (Image type 1) filling its box; `l t r b` are the sprite's borders (ui.json). */
export function sliced(u: number, name: string, l: number, t: number, r: number, b: number): CSSProperties {
  return {
    borderStyle: "solid",
    borderWidth: `${t * u}px ${r * u}px ${b * u}px ${l * u}px`,
    borderImage: `url("${ui(name)}") ${t} ${r} ${b} ${l} fill / ${t * u}px ${r * u}px ${b * u}px ${l * u}px stretch`,
  };
}

/** Unity Text's best fit, roughly: the size at which `text` fits `width` (CJK about 1 em, Latin about 0.6 em). */
export function fit(text: string, max: number, min: number, width: number): number {
  let ems = 0;
  for (const ch of text) ems += ch.charCodeAt(0) < 0x2000 ? 0.6 : 1;
  return Math.max(min, Math.min(max, width / Math.max(ems, 1)));
}

/** Centred text in a box (TMP / Text alignment middle-centre unless `align` says otherwise). */
export function Label({ style, align = "center", children }: { style: CSSProperties; align?: "left" | "center" | "right"; children: ReactNode }) {
  const justify = align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center";
  return (
    <span style={{ ...style, display: "flex", alignItems: "center", justifyContent: justify, whiteSpace: "nowrap", lineHeight: 1 }}>
      {children}
    </span>
  );
}

/**
 * A white TPopup: the dimmed screen, the popup's sprite sliced to `w × h` (ui_common_popup_l / _m: the blue title band
 * and the drop shadow are in the sprite) and its title in the band. PopupScaleAnimation (the list and reached popups;
 * the confirm has none): alpha 0 → 1 in 0.1 s and scale 0.2 → 1 in 0.2 s, DOTween Ease 12 (OutQuart; 0x45128E8, its
 * fields from the ctor's constants at 0x1AFFE60).
 */
/** The popups open now, the top one last: Escape (the game's Back, `backable`) closes only the top one. */
const open: { back: { current: () => void }; el: { current: HTMLDivElement | null } }[] = [];
function onEscape(e: KeyboardEvent) {
  const top = open[open.length - 1];
  if (e.key !== "Escape" || !top) return;
  // not while another dialog is over it (the card viewer from 詳細 closes itself)
  const dialogs = document.querySelectorAll('[role="dialog"]');
  if (dialogs[dialogs.length - 1] !== top.el.current) return;
  // before the page's own Escape (which would close the whole dialog under it)
  e.stopPropagation();
  top.back.current();
}

export function TPopup({ u, w, h, sprite, title, titleY, titleSize = 42, animate, label, onBack, onWindow, children }: {
  u: number;
  w: number;
  h: number;
  sprite: "l" | "m";
  title: string;
  /** the title's centre from the top (TextTitle in ImageTitleBackground) */
  titleY: number;
  /** its size (42 in most; the present dialogs' TitleText is 46) */
  titleSize?: number;
  animate: boolean;
  label: string;
  onBack: () => void;
  /** centred on the window even on a wide screen (over the result, which fills it) */
  onWindow?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    const entry = { back, el: ref };
    open.push(entry);
    if (open.length === 1) addEventListener("keydown", onEscape, true);
    return () => {
      open.splice(open.indexOf(entry), 1);
      if (!open.length) removeEventListener("keydown", onEscape, true);
      // a card's hover preview whose pointerleave won't come now
      hideCardHover();
    };
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    if (!animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 100 });
    el.animate([{ transform: "scale(0.2)" }, { transform: "scale(1)" }], { duration: 200, easing: "cubic-bezier(0.25, 1, 0.5, 1)" });
  }, [animate]);
  // ui_common_popup_l: 1062 × 282, borders L64 B88 R240 T136; _m: 1002 × 282, L0 B88 R0 T136 (it stretches across)
  const frame = sprite === "l" ? sliced(u, "ui_common_popup_l", 64, 136, 240, 88) : sliced(u, "ui_common_popup_m", 0, 136, 0, 88);
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60" onClick={onBack}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
        className="relative shrink-0 outline-none"
        // on a wide screen, centred on the game's frame (GachaPage's --gacha-popup-x; unset on a phone): `translate`, so
        // the open animation's transform scales it in place
        style={{ width: w * u, height: h * u, translate: onWindow ? undefined : "calc(var(--gacha-popup-x, 50vw) - 50vw) 0" }}
      >
        <div className="pointer-events-none absolute inset-0" style={{ ...frame, boxSizing: "border-box" }} />
        <Label style={{ ...JP, ...rect(u, 22, titleY - 32, w - 44, 64), color: "#fff", fontSize: titleSize * u }}>{title}</Label>
        {children}
      </div>
    </div>
  );
}

/** ui_common_btn_negative (sliced 56) or ui_common_btn_390x120_positive (simple, 428 × 158), 428 × 158 by default. */
export function BigButton({ u, x, y, w = 428, positive, disabled, onClick, children }: {
  u: number;
  x: number;
  y: number;
  w?: number;
  positive?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`transition enabled:active:scale-95 disabled:opacity-50 ${FOCUS}`}
      style={{
        ...rect(u, x, y, w, 158),
        ...(positive
          ? { background: `url("${ui("ui_common_btn_390x120_positive")}") center / 100% 100% no-repeat` }
          : { ...sliced(u, "ui_common_btn_negative", 56, 56, 56, 56), boxSizing: "border-box" }),
      }}
    >
      <Label style={{ ...JP, position: "absolute", inset: 0, color: positive ? "#fff" : "#5E6D75", fontSize: 36 * u }}>{children}</Label>
    </button>
  );
}
