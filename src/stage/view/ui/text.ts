/**
 * TextMeshPro's layout (com.unity.textmeshpro 3.0.7, TMPro_UGUI_Private.cs), as far as the game's screens use it: numbers written with
 * pictures (sprite assets), and lines of words in a font.
 */
import { RODIN, RODIN_FAMILY } from "../../fonts";
import * as THREE from "three";
import type { ScreenJson, TextDef } from "./data";

export type Glyph = { sp: string; x: number; y: number; w: number; h: number };
type Char = ScreenJson["digits"][string]["chars"][number];

/** `<sprite=3>` and `<sprite name="10">` in turn; null when the string has anything else in it */
export function spriteChars(s: string, chars: Char[]): Char[] | null {
  const out: Char[] = [];
  const rest = s.replace(/<sprite(?:=| index=| name=)"?([^">]+)"?(?: [^>]*)?>/g, (tag, id: string) => {
    const c = /^<sprite name=/.test(tag) ? chars.find((x) => x.name === id) : chars[Number(id)];
    if (!c) throw new Error(`no digit ${id} for ${tag}`);
    out.push(c);
    return "";
  });
  return rest.trim() ? null : out;
}

const roundSize = (s: number) => Math.trunc(s * 20 + 0.5) / 20;

/** Where a line's start goes for an alignment: `lo`..`hi` is what it covers, `advance` how far its pen went. */
function across(ha: number, left: number, width: number, advance: number, lo: number, hi: number): number {
  if (ha === 2) return left + width / 2 - advance / 2;
  if (ha === 4) return left + width - advance;
  if (ha === 32) return left + width / 2 - (lo + hi) / 2;
  return left;
}

/** A number of pictures in the rectangle (w × h, its corner at -pivot). Sizes and places in the rectangle's own units. */
export function layoutDigits(t: TextDef, chars: Char[], w: number, h: number, pivot: [number, number]): { glyphs: Glyph[]; width: number; height: number } {
  if (!chars.length) return { glyphs: [], width: 0, height: 0 };
  const [point, faceScale, , ascent, descent, , , normal] = t.face;
  const [ml, mt, mr, mb] = t.mg;
  const inner = w - ml - mr;
  const tall = h - mt - mb;
  // everything grows with the size, so work it out at 1 and scale
  const unit = faceScale / point;
  const gap = (normal + t.cs) * 0.01;
  let pen = 0;
  let fit = 0;
  let lo = Infinity;
  let hi = -Infinity;
  let top = -Infinity;
  let low = Infinity;
  const at = chars.map((c) => {
    const [gw, gh, bx, by, adv] = c.m;
    const k = (ascent / gh) * c.k * unit;
    const g = { sp: c.sp, x: pen + bx * k, y: (by - gh) * k, w: gw * k, h: gh * k };
    fit = Math.max(fit, Math.abs(pen) + adv * k);
    lo = Math.min(lo, g.x);
    hi = Math.max(hi, g.x + g.w);
    top = Math.max(top, g.y + g.h);
    low = Math.min(low, g.y);
    pen += adv * k + gap;
    return g;
  });
  const advance = pen - gap;
  let size = t.size;
  if (t.auto) {
    const [min, max] = t.auto;
    size = Math.min(max, t.wrap ? max : fit > 0 ? inner / fit : max, tall / ((ascent - descent) * unit));
    if (t.wrap && fit > 0) size = Math.min(size, inner / fit);
    size = Math.max(min, Math.min(max, roundSize(Math.floor(size * 20) / 20)));
  }
  const x = across(t.ha, ml, inner, advance * size, lo * size, hi * size) - pivot[0] * w;
  const mid = (0.5 - pivot[1]) * h + (mb - mt) / 2;
  const y =
    t.va === 256 ? (1 - pivot[1]) * h - mt - ascent * unit * size
    : t.va === 512 ? mid - ((ascent + descent) * unit * size) / 2
    : t.va === 1024 ? -pivot[1] * h + mb - descent * unit * size
    : t.va === 4096 ? mid - ((top + low) * size) / 2
    : t.va === 8192 ? mid - (t.face[5] * unit * size) / 2
    : mid;
  return {
    glyphs: at.map((g) => ({ sp: g.sp, x: x + g.x * size, y: y + g.y * size, w: g.w * size, h: g.h * size })),
    width: advance * size,
    height: (ascent - descent) * unit * size,
  };
}

