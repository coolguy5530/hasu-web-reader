/**
 * The game's pre-live window, LIVE準備 (TPopupLiveStandby in resources.assets: scripts/export_stage_ui.py standby), drawn in the page:
 * its nodes laid out by their RectTransforms on the game's 1080-wide portrait canvas, as tall as the screen makes it (the window
 * stretches with it, as its anchors say), its pictures cut from the exported sheet, its words in the page's text. The parts that do
 * something (the deck, its name, the buttons) are the page's own, placed where the window has them.
 */
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FOCUS } from "../../components/readerFocus";
import { assetUrl } from "../../remoteAssets";
import type { ScreenJson, TextDef } from "../view/ui/data";
import { RODIN_FAMILY } from "../fonts";

type Json = Pick<ScreenJson, "nodes" | "sprites" | "pages" | "scripts">;
/** a node's box on the canvas: from its left and top, in the canvas's units */
export type Box = { left: number; top: number; w: number; h: number };

/** the canvas's width (CanvasScaler's reference resolution, portrait) and its least height */
export const W = 1080;
export const MIN_H = 1920;

/** the exported screens the page draws (scripts/export_stage_ui.py): LIVE準備, Grade Challenge's, Dream Live's member popup */
export type ScreenName = "standby" | "gradechallenge" | "dreamdetail";
const loads = new Map<ScreenName, Promise<{ json: Json; sheet: HTMLImageElement }>>();
const loadScreen = (name: ScreenName) => {
  let load = loads.get(name);
  if (!load) {
    load = (async () => {
      const r = await fetch(assetUrl(`/assets/live/idol-stage/ui/${name}.json`));
      if (!r.ok) throw new Error(`no ${name} screen: ${r.status}`);
      const json = (await r.json()) as Json;
      const sheet = new Image();
      sheet.crossOrigin = "anonymous";
      sheet.src = assetUrl(`/assets/live/idol-stage/ui/${json.pages[0][0]}.webp`);
      await sheet.decode();
      return { json, sheet };
    })();
    load.catch(() => loads.delete(name));
    loads.set(name, load);
  }
  return load;
};

export type Standby = {
  json: Json;
  /** each node's box, for a canvas `height` tall */
  boxes: (height: number) => Box[];
  /** the node at the end of `path` (names from it up its parents, the last the node's own): the first that matches, or the `nth` */
  find: (path: string, nth?: number) => number;
  /** a sprite as a picture of its own (its full size, its packed part where it sits) */
  picture: (name: string) => string | null;
};

/** the screen, null while it comes, or "failed"; and a retry (a failed load isn't kept, so it's fetched again) */
export function useGameScreen(name: ScreenName): [Standby | null | "failed", () => void] {
  const [s, setS] = useState<Standby | null | "failed">(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setS(null);
    loadScreen(name).then(({ json, sheet }) => live && setS(make(json, sheet)), () => live && setS("failed"));
    return () => void (live = false);
  }, [name, attempt]);
  return [s, () => setAttempt((n) => n + 1)];
}

/** what shows when a screen didn't load: a way to try again, not a dead end */
export function ScreenFailed({ text, onRetry, className = "" }: { text: string; onRetry: () => void; className?: string }) {
  return (
    <div className={`flex flex-col items-center gap-3 py-10 text-center text-sm ${className}`}>
      <p>{text}</p>
      <button type="button" onClick={onRetry} className={`h-11 rounded-md bg-surface px-4 text-fg ${FOCUS}`}>Try again</button>
    </div>
  );
}

