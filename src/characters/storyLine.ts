import { assetUrl, dataUrl } from "../remoteAssets";

/**
 * A story line drawn over a saved picture as the game's story shows it: its message window, read from the 5.1.0 APK's
 * built-in data (assets/bin/Data/data.unity3d, resources.assets; 2026-12-21, docs/live-viewer.md "Character viewer").
 *
 * - `StoryLandscape`'s `UI` canvas scales a 1920 x 1080 reference by the screen (CanvasScaler, Scale With Screen Size,
 *   Expand), and `StoryUIWindow`'s `Main` holds the two texts, TextMeshPro with **no window behind them**:
 *   - `Message`: across the window (anchors 0-1 at its foot), 315 high, 75 up; Klee One SemiBold (`KleeOne-SemiBold
 *     SDF`) 52, line spacing -26, centred, bottom aligned, a bottom margin of 65.51; word wrap, no rich text.
 *   - `Name`: 1920 x 140, 15 up; the same font at 40, centred on both axes.
 *   - Both white on the `KleeOne-SemiBold SDF_ADV` material: face dilate 0.2, a black outline 0.2 wide (no underlay).
 *     Through TextMeshPro's SDF shader (`_ScaleRatioA` 0.8) the dilate and the outline's inner half cancel: the white
 *     is the glyph as drawn, and the black reaches 0.5 × 0.8 × (0.2 + 0.2) = 0.16 of the distance field's range
 *     outside it. That range is 2 × the gradient scale (5) in atlas pixels, as `ShaderUtilities.UpdateShaderRatios`
 *     sizes `_ScaleRatioA` so that weight, dilate and outline adding up to 1 reach the atlas's 4 px padding: 1.6 px of
 *     the 32 pt atlas, 0.05 em.
 * - `StoryUIWindow.SetMessage` (RVA 0x416E9F8) puts the name in brackets: `"[" + name + "]"`, nothing without one.
 * - `UITextSetupper` on both texts is set to ManualSetting (font, size, colour): the prefab's values stand.
 * - Klee One's metrics (the font asset's face info at 32 pt): line height 46.336 (1.448 em), ascender 37.12 (1.16 em),
 *   descender -9.216 (0.288 em).
 *
 * The window sits at the foot of the picture, scaled by min(width / 1920, height / 1080) as the canvas scaler does
 * (a picture taller than 16:9 gets the landscape window across its width; the game's portrait mode has no message
 * window, its story log is a list). Lines break as TextMeshPro's word wrap does (any wide character, spaces between
 * words) with the game's own line-breaking characters (below).
 */

export interface StoryLineText {
  /** The speaker, drawn as "[name]" (empty: no name). */
  name: string;
  text: string;
}

const REF_W = 1920;
const REF_H = 1080;
const ASCENT = 1.16;
const DESCENT = 0.288;
const LINE_HEIGHT = 1.448;
const MESSAGE = { size: 52, lineSpacing: -26, bottom: 75, marginBottom: 65.51 };
const NAME = { size: 40, bottom: 15, height: 140 };
/** The outline outside the glyph, in em (0.16 of the distance field's 10 px range in the 32 pt atlas). */
const OUTLINE_EM = 1.6 / 32;

/**
 * The font: Klee One SemiBold from the game's APK, cut to the story's characters and JIS level 1 (`message`), else
 * the novel page's smaller cut (scripts/export_novel_font.py), then the site's Japanese faces for what's missing.
 */
const FONTS = [
  { family: "Klee One Message", url: "/assets/story/novel/KleeOne-SemiBold-message.woff2" },
  { family: "Klee One Novel", url: "/assets/story/novel/KleeOne-SemiBold-novel.woff2" },
];
const FALLBACK = `"Noto Sans JP", "Hiragino Sans", "Hiragino Kaku Gothic ProN", sans-serif`;

let fontsPromise: Promise<string> | null = null;
/** Loads the story's font (once); resolves to the canvas font-family list to draw with. */
export function loadStoryFont(): Promise<string> {
  fontsPromise ??= (async () => {
    const families: string[] = [];
    for (const f of FONTS) {
      if ([...document.fonts].some((x) => x.family === f.family || x.family === `"${f.family}"`)) {
        families.push(`"${f.family}"`);
        break;
      }
      try {
        const face = new FontFace(f.family, `url(${assetUrl(f.url)}) format("woff2")`, { weight: "600" });
        await face.load();
        document.fonts.add(face);
        families.push(`"${f.family}"`);
        break; // the message cut has everything the novel cut has
      } catch {
        // not there (the message cut isn't uploaded yet): the next one
      }
    }
    return [...families, FALLBACK].join(", ");
  })();
  return fontsPromise;
}

/**
 * The game's TextMeshPro line-breaking rules, its TextAssets `LineBreaking Following Characters` (none of these
 * starts a line) and `LineBreaking Leading Characters` (none of these ends one), as the APK has them (resources.assets).
 */