/** The fonts the scenes name, as the web's; Rodin the game's own (fonts.ts), Noto Sans JP for a character it lacks. */
const FONTS: Record<string, string> = {
  "NotoSansJP-Medium SDF": "500 {}px 'Noto Sans JP', sans-serif",
  "NotoSansJP-Bold SDF": "700 {}px 'Noto Sans JP', sans-serif",
  "Poppins-Regular SDF": "400 {}px Poppins, 'Noto Sans JP', sans-serif",
  "Poppins-SemiBold SDF": "600 {}px Poppins, 'Noto Sans JP', sans-serif",
  "MochiyPopPOne-Regular SDF": "400 {}px 'Mochiy Pop P One', 'Noto Sans JP', sans-serif",
  "FOT-RODINPRO-B SDF": `700 {}px ${RODIN_FAMILY}`,
  "FOT-RODINPRO-EB SDF": `800 {}px ${RODIN_FAMILY}`,
};
const fontOf = (t: TextDef, size: number) => {
  const f = FONTS[t.font];
  if (!f) throw new Error(`the font ${t.font} has no web font yet`);
  return (t.st & 1 ? f.replace(/^\d+/, "700") : f).replace("{}", String(size));
};
export const WEB_FONTS = ["500 20px 'Noto Sans JP'", "700 20px 'Noto Sans JP'", "800 20px 'Noto Sans JP'", "400 20px Poppins", "400 20px 'Mochiy Pop P One'",
  `700 20px '${RODIN}'`, `800 20px '${RODIN}'`];

let pen: CanvasRenderingContext2D | null = null;
const measure = () => (pen ??= document.createElement("canvas").getContext("2d")!);

export interface Words { map: THREE.Texture; x: number; y: number; w: number; h: number; width: number; height: number }

const strip = (s: string) => s.replace(/<[^>]+>/g, "");

function lines(t: TextDef, text: string, size: number, inner: number): { rows: string[]; width: number } {
  const c = measure();
  c.font = fontOf(t, size);
  c.letterSpacing = `${((t.face[7] + t.cs) * size) / 100}px`;
  const rows: string[] = [];
  let width = 0;
  for (const part of text.split("\n")) {
    let row = "";
    for (const ch of t.wrap ? part.match(/[\x21-\x7e]+|[\s\S]/gu) ?? [""] : [part]) {
      if (t.wrap && row && c.measureText(row + ch).width > inner + 0.01) {
        rows.push(row);
        row = ch.trimStart();
      } else row += ch;
    }
    rows.push(row);
  }
  for (const r of rows) width = Math.max(width, c.measureText(r).width);
  return { rows, width };
}

