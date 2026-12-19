/**
 * The calls row (mix.ts) on the karaoke canvas: one row above the lyric rows (at their place when lyrics are off), a
 * small chip naming the chant, and the row's tokens wiping in turn in the audience's colour. Shared by LiveKaraoke's
 * overlay and videoExport's burn-in, like karaokeCanvas.ts, and drawn the same way: each row is rendered once into two
 * bitmaps (unsung, sung), and a frame blits the unsung one and the sung one clipped to the wipe.
 */
import type { KaraokeMode } from "./karaoke";
import type { MixDisplay, MixTier } from "./mix";

// Noto Sans JP 600 for kana and romaji alike: live.html loads it, and the chants mix kana, Latin and 👏
const MIX_FONT = '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic", system-ui, sans-serif';
const MIX_WEIGHT = 600;
const DARK_OUTLINE = "#0b0f18";
// the game's gradient ends (#65defc → #938aff): cyan for the calls, violet for the hardcore tier (no view shows it now)
const WIPE_FILL: Record<MixTier, string> = { established: "#65defc", mainstream: "#65defc", hardcore: "#938aff" };

let fontRequested = false;

/** Fetches the row's face (and the glyphs of `text`, for Noto Sans JP's per-script slices). */
export function loadMixFonts(text?: string): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return Promise.resolve();
  return document.fonts.load(`${MIX_WEIGHT} 1em "Noto Sans JP"`, text).then(
    () => {},
    () => {},
  );
}

interface RowBitmaps {
  base: HTMLCanvasElement | OffscreenCanvas;
  sung: HTMLCanvasElement | OffscreenCanvas;
  /** Token left edges and widths, the row's width, and the bitmaps' padding, in CSS pixels at `size`. */
  xs: number[];
  widths: number[];
  total: number;
  padX: number;
  ascent: number;
  height: number;
}

const CACHE_MAX = 16;
const cache = new Map<string, RowBitmaps>();

// a row drawn before its web font arrived is drawn again in the real face
if (typeof document !== "undefined" && document.fonts) {
  document.fonts.addEventListener("loadingdone", () => cache.clear());
}

function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}

