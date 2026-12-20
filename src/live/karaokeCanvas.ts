/**
 * Shared 2D Canvas karaoke renderer for Fes×LIVE (used by both LiveKaraoke.tsx overlay and
 * videoExport.ts offline MP4 burn-in so live playback and exported video are 100% pixel-identical).
 *
 * Uses the exact DAM / JOYSOUND / K-STAGE (utau.link/karaoke `renderer-D7T4YPRW.js`) two-bitmap
 * offscreen architecture:
 *   1. Pre-render two DPR-scaled offscreen bitmaps per line (cached by line + size + mode + dpr):
 *        - `base`   (unsung): all `#0b0f18` strokes (`0.26×` fontSize, `lineJoin: "round"`) across
 *                             the entire line first, then all `#ffffff` fills on top.
 *        - `active` (sung):   all `#ffffff` strokes (`0.26×` fontSize + 2 px so zero dark fringe
 *                             leaks through) across the entire line first, then saturated colour
 *                             fills on top.
 *   2. Each frame (60 fps): blit `base`, build one combined `ctx.clip()` path over the wiped
 *      morae/runs, and blit `active` via `ctx.drawImage()`.
 *
 * Because all strokes precede all fills on each cached bitmap, adjacent letters never overlap
 * each other's borders, and the simultaneous fill + border inversion (`white/dark -> colour/white`)
 * makes the wipe edge unmistakably readable over flashing stage lights.
 */
import { atLeast, atMost } from "./LiveSubtitles";
import { MEMBER_COLORS } from "./memberColors";
import { getMemberSymbolImage } from "./memberSymbols";
import {
  activeKaraokeState,
  formatRomajiPunct,
  moraProgress,
  runProgress,
  type KaraokeFile,
  type KaraokeLine,
  type KaraokeMode,
  type KaraokeRun,
  type KaraokeSlot,
} from "./karaoke";

const DEFAULT_JP_FONT = '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic", system-ui, sans-serif';
// Romaji in Inter, not the site's Poppins: Poppins' heavy weights close up a/e/o/n under the thick outline (the user,
// 2026-12-19; docs/ui.md). live.html loads Inter at this weight only. Noto Sans JP after it for the lyrics' ー ♡ ♪.
const KARAOKE_LATIN_FONT = 'Inter, "Noto Sans JP", system-ui, -apple-system, "Segoe UI", sans-serif';
const KARAOKE_WEIGHT = 600;
const DARK_OUTLINE = "#0b0f18";
/** Rich warm amber-gold for unit & full-group unison wipes (high contrast inside the `#ffffff` stroke). */
const UNISON_WIPE_FILL = "#f59e0b";

interface MeasuredMora {
  text: string;
  x: number;
  width: number;
  t: number;
  d: number;
}

interface MeasuredRun {
  run: KaraokeRun;
  pre: string;
  preX: number;
  preW: number;
  /** Core timed text (kanji/kana in kana mode; fallback in romaji mode if no morae). */
  baseText: string;
  baseX: number;
  baseW: number;
  /** Center-aligned furigana morae above kanji (kana mode) or inline romaji morae (romaji mode). */
  morae: MeasuredMora[];
  hasFurigana: boolean;
  post: string;
  postX: number;
  postW: number;
}

interface SingerBadge {
  cid: number;
  color: string;
}

interface MeasuredLine {
  runs: MeasuredRun[];
  badges: SingerBadge[];
  badgesWidth: number;
  totalWidth: number;
  baseSize: number;
  furiSize: number;
  /** X coordinate where text begins (after badges). */
  textStartX: number;
}

interface LineBitmapCache {
  key: string;
  layout: MeasuredLine;
  baseCanvas: HTMLCanvasElement | OffscreenCanvas;
  activeCanvas: HTMLCanvasElement | OffscreenCanvas;
  padX: number;
  ascent: number;
  descent: number;
  cssWidth: number;
  cssHeight: number;
}

const BITMAP_CACHE_MAX = 24;
const bitmapCache = new Map<string, LineBitmapCache>();
const lineIds = new WeakMap<KaraokeLine, number>();
let nextLineId = 1;

function getLineId(line: KaraokeLine): number {
  let id = lineIds.get(line);
  if (id === undefined) {
    id = nextLineId++;
    lineIds.set(line, id);
  }
  return id;
}

function makeOffscreen(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}

const fontsRequested = new Set<KaraokeMode>();
const fontListeners = new Set<() => void>();