function make(json: Json, sheet: HTMLImageElement): Standby {
  const { nodes } = json;
  const kids = new Map<number, number[]>();
  nodes.forEach((n, i) => kids.set(n.p, [...(kids.get(n.p) ?? []), i]));
  const memo = new Map<number, Box[]>();
  const boxes = (height: number) => {
    const known = memo.get(height);
    if (known) return known;
    const out: Box[] = [];
    // RectTransform: anchors on the parent's box, then the pivot at the anchored position, the size added to the anchors' span.
    // Worked from the bottom, as Unity's are, and turned to the top for the page
    const walk = (i: number, px: number, py: number, pw: number, ph: number) => {
      const r = nodes[i].r;
      let [x, y, w, h] = [px, py, pw, ph];
      // a scene's canvas has no size of its own (the screen gives it one): it's the whole canvas
      if (r && !(nodes[i].p < 0 && r.slice(0, 8).every((v) => v === 0))) {
        const [ax0, ay0, ax1, ay1, ox, oy, sw, sh, pvx, pvy] = r;
        w = (ax1 - ax0) * pw + sw;
        h = (ay1 - ay0) * ph + sh;
        x = px + ax0 * pw + (ax1 - ax0) * pw * pvx + ox - pvx * w;
        y = py + ay0 * ph + (ay1 - ay0) * ph * pvy + oy - pvy * h;
      }
      out[i] = { left: x, top: height - (y + h), w, h };
      for (const k of kids.get(i) ?? []) walk(k, x, y, w, h);
    };
    for (const k of kids.get(-1) ?? []) walk(k, 0, 0, W, height);
    // (a few heights: a window resized a lot doesn't keep them all)
    if (memo.size > 8) memo.clear();
    memo.set(height, out);
    return out;
  };
  const found = new Map<string, number>();
  const find = (path: string, nth = 0) => {
    const known = found.get(`${nth} ${path}`);
    if (known !== undefined) return known;
    const names = path.split("/");
    const matches = (k: number) => {
      for (let j = names.length - 1, at = k; j >= 0; j--, at = nodes[at].p) if (at < 0 || nodes[at].n !== names[j]) return false;
      return true;
    };
    const i = nodes.flatMap((_, k) => (matches(k) ? [k] : []))[nth] ?? -1;
    if (i < 0) throw new Error(`no ${path} in the screen`);
    found.set(`${nth} ${path}`, i);
    return i;
  };
  const cut = new Map<string, string>();
  const picture = (name: string) => {
    if (cut.has(name)) return cut.get(name)!;
    const sp = json.sprites[name];
    if (!sp) return null;
    const [x, y, w, h] = sp.xy;
    const c = document.createElement("canvas");
    [c.width, c.height] = [Math.round(sp.full[0]), Math.round(sp.full[1])];
    // the packed part where it sits in the whole picture (DataUtility.GetPadding): `off` from the whole's bottom left
    c.getContext("2d")!.drawImage(sheet, x, y, w, h, sp.off[0], sp.full[1] - sp.off[1] - h, w, h);
    const url = c.toDataURL();
    cut.set(name, url);
    return url;
  };
  return { json, boxes, find, picture };
}

/** a length on the canvas, in the page: the window's container sets --u to a canvas unit */
export const u = (n: number) => `calc(var(--u) * ${n})`;
export const at = (b: Box): CSSProperties => ({ position: "absolute", left: u(b.left), top: u(b.top), width: u(b.w), height: u(b.h) });
const rgba = (c: number[]) => `rgba(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)}, ${c[3] ?? 1})`;

/**
 * A node's Image as uGUI draws it: simple (the picture over the box, or kept to its shape), or sliced (its borders at their size, the
 * middle stretched: a CSS border image with the sprite's own borders, in canvas units by its pixels per unit and the Image's
 * multiplier), tinted by its colour where it isn't white.
 */
export function Sprite({ s, i, box, children, className = "", style }: { s: Standby; i: number; box: Box; children?: ReactNode; className?: string; style?: CSSProperties }) {
  const img = s.json.nodes[i].img;
  const sp = img?.sp ? s.json.sprites[img.sp] : null;
  const url = img?.sp ? s.picture(img.sp) : null;
  if (!img || !sp || !url) return <div className={className} style={{ ...at(box), ...style }}>{children}</div>;
  const alpha = img.c?.[3] ?? 1;
  if (img.ty === 1 && sp.b.some((b) => b > 0)) {
    const unit = 100 / sp.ppu / (img.ppu ?? 1);
    const [l, b, r, t] = sp.b;
    return (
      <div className={className} style={{
        ...at(box), ...style, opacity: alpha, borderStyle: "solid", borderColor: "transparent",
        borderImage: `url(${url}) ${t} ${r} ${b} ${l} fill / ${u(t * unit)} ${u(r * unit)} ${u(b * unit)} ${u(l * unit)}`,
      }}>{children}</div>
    );
  }
  return (
    <div className={className} style={{ ...at(box), ...style, opacity: alpha }}>
      <img src={url} alt="" draggable={false} className="pointer-events-none absolute inset-0 h-full w-full select-none" style={{ objectFit: img.pa ? "contain" : "fill" }} />
      {children}
    </div>
  );
}

