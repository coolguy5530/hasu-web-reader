/**
 * The calls row (mix.ts) on the karaoke canvas: one row above the lyric rows (at their place when lyrics are off), a
 * small chip naming the chant, and the row's tokens wiping in turn in the audience's colour. Shared by LiveKaraoke's
 * overlay and videoExport's burn-in, like karaokeCanvas.ts.
 */
import type { KaraokeMode } from "./karaoke";
import type { MixDisplay } from "./mix";

// Noto Sans JP 600 for kana and romaji alike: live.html loads it, and the chants mix kana, Latin and 👏
const MIX_FONT = '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic", system-ui, sans-serif';
const MIX_WEIGHT = 600;
const DARK_OUTLINE = "#0b0f18";
// the game's gradient ends (#65defc → #938aff): cyan for the calls, violet for "All calls" extras
const WIPE_FILL = { established: "#65defc", mainstream: "#65defc", hardcore: "#938aff" } as const;

let fontRequested = false;

/** Fetches the row's face (and the glyphs of `text`, for Noto Sans JP's per-script slices). */
export function loadMixFonts(text?: string): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return Promise.resolve();
  return document.fonts.load(`${MIX_WEIGHT} 1em "Noto Sans JP"`, text).then(
    () => {},
    () => {},
  );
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

  const text = mode === "romaji" ? d.row.romaji : d.row.ja;
  const tokens = text.trim().split(/\s+/);
  const name = mode === "romaji" ? d.nameEn : d.nameJa;

  ctx.save();
  ctx.globalAlpha = d.opacity;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.lineJoin = "round";
  ctx.font = `${MIX_WEIGHT} ${size}px ${MIX_FONT}`;
  const gap = ctx.measureText(" ").width * 1.4;
  const widths = tokens.map((tok) => ctx.measureText(tok).width);
  const total = widths.reduce((a, b) => a + b, 0) + gap * (tokens.length - 1);
  const maxW = width * 0.9;
  const fit = Math.min(1, maxW / Math.max(1, total));

  ctx.translate(width / 2, baseline);
  ctx.scale(fit, fit);
  ctx.translate(-total / 2, 0);

  // the chip: the chant's name, above the row's left end
  const chipSize = Math.max(10, Math.round(size * 0.44));
  ctx.font = `${MIX_WEIGHT} ${chipSize}px ${MIX_FONT}`;
  const chipW = ctx.measureText(name).width + chipSize * 1.1;
  const chipH = chipSize * 1.5;
  const chipY = -size * 1.12 - chipH;
  ctx.fillStyle = d.kind === "preview" ? "rgba(15, 23, 42, 0.7)" : "rgba(15, 23, 42, 0.82)";
  ctx.beginPath();
  ctx.roundRect(0, chipY, chipW, chipH, chipH / 2);
  ctx.fill();
  ctx.fillStyle = WIPE_FILL[d.tier ?? "established"];
  ctx.fillText(name, chipSize * 0.55, chipY + chipH * 0.72);

  // the row: dark outline and white fill, then the wiped part in the audience colour under a white outline
  ctx.font = `${MIX_WEIGHT} ${size}px ${MIX_FONT}`;
  const xs: number[] = [];
  let x = 0;
  for (const w of widths) {
    xs.push(x);
    x += w + gap;
  }
  const paint = (stroke: string, fill: string, lw: number) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    tokens.forEach((tok, i) => ctx.strokeText(tok, xs[i], 0));
    ctx.fillStyle = fill;
    tokens.forEach((tok, i) => ctx.fillText(tok, xs[i], 0));
  };
  paint(DARK_OUTLINE, "#ffffff", size * 0.24);

  if (d.kind === "chant" || d.kind === "leadIn") {
    const p = d.end > d.start ? Math.max(0, Math.min(1, (t - d.start) / (d.end - d.start))) : 1;
    const at = p * tokens.length;
    const i = Math.min(tokens.length - 1, Math.floor(at));
    const wipeX = p >= 1 ? total : xs[i] + widths[i] * (at - i);
    if (wipeX > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(-size, -size * 1.4, wipeX + size, size * 2);
      ctx.clip();
      paint("#ffffff", WIPE_FILL[d.tier ?? "established"], size * 0.24 + 2);
      ctx.restore();
    }
  }
  ctx.restore();
}