// The lines draw in faces nothing in the page's DOM uses (Inter 600, Noto Sans JP 600), so the browser only fetches
// them when asked: the first lines can draw before they arrive, in a fallback. Ask for a mode's face with its first
// draw, and whenever a web font finishes loading drop the cached bitmaps and tell the listeners (LiveKaraoke repaints,
// even paused), so those lines are drawn again in the real face.
if (typeof document !== "undefined" && document.fonts) {
  document.fonts.addEventListener("loadingdone", () => {
    bitmapCache.clear();
    for (const l of fontListeners) l();
  });
}

/** Calls `listener` after a web font finishes loading and the cached lines are dropped. -> unsubscribe */
export function onKaraokeFontsLoaded(listener: () => void): () => void {
  fontListeners.add(listener);
  return () => fontListeners.delete(listener);
}

/** Fetches the face `mode` draws in (and the glyphs of `text`, for Noto Sans JP's per-script slices). */
export function loadKaraokeFonts(mode: Exclude<KaraokeMode, "off">, text?: string): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return Promise.resolve();
  const face = mode === "kana" ? '"Noto Sans JP"' : "Inter";
  return document.fonts.load(`${KARAOKE_WEIGHT} 1em ${face}`, text).then(
    () => {},
    () => {},
  );
}

function resolveFonts(mode: Exclude<KaraokeMode, "off">): { baseFont: string; furiFont: string } {
  if (!fontsRequested.has(mode)) {
    fontsRequested.add(mode);
    void loadKaraokeFonts(mode);
  }
  const baseFont = mode === "kana" ? DEFAULT_JP_FONT : KARAOKE_LATIN_FONT;
  return { baseFont, furiFont: DEFAULT_JP_FONT };
}

function singerBadges(line: KaraokeLine): SingerBadge[] {
  if (line.c.length === 0) return [];
  const out: SingerBadge[] = [];
  for (const cid of line.c) {
    const hex = MEMBER_COLORS[cid];
    if (hex) out.push({ cid, color: hex });
  }
  return out;
}

/**
 * Rich, saturated wipe fill colour designed to sit inside K-STAGE's pure `#ffffff` stroke:
 * deep enough to contrast sharply against the white rim (clamping pale yellow/ice-blue down to
 * luminance <= 0.55) while keeping dark crimson luminous enough to read vividly (>= 0.20).
 */
function fillColorFor(singers: number[]): string {
  if (singers.length === 1) {
    const hex = MEMBER_COLORS[singers[0]];
    if (hex) return atMost(atLeast(hex, 0.2), 0.55);
  }
  return UNISON_WIPE_FILL;
}

