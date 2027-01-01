import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { assetUrl } from "../../../remoteAssets";
import type { MinigameKeys } from "../frameParts";
import type { Part } from "./hudStore";

/**
 * The minigames' HUD parts (a port of the Unity walk's HudKit.cs), after the game's rhythm-game HUD and result screen
 * (the user's pick for the Unity walk, 2026-12-25): its sprites (the bucket's live/campus-hud/, scripts/make_campus_hud.py),
 * its colours (the plum pill with the pink ring, the dark bar track, the score gradient, the rank colours) and its face,
 * FOT-RODIN Pro B and EB, which isn't a web font: Noto Sans JP 700 and 800 stand in (D6 of hasu-campus's port plan), white
 * with a coloured outline as its TextMeshPro materials draw it. The game has no keyboard prompts (it's a touch game): a
 * key cap is its glossy square button with the key on it, and on a touch screen each key is a button.
 *
 * Sizes are the Unity HUD's reference pixels (1920 × 1080), times `--u` (MinigameHud sets it). A sprite that isn't
 * served (the manifest lacks it) is drawn as the Unity walk drew it without Local/hud/: in words and colours.
 */

export const C = {
  plum: "rgb(77 49 63 / 0.7)", pink: "#ff3a99", cyan: "#1debc7", blue: "#0084ff", orange: "#ff574c", teal: "#00bdb6",
  shadow: "#2a1a24", trackOut: "#4e444b", trackIn: "#191418", scoreFrom: "#47f4f2", scoreTo: "#df5dfb",
  panelLight: "rgb(246 246 246 / 0.92)", grey: "#696365", lilac: "#9b91ae", rule: "#d9d6dc",
};
/** The result screen's rank colours (the rank hexagon's fill). */
export const RANK_COLOURS: Record<string, string> = { S: "#b193cb", A: "#fd5b91", B: "#1ec4a7", C: "#36d7e1", D: "#8596d0" };

/** A length in the HUD's reference pixels. */
export const u = (n: number) => `calc(${n} * var(--u) * 1px)`;

// ---------------------------------------------------------------- sprites

/** A sprite's full rect and its nine-slice border: [width, height, left, bottom, right, top] (px). */
export type SpriteInfo = [number, number, number, number, number, number];
export type Sprites = Record<string, SpriteInfo>;

const SpritesContext = createContext<Sprites>({});
export const SpritesProvider = SpritesContext.Provider;
export const useSprites = () => useContext(SpritesContext);

export const spriteUrl = (name: string) => assetUrl(`/assets/live/campus-hud/${name}.webp`);

let manifest: Promise<Sprites> | null = null;