/** the screens' fonts, TMP's and legacy Text's: the game's Rodin (fonts.ts), Noto Sans JP, Poppins */
const FONTS: Record<string, CSSProperties> = {
  "FOT-RODINPRO-EB SDF": { fontFamily: RODIN_FAMILY, fontWeight: 800 },
  "FOT-RODINPRO-B SDF": { fontFamily: RODIN_FAMILY, fontWeight: 700 },
  "NotoSansJP-Medium SDF": { fontFamily: "'Noto Sans JP', sans-serif", fontWeight: 500 },
  "Poppins-Regular SDF": { fontFamily: "Poppins, sans-serif", fontWeight: 400 },
};

type WordsDef = Pick<TextDef, "font" | "size" | "c" | "ha" | "va" | "auto" | "mat" | "matc">;
/**
 * A node's words: its TextMeshPro's, or a legacy Text's (UITextSetupper with ManualSetting keeps the Text's own font, size and colour):
 * its Font by name, TextAnchor 0–8 (upper, middle, lower; left, centre, right) as TMP's alignment
 */
function wordsOf(s: Standby, i: number): WordsDef | null {
  const t = s.json.nodes[i].txt;
  if (t) return t;
  const f = s.json.scripts.find((x) => x.cls === "Text" && x.n === i)?.f as { m_Color: TextDef["c"]; m_FontData: { m_Font: { x?: string } | null; m_FontSize: number; m_Alignment: number } } | undefined;
  if (!f) return null;
  const a = f.m_FontData.m_Alignment;
  return {
    font: `${(f.m_FontData.m_Font?.x ?? "").replace(/^Font:/, "")} SDF`, size: f.m_FontData.m_FontSize, c: f.m_Color,
    ha: [1, 2, 4][a % 3], va: [256, 512, 1024][Math.floor(a / 3)], auto: null, mat: null, matc: null,
  };
}

/**
 * A node's TextMeshPro words as the page's text: its font (or the stand-in), size, colour and alignment, and its material's outline
 * behind the face (about 1.3 × its width in ems, as GameLists' titles draw theirs).
 */
export function Words({ s, i, box, text, className = "", style }: { s: Standby; i: number; box: Box; text: ReactNode; className?: string; style?: CSSProperties }) {
  const t = useMemo(() => wordsOf(s, i), [s, i]);
  const ref = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);
  const measured = useRef<string | null>(null);
  // and again when a font comes (the game's Rodin is registered after the page starts)
  const [, refit] = useState(0);
  useEffect(() => {
    const on = () => ((measured.current = null), refit((n) => n + 1));
    document.fonts.addEventListener("loadingdone", on);
    return () => document.fonts.removeEventListener("loadingdone", on);
  }, []);
  // one line, shrunk until it fits, as TMP's auto size does (its min where it has one, else half the size): the boxes are the
  // Japanese's, and English runs longer. Sizes are in container units, so the ratio holds at every width: measured once the fonts are in
  // (again only when the words change: callers make `text` anew each render)
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !t || measured.current === el.textContent) return;
    measured.current = el.textContent;
    const fit = () => {
      const span = el.firstElementChild as HTMLElement;
      const was = el.style.fontSize;
      el.style.fontSize = u(t.size);
      const natural = span.offsetWidth;
      el.style.fontSize = was;
      if (natural > 0) setK(Math.max((t.auto?.[0] ?? t.size / 2) / t.size, Math.min(1, el.clientWidth / natural)));
    };
    fit();
    void document.fonts.ready.then(fit);
  });
  if (!t) return null;
  const ow = t.mat?._OutlineWidth ?? 0;
  const oc = t.matc?._OutlineColor;
  // TextAlignmentOptions: the low bits across (1 left, 2 centre, 4 right), the rest down (256 top, 512 middle, 1024 bottom)
  const across = t.ha === 1 ? "flex-start" : t.ha === 4 ? "flex-end" : "center";
  const down = t.va === 256 ? "flex-start" : t.va === 1024 ? "flex-end" : "center";
  return (
    <div ref={ref} className={`pointer-events-none flex select-none whitespace-nowrap leading-none ${className}`} style={{
      ...at(box), ...FONTS[t.font ?? ""], fontSize: u(t.size * k), color: rgba(t.c), justifyContent: across, alignItems: down,
      textAlign: t.ha === 1 ? "left" : t.ha === 4 ? "right" : "center",
      ...(ow > 0 && oc ? { paintOrder: "stroke fill", WebkitTextStroke: `${(ow * 1.3).toFixed(2)}em ${rgba(oc)}` } : {}), ...style,
    }}>
      <span>{text}</span>
    </div>
  );
}