function measureLine(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  line: KaraokeLine,
  mode: Exclude<KaraokeMode, "off">,
  baseSize: number,
  fonts: { baseFont: string; furiFont: string },
): MeasuredLine {
  const furiSize = Math.max(9, Math.round(baseSize * 0.38));
  const baseFontSpec = `${KARAOKE_WEIGHT} ${baseSize}px ${fonts.baseFont}`;
  const furiFontSpec = `${KARAOKE_WEIGHT} ${furiSize}px ${fonts.furiFont}`;

  const badges = singerBadges(line);
  const symSize = baseSize * 0.88;
  const symGap = baseSize * 0.14;
  const badgesWidth =
    badges.length > 0 ? badges.length * symSize + (badges.length - 1) * symGap + baseSize * 0.34 : 0;

  ctx.font = baseFontSpec;
  const spaceW = ctx.measureText(" ").width;

  const measured: MeasuredRun[] = [];
  let x = badgesWidth;

  for (let ri = 0; ri < line.runs.length; ri++) {
    const run = line.runs[ri];
    const hasNext = ri + 1 < line.runs.length;
    const pre = mode === "romaji" ? formatRomajiPunct(run.pre) : (run.pre ?? "");
    const post = mode === "romaji" ? formatRomajiPunct(run.post, hasNext) : (run.post ?? "");

    ctx.font = baseFontSpec;
    const preX = x;
    const preW = pre ? ctx.measureText(pre).width : 0;
    x += preW;

    const ms = run.m ?? [];
    if (mode === "kana") {
      const baseText = run.k;
      const baseW = ctx.measureText(baseText).width;
      const hasFurigana = ms.some((m) => m.y !== undefined && m.y.length > 0);
      let furiTotalW = 0;
      const furiWidths: number[] = [];
      if (hasFurigana) {
        ctx.font = furiFontSpec;
        for (const m of ms) {
          const w = ctx.measureText(m.y ?? "").width;
          furiWidths.push(w);
          furiTotalW += w;
        }
        ctx.font = baseFontSpec;
      }

      const slotW = Math.max(baseW, furiTotalW);
      const baseX = x + (slotW - baseW) * 0.5;
      const morae: MeasuredMora[] = [];
      if (hasFurigana) {
        let fx = x + (slotW - furiTotalW) * 0.5;
        for (let i = 0; i < ms.length; i++) {
          morae.push({ text: ms[i].y ?? "", x: fx, width: furiWidths[i], t: ms[i].t, d: ms[i].d });
          fx += furiWidths[i];
        }
      }
      x += slotW;

      const postX = x;
      const postW = post ? ctx.measureText(post).width : 0;
      x += postW;

      measured.push({
        run,
        pre,
        preX,
        preW,
        baseText,
        baseX,
        baseW,
        morae,
        hasFurigana,
        post,
        postX,
        postW,
      });
    } else {
      const startX = x;
      const morae: MeasuredMora[] = [];
      if (ms.length > 0) {
        for (const m of ms) {
          const rTxt = formatRomajiPunct(m.r);
          const w = ctx.measureText(rTxt).width;
          morae.push({ text: rTxt, x, width: w, t: m.t, d: m.d });
          x += w;
        }
      } else {
        x += ctx.measureText(formatRomajiPunct(run.k, hasNext)).width;
      }
      const coreW = x - startX;
      const postX = x;
      const postW = post ? ctx.measureText(post).width : 0;
      x += postW;
      if (run.rSpace && hasNext && !post.endsWith(" ")) {
        x += spaceW;
      }

      measured.push({
        run,
        pre,
        preX,
        preW,
        baseText: ms.length === 0 ? formatRomajiPunct(run.k, hasNext) : "",
        baseX: startX,
        baseW: coreW,
        morae,
        hasFurigana: false,
        post,
        postX,
        postW,
      });
    }
  }

  return { runs: measured, badges, badgesWidth, totalWidth: x, baseSize, furiSize, textStartX: badgesWidth };
}

/**
 * Render one offscreen layer (`base` or `active`) using K-STAGE's exact two-pass order:
 * Pass 1 draws ALL outlines across the entire line, then Pass 2 draws ALL fills on top.
 */
function renderLineLayer(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  layout: MeasuredLine,
  mode: Exclude<KaraokeMode, "off">,
  fonts: { baseFont: string; furiFont: string },
  padX: number,
  ascent: number,
  dpr: number,
  isActiveLayer: boolean,
  line: KaraokeLine,
): void {
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";

  const baseFontSpec = `${KARAOKE_WEIGHT} ${layout.baseSize}px ${fonts.baseFont}`;
  const furiFontSpec = `${KARAOKE_WEIGHT} ${layout.furiSize}px ${fonts.furiFont}`;
  const furiY = ascent - layout.baseSize * 1.06;

  // K-STAGE exact stroke ratios: 0.26× base, 0.48× furigana (+2 px on white active stroke so zero dark fringe leaks)
  const baseStrokeW = layout.baseSize * 0.26 + (isActiveLayer ? 2 : 0);
  const furiStrokeW = layout.furiSize * 0.48 + (isActiveLayer ? 1.5 : 0);
  const outlineColor = isActiveLayer ? "#ffffff" : DARK_OUTLINE;

  // Pass 1: ALL outlines across the entire line (base text + furigana)
  ctx.strokeStyle = outlineColor;
  ctx.font = baseFontSpec;
  ctx.lineWidth = baseStrokeW;
  for (const mr of layout.runs) {
    if (mr.pre) ctx.strokeText(mr.pre, padX + mr.preX, ascent);
    if (mode === "kana") {
      if (mr.baseText) ctx.strokeText(mr.baseText, padX + mr.baseX, ascent);
    } else if (mr.morae.length > 0) {
      for (const m of mr.morae) ctx.strokeText(m.text, padX + m.x, ascent);
    } else if (mr.baseText) {
      ctx.strokeText(mr.baseText, padX + mr.baseX, ascent);
    }
    if (mr.post) ctx.strokeText(mr.post, padX + mr.postX, ascent);
  }
  if (mode === "kana") {
    ctx.font = furiFontSpec;
    ctx.lineWidth = furiStrokeW;
    for (const mr of layout.runs) {
      if (!mr.hasFurigana) continue;
      for (const m of mr.morae) {
        if (m.text) ctx.strokeText(m.text, padX + m.x, furiY);
      }
    }
  }

  // Pass 2: ALL fills across the entire line (cleanly on top of every stroke — zero letter overlap)
  ctx.font = baseFontSpec;
  for (const mr of layout.runs) {
    ctx.fillStyle = isActiveLayer ? fillColorFor(mr.run.c ?? line.c) : "#ffffff";
    if (mr.pre) ctx.fillText(mr.pre, padX + mr.preX, ascent);
    if (mode === "kana") {
      if (mr.baseText) ctx.fillText(mr.baseText, padX + mr.baseX, ascent);
    } else if (mr.morae.length > 0) {
      for (const m of mr.morae) ctx.fillText(m.text, padX + m.x, ascent);
    } else if (mr.baseText) {
      ctx.fillText(mr.baseText, padX + mr.baseX, ascent);
    }
    if (mr.post) ctx.fillText(mr.post, padX + mr.postX, ascent);
  }
  if (mode === "kana") {
    ctx.font = furiFontSpec;
    for (const mr of layout.runs) {
      if (!mr.hasFurigana) continue;
      ctx.fillStyle = isActiveLayer ? fillColorFor(mr.run.c ?? line.c) : "#ffffff";
      for (const m of mr.morae) {
        if (m.text) ctx.fillText(m.text, padX + m.x, furiY);
      }
    }
  }
}