/** The served sprites (live/campus-hud/hud.json), loaded once; none where it isn't served. */
export function useHudSprites(): Sprites {
  const [sprites, setSprites] = useState<Sprites>({});
  useEffect(() => {
    let live = true;
    manifest ??= fetch(assetUrl("/assets/live/campus-hud/hud.json"))
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status}`);
        return r.json() as Promise<Sprites>;
      })
      .catch(() => {
        manifest = null; // (asked again by the next HUD: a dropped request on a phone's link isn't for good)
        return {};
      });
    void manifest.then((m) => live && setSprites(m));
    return () => {
      live = false;
    };
  }, []);
  return sprites;
}

// ---------------------------------------------------------------- text

const FACE = '"Noto Sans JP", "Hiragino Sans", sans-serif';

/**
 * The HUD's text: Rodin's stand-in, white or in its ink, with an outline outside it as the game's TextMeshPro materials
 * draw theirs. A stroke straddles the glyph's edge and thins the face, so an outlined one is the text twice: the stroked
 * copy (in the layout) and the face laid over it, whole.
 */
export function HudText({ text, size, outline, heavy = false, ink = "#fff", style }: {
  text: string; size: number; outline?: string; heavy?: boolean; ink?: string; style?: CSSProperties;
}) {
  const base: CSSProperties = {
    fontFamily: FACE, fontWeight: heavy ? 800 : 700, fontSize: u(size), lineHeight: 1.2, whiteSpace: "nowrap", color: ink,
  };
  if (!outline) return <span style={{ ...base, ...style }}>{text}</span>;
  return (
    <span style={{ ...base, position: "relative", display: "inline-block", ...style }}>
      {/* (20% of its size across the glyph's edge, so 10% shows outside the face) */}
      <span aria-hidden style={{ color: outline, WebkitTextStroke: `max(2px, ${u(size * 0.2)}) ${outline}` }}>{text}</span>
      <span style={{ position: "absolute", inset: 0 }}>{text}</span>
    </span>
  );
}

// ---------------------------------------------------------------- pictures

/** A sprite at a height (its width by its aspect), tinted (drawn as a mask in the colour) or not; null if it isn't served. */
export function Sprite({ name, height, tint, style, children }: {
  name: string; height: number; tint?: string; style?: CSSProperties; children?: ReactNode;
}) {
  const info = useSprites()[name];
  if (!info) return null;
  const url = `url("${spriteUrl(name)}")`;
  const box: CSSProperties = {
    position: "relative", flexShrink: 0, height: u(height), width: u((height * info[0]) / info[1]),
    display: "flex", alignItems: "center", justifyContent: "center",
  };
  if (!tint) return <div style={{ ...box, background: `${url} center / contain no-repeat`, ...style }}>{children}</div>;
  return (
    <div style={{ ...box, ...style }}>
      <div style={{ position: "absolute", inset: 0, background: tint, WebkitMask: `${url} center / contain no-repeat`, mask: `${url} center / contain no-repeat` }} />
      {children}
    </div>
  );
}

/** The rhythm HUD's pill: a fill and a ring (the plum with the pink ring by default), a row inside. */
export function Pill({ fill = C.plum, ring = C.pink, height = 58, style, children }: {
  fill?: string; ring?: string; height?: number; style?: CSSProperties; children?: ReactNode;
}) {
  return (
    <div style={{
      display: "flex", alignItems: "center", height: u(height), padding: `0 ${u(height * 0.4)}`, background: fill,
      borderRadius: u(height / 2), border: `${u(3)} solid ${ring}`, boxSizing: "border-box", ...style,
    }}>
      {children}
    </div>
  );
}

/** The KeyboardEvent.code a key cap's label presses. */
export const KEY_CODES: Record<string, string> = { Space: "Space", Esc: "Escape", Enter: "Enter", A: "KeyA", D: "KeyD", W: "KeyW", S: "KeyS", E: "KeyE" };

/** What a tap on a key's control does: press its key while the finger's down (holding Space to pour), or an act of its own. */
interface Tap {
  keys?: MinigameKeys | null;
  onTap?: () => void;
}

/**
 * Pointer handlers: a key pressed while a finger or the mouse's main button is down on the control (and lifted however
 * that ends), or an act of its own on a click (a tap that ends on the control: Leave can be slid off, as a button is).
 */
function tapHandlers(code: string, { keys, onTap }: Tap) {
  if (onTap) {
    return {
      onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
      onClick: (e: React.MouseEvent) => {
        e.stopPropagation();
        onTap();
      },
    };
  }
  if (!keys) return {};
  const lift = () => keys.release(code);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      keys.press(code);
    },
    onPointerUp: lift,
    onPointerCancel: lift,
    onLostPointerCapture: lift,
  };
}

/**
 * A key cap: the game's glossy square button (ui_sukusute_btn_02_blue, nine-sliced by its sprite's border: 28 left,
 * right and top, 40 bottom, the darker base under its raised face), with the key on it in Rodin EB (HudKit.KeyCap). Given
 * the game's keys, a click on it presses its key. (The walk's hud/KeyCap.tsx draws the same button from gacha/ui/, which
 * the bucket hasn't got: 2026-12-30.)
 */
export function KeyCap({ k, height = 40, pulse = false, ...tap }: { k: string; height?: number; pulse?: boolean } & Tap) {
  const info = useSprites().ui_sukusute_btn_02_blue;
  const tappable = !!(tap.keys || tap.onTap);
  const box: CSSProperties = {
    display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0, boxSizing: "border-box",
    height: u(height), minWidth: u(height), pointerEvents: tappable ? "auto" : "none", touchAction: "none", userSelect: "none",
    animation: pulse ? "hud-pulse 0.333s ease-in-out infinite alternate" : undefined,
  };
  if (info) {
    // its border scaled with the cap; the key inside the button's inner ring, on its raised face (its top 59 of 72 px)
    const [, h, l, b, r, t] = info;
    const k2 = height / h;
    Object.assign(box, {
      border: "0 solid transparent",
      borderImageSource: `url("${spriteUrl("ui_sukusute_btn_02_blue")}")`,
      borderImageSlice: `${t} ${r} ${b} ${l} fill`,
      borderImageWidth: `${u(t * k2)} ${u(r * k2)} ${u(b * k2)} ${u(l * k2)}`,
      padding: `0 ${u(height * 0.36)} ${u(height * 0.16)}`,
    } satisfies CSSProperties);
  } else Object.assign(box, { background: C.blue, borderRadius: u(height * 0.25), padding: `0 ${u(height * 0.36)}` });
  return (
    <span role={tappable ? "button" : undefined} aria-label={tappable ? k : undefined} style={box} {...tapHandlers(KEY_CODES[k] ?? k, tap)}>
      <HudText text={k} size={height * 0.38} outline={info ? undefined : C.blue} heavy ink={info ? C.blue : "#fff"} />
    </span>
  );
}

/** A key's button on a touch screen, which has no keys (the walk draws no caps there): a white pill with its words. */
function TouchKey({ label, height, code, pulse, ...tap }: { label: string; height: number; code: string; pulse?: boolean } & Tap) {
  return (
    <span role="button" {...tapHandlers(code, tap)} style={{
      display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", flexShrink: 0,
      minHeight: `max(44px, ${u(height)})`, minWidth: `max(44px, ${u(height)})`, padding: `0 max(14px, ${u(height * 0.45)})`,
      background: "#fff", border: `${u(3)} solid ${C.rule}`, borderRadius: 999, pointerEvents: "auto", touchAction: "none",
      userSelect: "none", WebkitUserSelect: "none", animation: pulse ? "hud-pulse 0.333s ease-in-out infinite alternate" : undefined,
    }}>
      <HudText text={label} size={height * 0.42} ink={C.grey} style={{ fontSize: `max(15px, ${u(height * 0.42)})` }} />
    </span>
  );
}

/** A turn's two keys as arrows on a touch screen. */
const ARROWS: Record<string, string> = { A: "‹", D: "›", ArrowLeft: "‹", ArrowRight: "›" };

/**
 * A prompt: key caps and Rodin words (white, a dark outline), glyph first as written; a click on a cap presses its key.
 * On a touch screen each key is a button instead, carrying the words after it ("Hold [Space] Pour": Hold, then a Pour
 * button to hold; "[A] [D] Guest": ‹ › and Guest), so every key has a tap. `tap` gives a key an act of its own (Esc's
 * Leave) in place of pressing it.
 */
export function Prompt({ parts, size, keys, tap, touch = false }: {
  parts: Part[]; size: number; keys?: MinigameKeys | null; tap?: Record<string, () => void>; touch?: boolean;
}) {
  const bits: ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if ("key" in p) {
      const act = tap?.[p.key] ? { onTap: tap[p.key] } : { keys };
      if (!touch) {
        bits.push(<KeyCap key={i} k={p.key} height={size * 1.6} pulse={p.pulse} {...act} />);
        continue;
      }
      // the key's words: those after it, up to the next key or gap, unless another key comes first (a turn's pair)
      const next = parts[i + 1];
      const label = ARROWS[p.key] ?? (next && "words" in next ? next.words : p.key);
      if (!ARROWS[p.key] && next && "words" in next) i++;
      bits.push(<TouchKey key={i} label={label} height={size * 2.2} code={KEY_CODES[p.key] ?? p.key} pulse={p.pulse} {...act} />);
    } else if ("words" in p) bits.push(<HudText key={i} text={p.words} size={size} outline={C.shadow} />);
    else bits.push(<span key={i} style={{ width: u(size) }} />);
  }
  return <div style={{ display: "flex", alignItems: "center", gap: u(size * 0.5), flexWrap: "wrap", justifyContent: "center" }}>{bits}</div>;
}

/** A number in the game's digit sprites: "score" (pink; a comma for ',') or "combo" (cyan); Rodin in their colour without them. */
export function Digits({ kind, value, height }: { kind: "score" | "combo"; value: string; height: number }) {
  const sprites = useSprites();
  return (
    <div style={{ display: "flex", alignItems: "center" }}>
      {[...value].map((ch, i) => {
        const name = ch === "," ? `ui_sc2_ingame_num_${kind}_10` : /\d/.test(ch) ? `ui_sc2_ingame_num_${kind}_${ch}` : null;
        if (!name) return null;
        if (!sprites[name]) return <HudText key={i} text={ch} size={height * 0.9} outline={kind === "combo" ? C.teal : C.pink} heavy />;
        return <Sprite key={i} name={name} height={ch === "," ? height * 0.9 : height} style={{ marginLeft: u(-height * 0.06) }} />;
      })}
    </div>
  );
}

/**
 * The rhythm HUD's bar: the dark track, and in it a zone in the score gradient (a band round it the same, dimmed), a
 * fill from the bottom (or the left, lying down) in the gradient (or one of its own, `fillFrom` to `fillTo`) or a colour
 * of its own, narrower (faint past `fadeAbove`), a white marker, and a cap at the far end in a warning colour. Shares are
 * 0-1 from the start; -1 leaves a part out.
 */
export function Bar({ vertical = true, width, height, zoneCentre = -1, zoneWidth = 0, bandCentre = -1, bandWidth = 0, fill = -1, fadeAbove = -1, marker = -1, fillColour, fillFrom, fillTo, cap }: {
  vertical?: boolean; width: number; height: number; zoneCentre?: number; zoneWidth?: number; bandCentre?: number; bandWidth?: number;
  fill?: number; fadeAbove?: number; marker?: number; fillColour?: string; fillFrom?: string; fillTo?: string; cap?: string;
}) {
  const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
  const dir = vertical ? "to top" : "to right";
  /** A span from a to b along the bar (narrowed across it by `narrow` px of the reference). */
  const span = (a: number, b: number, background: string, narrow = 2, opacity = 1): CSSProperties => {
    a = clamp01(a);
    b = clamp01(b);
    const along = vertical ? { bottom: `${a * 100}%`, height: `${(b - a) * 100}%`, left: u(narrow), right: u(narrow) } : { left: `${a * 100}%`, width: `${(b - a) * 100}%`, top: u(narrow), bottom: u(narrow) };
    return { position: "absolute", ...along, background, opacity };
  };
  const grad = (from: string, to: string) => `linear-gradient(${dir}, ${from}, ${to})`;
  const narrowFill = fillColour ? Math.min(width, height) * 0.3 : 2;
  const solid = fadeAbove >= 0 ? Math.min(fill, fadeAbove) : fill;
  const fillBg = fillColour ?? grad(fillFrom ?? C.scoreFrom, fillTo ?? C.scoreTo);
  return (
    <div style={{ position: "relative", width: u(width), height: u(height), flexShrink: 0, borderRadius: u(Math.min(width, height) / 2), background: C.trackOut }}>
      <div style={{ position: "absolute", inset: u(4), borderRadius: u(Math.min(width, height) / 2), background: C.trackIn, overflow: "hidden" }}>
        {cap && <div style={span(0.96, 1, cap)} />}
        {bandCentre >= 0 && <div style={span(bandCentre - bandWidth / 2, bandCentre + bandWidth / 2, grad(C.scoreFrom, C.scoreTo), 2, 0.35)} />}
        {zoneCentre >= 0 && <div style={span(zoneCentre - zoneWidth / 2, zoneCentre + zoneWidth / 2, grad(C.scoreFrom, C.scoreTo))} />}
        {fill > 0 && <div style={span(0, solid, fillBg, narrowFill)} />}
        {fill > solid && <div style={span(solid, fill, fillBg, narrowFill, 0.08)} />}
      </div>
      {marker >= 0 && (
        <div style={{
          position: "absolute", background: "#fff", borderRadius: u(3),
          ...(vertical
            ? { left: u(-6), right: u(-6), height: u(6), bottom: `calc(${u(4)} + (100% - ${u(8)}) * ${clamp01(marker)} - ${u(3)})` }
            : { top: u(-6), bottom: u(-6), width: u(6), left: `calc(${u(4)} + (100% - ${u(8)}) * ${clamp01(marker)} - ${u(3)})` }),
        }} />
      )}
    </div>
  );
}

/**
 * The rhythm HUD's ring gauge: its dark base (ui_sc2_ingame_gage_base_02, 94 px) with the ring on it (the blue AP ring
 * ui_sc2_ingame_gage_ap or the orange voltage ring ui_sc2_ingame_gage_voltage, 90 px: its band 16 px wide, 29 to 45 px
 * out), the part not yet filled painted over in the base's own dark (#191418), so it fills clockwise from the top.
 * Without the sprites, the ring in the gauge's colour on the dark.
 */
export function RingGauge({ size, fraction, ring = "ui_sc2_ingame_gage_ap" }: { size: number; fraction: number; ring?: string }) {
  const sprites = useSprites();
  const f = Math.max(0, Math.min(1, fraction));
  const drawn = !!(sprites.ui_sc2_ingame_gage_base_02 && sprites[ring]);
  // in the ring's 90-px frame: the band's middle 37 px out, 17 px across (its 16 and a pixel over its soft edges)
  const r = 37, c = 2 * Math.PI * r;
  return (
    <div style={{ position: "relative", width: u(size), height: u(size), flexShrink: 0, background: drawn ? `url("${spriteUrl("ui_sc2_ingame_gage_base_02")}") center / contain no-repeat` : undefined }}>
      <div style={{ position: "absolute", inset: u((size * 2) / 94), background: drawn ? `url("${spriteUrl(ring)}") center / contain no-repeat` : undefined }}>
        <svg viewBox="0 0 90 90" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}>
          {!drawn && <circle cx={45} cy={45} r={r} fill="none" stroke={C.trackIn} strokeWidth={22} />}
          {!drawn && <circle cx={45} cy={45} r={r} fill="none" stroke={ring.endsWith("voltage") ? C.orange : C.blue} strokeWidth={16} />}
          {f < 1 && (
            <circle cx={45} cy={45} r={r} fill="none" stroke={C.trackIn} strokeWidth={17}
              strokeDasharray={`${c * (1 - f)} ${c}`} transform={`rotate(${-90 + 360 * f} 45 45)`} />
          )}
        </svg>
      </div>
    </div>
  );
}