/** How far each pixel is from the nearest one with a 0 (squared; Felzenszwalb & Huttenlocher), a row or column at a time */
function spread(f: Float64Array, from: number, step: number, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  for (let i = 0; i < n; i++) d[i] = f[from + i * step];
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1, k = 0; q < n; q++) {
    let s: number;
    do {
      const r = v[k];
      s = (d[q] - d[r] + q * q - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  for (let q = 0, k = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    f[from + q * step] = d[v[k]] + (q - v[k]) ** 2;
  }
}

interface Look {
  face: number[]; outline: number[];
  /** units the letters are grown by, and how far the outline goes out and in from there */
  wide: number; out: number;
  under: { x: number; y: number; wide: number; color: number[] } | null;
}
/** The letters on the canvas (their alpha) coloured by how far each pixel is from their edge, as TMP_SDF.shader does with its atlas */
function dress(c: CanvasRenderingContext2D, w: number, h: number, scale: number, { face, outline, wide, out, under }: Look): void {
  const img = c.getImageData(0, 0, w, h);
  const { data } = img;
  const far = 1e10;
  const [outer, inner] = [new Float64Array(w * h), new Float64Array(w * h)];
  for (let i = 0; i < w * h; i++) {
    const a = data[i * 4 + 3] / 255;
    const e = 0.5 - a; // an edge pixel: how far its middle is from the edge
    outer[i] = a === 0 ? far : a === 1 ? 0 : Math.max(0, e) ** 2;
    inner[i] = a === 0 ? 0 : a === 1 ? far : Math.max(0, -e) ** 2;
  }
  const n = Math.max(w, h);
  const [d, v, z] = [new Float64Array(n), new Int32Array(n), new Float64Array(n + 1)];
  for (const f of [outer, inner]) {
    for (let x = 0; x < w; x++) spread(f, x, w, h, d, v, z);
    for (let y = 0; y < h; y++) spread(f, y * w, 1, w, d, v, z);
  }
  /** how much of a pixel is inside the letters grown by `by` units */
  const cover = (i: number, by: number) => Math.min(1, Math.max(0, 0.5 - (Math.sqrt(outer[i]) - Math.sqrt(inner[i])) + by * scale));
  const [ux, uy] = under ? [Math.round(under.x * scale), Math.round(under.y * scale)] : [0, 0];
  const rgb = [0, 0, 0];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const f = out ? cover(i, wide - out) : 1;
      const o = cover(i, wide + out);
      let a = (outline[3] + (face[3] - outline[3]) * f) * o;
      for (let k = 0; k < 3; k++) rgb[k] = (outline[k] * outline[3] * (1 - f) + face[k] * face[3] * f) * o;
      if (under && a < 1 && x >= ux && y >= uy && x - ux < w && y - uy < h) {
        const s = cover((y - uy) * w + x - ux, under.wide) * under.color[3] * (1 - a);
        for (let k = 0; k < 3; k++) rgb[k] += under.color[k] * s;
        a += s;
      }
      for (let k = 0; k < 3; k++) data[i * 4 + k] = a ? (rgb[k] / a) * 255 : 0;
      data[i * 4 + 3] = a * 255;
    }
  c.putImageData(img, 0, 0);
}

/** Words drawn into a picture of their own, sharp at `scale` screen pixels a unit. */
export function drawWords(t: TextDef, text: string, w: number, h: number, pivot: [number, number], scale: number): Words | null {
  const s = strip(text);
  if (!s.trim()) return null;
  const [point, faceScale, lineHeight, ascent, descent, cap] = t.face;
  const [ml, mt, mr, mb] = t.mg;
  const inner = w - ml - mr;
  const tall = h - mt - mb;
  const unit = faceScale / point;
  const heightAt = (rows: number, size: number) => ((ascent - descent) + (rows - 1) * lineHeight) * unit * size + (rows - 1) * t.ls * 0.01 * size;
  let size = t.size;
  let set = lines(t, s, size, inner);
  if (t.auto) {
    let [lo, hi] = t.auto;
    const fits = (z: number) => {
      const r = lines(t, s, z, inner);
      return r.width <= inner + 0.01 && heightAt(r.rows.length, z) <= tall + 0.01;
    };
    if (!fits(hi)) {
      while (hi - lo > 0.1) {
        const m = (lo + hi) / 2;
        if (fits(m)) lo = m;
        else hi = m;
      }
    } else lo = hi;
    size = lo;
    set = lines(t, s, size, inner);
  }
  const height = heightAt(set.rows.length, size);
  const step = (lineHeight * unit + t.ls * 0.01) * size;
  // the shader's distances (TMP_SDF.shader): an atlas pixel is 1 / (2 x _GradientScale) of its field (measured in the client's, 2026-12-24),
  // so an outline goes out and in by _OutlineWidth x ratio A x that scale, dilation out the same way, and an underlay by ratio C
  const { _OutlineWidth: ow = 0, _FaceDilate: fd = 0, _GradientScale: gs = 5, _ScaleRatioA: ra = 0.8, _ScaleRatioC: rc = 0.65 } = t.mat ?? {};
  const px = gs * unit * size;
  const out = ow * ra * px;
  const wide = fd * ra * px;
  const under = t.mat && t.matc?._UnderlayColor && (t.mat._UnderlayDilate || t.mat._UnderlayOffsetX || t.mat._UnderlayOffsetY)
    ? { x: t.mat._UnderlayOffsetX * rc * px, y: -t.mat._UnderlayOffsetY * rc * px, wide: wide + t.mat._UnderlayDilate * rc * px } : null;
  const pad = Math.max(4, Math.ceil(Math.max(out + wide, under ? Math.max(Math.abs(under.x), Math.abs(under.y)) + under.wide : 0)) + 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil((set.width + pad * 2) * scale));
  canvas.height = Math.max(1, Math.ceil((height + pad * 2) * scale));
  const c = canvas.getContext("2d")!;
  c.scale(scale, scale);
  c.font = fontOf(t, size);
  c.letterSpacing = `${((t.face[7] + t.cs) * size) / 100}px`;
  c.textBaseline = "alphabetic";
  const face = t.matc?._FaceColor ?? [1, 1, 1, 1];
  const plain = !out && !wide && !under;
  c.fillStyle = plain ? `rgb(${face.slice(0, 3).map((k) => k * 255).join(" ")} / ${face[3]})` : "#000";
  set.rows.forEach((row, i) => {
    const rw = c.measureText(row).width;
    const x = pad + (t.ha === 2 || t.ha === 32 ? (set.width - rw) / 2 : t.ha === 4 ? set.width - rw : 0);
    c.fillText(row, x, pad + ascent * unit * size + i * step);
  });
  if (!plain) dress(c, canvas.width, canvas.height, scale, { face, wide, out, outline: t.matc?._OutlineColor ?? [0, 0, 0, 1], under: under && { ...under, color: t.matc!._UnderlayColor } });
  const map = new THREE.Texture(canvas);
  map.colorSpace = THREE.NoColorSpace;
  map.generateMipmaps = false;
  map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const x = across(t.ha, ml, inner, set.width, 0, set.width) - pivot[0] * w - pad;
  const mid = (0.5 - pivot[1]) * h + (mb - mt) / 2;
  const topAt =
    t.va === 256 ? (1 - pivot[1]) * h - mt
    : t.va === 1024 ? -pivot[1] * h + mb + height
    : t.va === 2048 ? mid + ascent * unit * size
    : t.va === 8192 ? mid - (cap * unit * size) / 2 + ascent * unit * size
    : mid + height / 2;
  return { map, x, y: topAt - height - pad, w: canvas.width / scale, h: canvas.height / scale, width: set.width, height };
}