function getLineBitmaps(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  line: KaraokeLine,
  mode: Exclude<KaraokeMode, "off">,
  baseSize: number,
  fonts: { baseFont: string; furiFont: string },
  dpr: number,
): LineBitmapCache {
  const qDpr = Math.round(dpr * 100) / 100;
  const key = `${getLineId(line)}|${mode}|${baseSize}|${qDpr}`;
  const hit = bitmapCache.get(key);
  if (hit) {
    // Refresh LRU order
    bitmapCache.delete(key);
    bitmapCache.set(key, hit);
    return hit;
  }

  const layout = measureLine(ctx, line, mode, baseSize, fonts);
  // Generous padding matching K-STAGE's `Ut` so thick outlines and furigana never clip
  const padX = Math.ceil(baseSize * 0.25 + 10);
  const ascent = Math.ceil(baseSize * 1.65 + 8);
  const descent = Math.ceil(baseSize * 0.48 + 8);
  const cssWidth = Math.ceil(layout.totalWidth + padX * 2);
  const cssHeight = ascent + descent;
  const pxW = Math.max(1, Math.ceil(cssWidth * qDpr));
  const pxH = Math.max(1, Math.ceil(cssHeight * qDpr));

  const baseCanvas = makeOffscreen(pxW, pxH);
  const activeCanvas = makeOffscreen(pxW, pxH);
  renderLineLayer(baseCanvas, layout, mode, fonts, padX, ascent, qDpr, false, line);
  renderLineLayer(activeCanvas, layout, mode, fonts, padX, ascent, qDpr, true, line);

  const entry: LineBitmapCache = {
    key,
    layout,
    baseCanvas,
    activeCanvas,
    padX,
    ascent,
    descent,
    cssWidth,
    cssHeight,
  };
  bitmapCache.set(key, entry);
  if (bitmapCache.size > BITMAP_CACHE_MAX) {
    const oldest = bitmapCache.keys().next().value;
    if (oldest !== undefined) bitmapCache.delete(oldest);
  }
  return entry;
}