function rowBitmaps(text: string, name: string, tier: MixTier, size: number, dpr: number): RowBitmaps {
  const key = `${text}|${name}|${tier}|${size}|${dpr}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const measure = makeCanvas(1, 1).getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  const font = `${MIX_WEIGHT} ${size}px ${MIX_FONT}`;
  const chipSize = Math.max(10, Math.round(size * 0.44));
  const chipFont = `${MIX_WEIGHT} ${chipSize}px ${MIX_FONT}`;
  measure.font = font;
  const tokens = text.trim().split(/\s+/);
  const gap = measure.measureText(" ").width * 1.4;
  const widths = tokens.map((tok) => measure.measureText(tok).width);
  const xs: number[] = [];
  let x = 0;
  for (const w of widths) {
    xs.push(x);
    x += w + gap;
  }
  const total = x - gap;
  measure.font = chipFont;
  const chipW = measure.measureText(name).width + chipSize * 1.1;
  const chipH = chipSize * 1.5;

  const padX = Math.ceil(size * 0.3 + 4);
  const chipTop = Math.ceil(size * 1.12 + chipH);
  const ascent = chipTop + 4;
  const height = ascent + Math.ceil(size * 0.4 + 4);
  const width = Math.max(total, chipW) + padX * 2;
  const pxW = Math.max(1, Math.ceil(width * dpr));
  const pxH = Math.max(1, Math.ceil(height * dpr));

  const draw = (sung: boolean) => {
    const c = makeCanvas(pxW, pxH);
    const g = c.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
    g.setTransform(dpr, 0, 0, dpr, padX * dpr, ascent * dpr);
    g.textBaseline = "alphabetic";
    g.lineJoin = "round";
    if (!sung) {
      // the chip: the chant's name, above the row's left end
      g.fillStyle = "rgba(15, 23, 42, 0.82)";
      g.beginPath();
      g.roundRect(0, -chipTop, chipW, chipH, chipH / 2);
      g.fill();
      g.font = chipFont;
      g.fillStyle = WIPE_FILL[tier];
      g.fillText(name, chipSize * 0.55, -chipTop + chipH * 0.72);
    }
    // every outline before every fill, so a thick outline never covers the next token
    g.font = font;
    g.strokeStyle = sung ? "#ffffff" : DARK_OUTLINE;
    g.lineWidth = size * 0.24 + (sung ? 2 : 0);
    tokens.forEach((tok, i) => g.strokeText(tok, xs[i], 0));
    g.fillStyle = sung ? WIPE_FILL[tier] : "#ffffff";
    tokens.forEach((tok, i) => g.fillText(tok, xs[i], 0));
    return c;
  };
  const entry: RowBitmaps = { base: draw(false), sung: draw(true), xs, widths, total, padX, ascent, height };
  cache.set(key, entry);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return entry;
}

export interface MixLayout {
  /** Lyrics showing (their rows sit below the calls row). */
  lyrics: boolean;
  lift?: number;
  maxFontSize?: number;
}

/**
 * Draws the calls row at playback time `t` (logical CSS pixels, as drawKaraoke). Sizes follow drawKaraoke's: the same
 * base size, bottom padding and row pitch, so the row sits one pitch above the lyrics' top row.
 */
export function drawMix(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  d: MixDisplay | null,
  mode: Exclude<KaraokeMode, "off">,
  t: number,
  layout: MixLayout,
): void {
  if (!d || d.opacity <= 0.01 || width <= 0 || height <= 0) return;
  if (!fontRequested) {
    fontRequested = true;
    void loadMixFonts();
  }
  const minDim = Math.min(width, height);
  const lyricSize = Math.max(14, Math.min(layout.maxFontSize ?? 40, Math.round(minDim * 0.042)));
  const size = Math.round(lyricSize * 0.86);
  const bottomPad = Math.max(12, Math.round(height * 0.042)) + (layout.lift ?? 0);
  const rowPitch = mode === "kana" ? Math.round(lyricSize * 1.92) : Math.round(lyricSize * 1.48);
  const bottomBaseline = height - bottomPad - lyricSize * 0.18;
  const lyricRows = !layout.lyrics ? 0 : height >= 280 ? 2 : 1;
  const baseline = bottomBaseline - rowPitch * lyricRows - (lyricRows ? size * 0.35 : 0);
  // the caller's DPR, as drawKaraoke infers it (LiveKaraoke sets it; videoExport draws at 1)
  const tf = ctx.getTransform();
  const dpr = Math.round(Math.max(1, Math.min(2, Math.hypot(tf.a, tf.b) || 1)) * 100) / 100;

  const tier = d.tier ?? "established";
  const b = rowBitmaps(mode === "romaji" ? d.row.romaji : d.row.ja, mode === "romaji" ? d.nameEn : d.nameJa, tier, size, dpr);
  const fit = Math.min(1, (width * 0.9) / Math.max(1, b.total));
  const w = b.base.width / dpr;
  const h = b.base.height / dpr;

  ctx.save();
  ctx.globalAlpha = d.opacity;
  ctx.translate(width / 2, baseline);
  ctx.scale(fit, fit);
  ctx.translate(-b.total / 2, 0);
  ctx.drawImage(b.base, -b.padX, -b.ascent, w, h);
  if (d.kind === "chant" || d.kind === "leadIn") {
    // the token being shouted fills across its own time (its beats when the chant is counted), along the wipe path
    const n = b.widths.length;
    const path: [number, number][] = d.path ?? [[d.start, 0], [d.end, n]];
    let pos = 0;
    if (t >= path[path.length - 1][0]) pos = n;
    else if (t > path[0][0]) {
      let k = 0;
      while (t >= path[k + 1][0]) k++;
      const [t0, p0] = path[k];
      const [t1, p1] = path[k + 1];
      pos = p0 + (p1 - p0) * ((t - t0) / (t1 - t0));
    }
    const i = Math.min(n - 1, Math.floor(pos));
    const wipeX = pos >= n ? b.total + b.padX : pos <= 0 ? 0 : b.xs[i] + b.widths[i] * (pos - i);
    if (wipeX > 0) {
      ctx.beginPath();
      ctx.rect(-b.padX, -b.ascent, wipeX + b.padX, h);
      ctx.clip();
      ctx.drawImage(b.sung, -b.padX, -b.ascent, w, h);
    }
  }
  ctx.restore();
}