const NO_START = new Set([...")]｝〕〉》」』】〙〗〟’”｠»ヽヾーァィゥェォッャュョヮヵヶぁぃぅぇぉっゃゅょゎゕゖㇰㇱㇲㇳㇴㇵㇶㇷㇸㇹㇺㇻㇼㇽㇾㇿ々〻‐゠–〜?!‼⁇⁈⁉・、%,.:;。！？］）：；＝}¢°\"†‡℃〆％，．"]);
const NO_END = new Set([..."([｛〔〈《「『【〘〖〝‘“｟«$—…‥〳〴〵\\［（{£¥\"々〇〉》」＄｠￥￦#"]);
const isWide = (c: string) => /[⺀-鿿가-힯豈-﫿︰-﹏＀-￯　-〿]/.test(c);

/** The text broken into lines no wider than `max` (px) with the context's font: at any wide character, at spaces between words. */
export function wrapLines(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    // units that can't be split: a wide character, or a run of narrow ones (a word) with its trailing spaces
    const units = para.match(/[⺀-鿿가-힯豈-﫿︰-﹏＀-￯　-〿]|[^\s⺀-鿿가-힯豈-﫿︰-﹏＀-￯　-〿]+\s*|\s+/gu) ?? [""];
    let line = "";
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!line || ctx.measureText((line + u).trimEnd()).width <= max) {
        line += u;
        continue;
      }
      // kinsoku: a closing mark comes back with its line's last character, an opening one goes on with what follows
      let carry = "";
      if (NO_START.has(u[0]) && line.length > 1 && isWide(line[line.length - 1])) {
        carry = line[line.length - 1];
        line = line.slice(0, -1);
      }
      while (line.length > 1 && NO_END.has(line[line.length - 1])) {
        carry = line[line.length - 1] + carry;
        line = line.slice(0, -1);
      }
      out.push(line.trimEnd());
      line = carry + u.trimStart();
    }
    out.push(line.trimEnd());
  }
  return out;
}

/**
 * Draws the line and the speaker's name over a `width` x `height` picture at its foot, as the game's message window
 * does (see the top of this file). `family`: loadStoryFont's.
 */
export function drawStoryLine(ctx: CanvasRenderingContext2D, width: number, height: number, line: StoryLineText, family: string) {
  const u = Math.min(width / REF_W, height / REF_H);
  const cx = width / 2;
  const foot = height; // the window's foot (its 1920 x 1080 sits on the picture's foot, centred)
  const winW = REF_W * u;
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;
  const draw = (s: string, x: number, y: number, size: number) => {
    ctx.lineWidth = 2 * OUTLINE_EM * size; // centred on the glyph's edge: half of it outside, under the white
    ctx.strokeStyle = "#000000";
    ctx.strokeText(s, x, y);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(s, x, y);
  };
  const text = line.text.trim();
  if (text) {
    const size = MESSAGE.size * u;
    ctx.font = `600 ${size}px ${family}`;
    const lines = wrapLines(ctx, text, winW);
    const advance = (LINE_HEIGHT + MESSAGE.lineSpacing / 100) * size;
    // bottom aligned: the last line's descender on the bottom margin
    let y = foot - (MESSAGE.bottom + MESSAGE.marginBottom) * u - DESCENT * size - advance * (lines.length - 1);
    for (const l of lines) {
      draw(l, cx, y, size);
      y += advance;
    }
  }
  const name = line.name.trim();
  if (name) {
    const size = NAME.size * u;
    ctx.font = `600 ${size}px ${family}`;
    // centred on both axes: the line's ascender-to-descender box in the middle of the 140-high rect
    const mid = foot - (NAME.bottom + NAME.height / 2) * u;
    draw(`[${name}]`, cx, mid + ((ASCENT - DESCENT) / 2) * size, size);
  }
  ctx.restore();
}

/** A member's story lines (public/data/story_lines/<cid>.json, scripts/make_story_lines.py). */
export interface StoryLines {
  /** Each part's slug and its label ("103期 April · PART 1"). */
  parts: [slug: string, label: string][];
  /**
   * The part (an index into parts), the Japanese and the reader's English, in the story's order; then its voice (the
   * clip's id less `vo_adv_`) and, where the clip holds several lines, its stretch (s): voiceLines.ts.
   */
  lines: [part: number, ja: string, en: string | null, voice?: string, from?: number, to?: number][];
}

const linesCache = new Map<number, Promise<StoryLines | null>>();
/** Her lines, or null where she has none (Maika and Aoi aren't in the story). */
export function loadStoryLines(cid: number): Promise<StoryLines | null> {
  let p = linesCache.get(cid);
  if (!p) {
    p = fetch(dataUrl(`story_lines/${cid}.json`)).then((r) => {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`story_lines/${cid}.json: HTTP ${r.status}`);
      // (a dev server answers a missing file with the page)
      return (r.json() as Promise<StoryLines>).catch(() => null);
    });
    p.catch(() => linesCache.delete(cid));
    linesCache.set(cid, p);
  }
  return p;
}