function drawSlot(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  slot: KaraokeSlot,
  mode: Exclude<KaraokeMode, "off">,
  centerX: number,
  baselineY: number,
  maxWidth: number,
  baseSize: number,
  fonts: { baseFont: string; furiFont: string },
  dpr: number,
  onIconLoad?: () => void,
): void {
  if (slot.opacity <= 0.01) return;
  const effSize = slot.kind === "harmony" ? Math.round(baseSize * 0.82) : baseSize;
  const cached = getLineBitmaps(ctx, slot.line, mode, effSize, fonts, dpr);
  const { layout } = cached;
  if (layout.totalWidth <= 0) return;

  const fit = Math.min(1, maxWidth / layout.totalWidth);
  const isPreview = slot.kind === "preview";

  ctx.save();
  ctx.globalAlpha = slot.opacity;
  ctx.translate(centerX, baselineY);
  ctx.scale(fit, fit);
  ctx.translate(-layout.totalWidth * 0.5, 0);

  // Draw each singer's official character icon (`icon_charasymbol_<id>.webp`) directly
  if (layout.badges.length > 0) {
    const symSize = layout.baseSize * 0.88;
    const symGap = layout.baseSize * 0.14;
    const symCenterY = -layout.baseSize * 0.35;
    const symTopY = symCenterY - symSize * 0.5;
    const ringR = symSize * 0.5;
    for (let i = 0; i < layout.badges.length; i++) {
      const b = layout.badges[i];
      const bx = i * (symSize + symGap);
      const img = getMemberSymbolImage(b.cid, onIconLoad);
      if (img) {
        ctx.drawImage(img, bx, symTopY, symSize, symSize);
      } else {
        ctx.beginPath();
        ctx.arc(bx + ringR, symCenterY, ringR * 0.72, 0, Math.PI * 2);
        ctx.fillStyle = b.color;
        ctx.fill();
      }
    }
  }

  // 1. Blit pre-rendered unsung bitmap (`white fill + thick #0b0f18 border`)
  const drawX = -cached.padX;
  const drawY = -cached.ascent;
  ctx.drawImage(cached.baseCanvas, drawX, drawY, cached.cssWidth, cached.cssHeight);

  // 2. Composite the sung bitmap (`colour fill + thick #ffffff border`) with continuous horizontal clip rects
  //    (one for the base row and one for the furigana row) so wide-furigana slots like 輝/かがや or spaces
  //    between already-sung runs never leave vertical dark-border seams.
  if (!isPreview) {
    const et = slot.evalTime;
    const pad = cached.padX;
    // Place split cleanly above the main text's thick white stroke so the furigana clip never touches main glyphs
    const splitY = -layout.baseSize * 0.98;
    const furiTop = -cached.ascent;
    const furiH = splitY - furiTop;
    const baseTop = splitY;
    const baseH = cached.ascent + cached.descent - furiH;

    // Continuous left-to-right wipe X for base text
    let baseWipeX = -Infinity;
    let baseAllDone = true;
    for (const mr of layout.runs) {
      const rp = runProgress(et, mr.run);
      if (rp < 1) baseAllDone = false;
      if (rp <= 0) continue;

      if (mode === "kana") {
        const right = rp >= 1 ? (mr.post ? mr.postX + mr.postW : mr.baseX + mr.baseW) : mr.baseX + mr.baseW * rp;
        if (right > baseWipeX) baseWipeX = right;
      } else {
        for (const m of mr.morae) {
          const mp = moraProgress(et, m.t, m.d);
          if (mp <= 0) continue;
          const right = m.x + m.width * mp;
          if (right > baseWipeX) baseWipeX = right;
        }
        if (rp >= 1 && mr.post) {
          const pr = mr.postX + mr.postW;
          if (pr > baseWipeX) baseWipeX = pr;
        }
      }
    }
    if (baseAllDone && baseWipeX > -Infinity) {
      baseWipeX = layout.totalWidth + pad;
    }

    // Continuous left-to-right wipe X for furigana row (kana mode only), bounded to the last furigana's own
    // right edge so it never extends across trailing non-furigana characters like `いでいてほしいよ`
    let furiWipeX = -Infinity;
    let furiAllDone = true;
    let hasAnyFuri = false;
    let lastFuriRight = -Infinity;
    if (mode === "kana") {
      for (const mr of layout.runs) {
        if (!mr.hasFurigana) continue;
        hasAnyFuri = true;
        for (const m of mr.morae) {
          const mEnd = m.x + m.width;
          if (mEnd > lastFuriRight) lastFuriRight = mEnd;
          const mp = moraProgress(et, m.t, m.d);
          if (mp < 1) furiAllDone = false;
          if (mp <= 0) continue;
          const right = m.x + m.width * mp;
          if (right > furiWipeX) furiWipeX = right;
        }
      }
      if (hasAnyFuri && furiAllDone && lastFuriRight > -Infinity) {
        furiWipeX = lastFuriRight + layout.furiSize * 0.45 + 2;
      }
    }

    const leftEdge = -pad;
    if (baseWipeX > -Infinity || furiWipeX > -Infinity) {
      ctx.save();
      ctx.beginPath();
      if (mode === "kana" && hasAnyFuri) {
        if (baseWipeX > -Infinity) {
          ctx.rect(leftEdge, baseTop, baseWipeX - leftEdge, baseH);
        }
        if (furiWipeX > -Infinity) {
          ctx.rect(leftEdge, furiTop, furiWipeX - leftEdge, furiH);
        }
      } else if (baseWipeX > -Infinity) {
        // Romaji (or kana line with no furigana): single full-height clip rect
        ctx.rect(leftEdge, -cached.ascent, baseWipeX - leftEdge, cached.cssHeight);
      }
      ctx.clip();
      ctx.drawImage(cached.activeCanvas, drawX, drawY, cached.cssWidth, cached.cssHeight);
      ctx.restore();
    }
  }

  ctx.restore();
}

export interface DrawKaraokeOptions {
  /** Pixels to keep clear at the bottom (e.g. play bar height or active MC subtitles). */
  lift?: number;
  /** Invoked once if a member icon image finishes loading asynchronously, so the caller can repaint. */
  onIconLoad?: () => void;
  /** Largest lyric size in pixels (default 40, for big screens); an export passes Infinity so the lyrics
   *  keep their share of the frame at any resolution. */
  maxFontSize?: number;
}

/**
 * Draw Fes×LIVE karaoke lyrics onto a 2D canvas (logical CSS pixels; caller applies DPR scale if needed).
 * Returns the active line's text (or "" when nothing is drawn).
 */
export function drawKaraoke(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  file: KaraokeFile,
  mode: KaraokeMode,
  t: number,
  opts?: DrawKaraokeOptions,
): string {
  if (mode === "off" || width <= 0 || height <= 0) return "";
  const allowPreview = height >= 280;
  const state = activeKaraokeState(file, t, mode, allowPreview);
  if (!state.top && !state.bottom) return "";

  const minDim = Math.min(width, height);
  const baseSize = Math.max(14, Math.min(opts?.maxFontSize ?? 40, Math.round(minDim * 0.042)));
  const fonts = resolveFonts(mode);
  const lift = opts?.lift ?? 0;
  const bottomPad = Math.max(12, Math.round(height * 0.042)) + lift;

  // Infer current DPR scale from the caller's transform (LiveKaraoke sets DPR; videoExport uses 1)
  const dpr = Math.max(1, Math.min(2, Math.hypot(ctx.getTransform().a, ctx.getTransform().b) || 1));

  // Row spacing accounts for furigana headroom in kana mode so two rows never touch
  const rowPitch = mode === "kana" ? Math.round(baseSize * 1.92) : Math.round(baseSize * 1.48);
  const maxOpacity = Math.max(state.top?.opacity ?? 0, state.bottom?.opacity ?? 0);

  // Subtle bottom gradient scrim (fades with lyrics so intense stage lights stay readable)
  const hasTwoRows = !!(state.top && state.bottom);
  const scrimTop = Math.max(0, height - bottomPad - rowPitch * (hasTwoRows ? 2.4 : 1.7));
  const grad = ctx.createLinearGradient(0, scrimTop, 0, height);
  grad.addColorStop(0, "rgba(8, 12, 20, 0)");
  grad.addColorStop(0.55, `rgba(8, 12, 20, ${(0.34 * maxOpacity).toFixed(3)})`);
  grad.addColorStop(1, `rgba(8, 12, 20, ${(0.54 * maxOpacity).toFixed(3)})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, scrimTop, width, height - scrimTop);

  const centerX = width * 0.5;
  const maxWidth = width * 0.9;
  const bottomBaseline = height - bottomPad - baseSize * 0.18;
  const topBaseline = bottomBaseline - rowPitch;

  if (allowPreview) {
    if (state.top) {
      drawSlot(ctx, state.top, mode, centerX, topBaseline, maxWidth, baseSize, fonts, dpr, opts?.onIconLoad);
    }
    if (state.bottom) {
      drawSlot(ctx, state.bottom, mode, centerX, bottomBaseline, maxWidth, baseSize, fonts, dpr, opts?.onIconLoad);
    }
  } else {
    // one row: the line being sung, not a harmony or preview that happens to hold the other slot
    const slots = [state.top, state.bottom].filter((x): x is KaraokeSlot => !!x);
    const single = slots.find((x) => x.kind === "active") ?? slots.find((x) => x.kind === "harmony") ?? slots[0];
    if (single) {
      drawSlot(ctx, single, mode, centerX, bottomBaseline, maxWidth, baseSize, fonts, dpr, opts?.onIconLoad);
    }
  }

  return state.activeText;
}
