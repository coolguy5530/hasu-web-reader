/** What a uGUI Image draws, as points in its own rectangle: UnityEngine.UI.Image's simple, sliced and filled meshes. */
import type * as THREE from "three";
import type { SpriteDef } from "./data";
import type { Point } from "./batch";

/** A picture to draw: a sprite on a sheet, or a texture of its own. */
export interface Picture extends SpriteDef {
  map: THREE.Texture;
  size: [number, number];
}

type Rect = [x: number, y: number, w: number, h: number];
const uvAt = (p: Picture, x: number, y: number): [number, number] => [(p.xy[0] + x) / p.size[0], 1 - (p.xy[1] + p.xy[3] - y) / p.size[1]];

/** the whole picture in `r`; the packed part leaves its clear edges out (DataUtility.GetPadding) */
export function simple(p: Picture, r: Rect, keepAspect = false): Point[] {
  let [x, y, w, h] = r;
  if (keepAspect && p.full[0] > 0 && p.full[1] > 0) {
    const k = p.full[0] / p.full[1];
    if (k > w / h) {
      const n = w / k;
      y += (h - n) * 0.5;
      h = n;
    } else {
      const n = h * k;
      x += (w - n) * 0.5;
      w = n;
    }
  }
  const x0 = x + (w * p.off[0]) / p.full[0];
  const y0 = y + (h * p.off[1]) / p.full[1];
  const x1 = x0 + (w * p.xy[2]) / p.full[0];
  const y1 = y0 + (h * p.xy[3]) / p.full[1];
  const [u0, v0] = uvAt(p, 0, 0);
  const [u1, v1] = uvAt(p, p.xy[2], p.xy[3]);
  return [[x0, y0, u0, v0], [x1, y0, u1, v0], [x1, y1, u1, v1], [x0, y1, u0, v1]];
}

/** Nine pieces, the corners at their own size (Image.GenerateSlicedSprite, GetAdjustedBorders) */
export function sliced(p: Picture, r: Rect, center: boolean, multiplier: number, unit = 100 / p.ppu / multiplier): Point[][] {
  const [l, b, right, t] = p.b;
  if (!l && !b && !right && !t) return [simple(p, r)];
  const [x, y, w, h] = r;
  let border = [l * unit, b * unit, right * unit, t * unit];
  for (const [i, size] of [[0, w], [1, h]] as const) {
    const sum = border[i] + border[i + 2];
    if (size < sum && sum) {
      border = [...border];
      border[i] *= size / sum;
      border[i + 2] *= size / sum;
    }
  }
  const pad = [p.off[0], p.off[1], p.full[0] - p.off[0] - p.xy[2], p.full[1] - p.off[1] - p.xy[3]];
  const xs = [x + pad[0] * unit, x + border[0], x + w - border[2], x + w - pad[2] * unit];
  const ys = [y + pad[1] * unit, y + border[1], y + h - border[3], y + h - pad[3] * unit];
  const us = [0, l - pad[0], p.full[0] - right - pad[0], p.xy[2]];
  const vs = [0, b - pad[1], p.full[1] - t - pad[1], p.xy[3]];
  const out: Point[][] = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if ((!center && i === 1 && j === 1) || xs[i + 1] <= xs[i] || ys[j + 1] <= ys[j]) continue;
      const [u0, v0] = uvAt(p, us[i], vs[j]);
      const [u1, v1] = uvAt(p, us[i + 1], vs[j + 1]);
      out.push([[xs[i], ys[j], u0, v0], [xs[i + 1], ys[j], u1, v0], [xs[i + 1], ys[j + 1], u1, v1], [xs[i], ys[j + 1], u0, v1]]);
    }
  }
  return out;
}

/**
 * One way across a tiled picture: [from, to, first pixel, last pixel] pieces. The borders at their own size (squeezed alike when the
 * size is smaller than both), the middle again and again from the low end, the last one cut.
 */
function tiles(at: number, size: number, full: number, lo: number, hi: number, unit: number): [number, number, number, number][] {
  let [a, b] = [lo * unit, hi * unit];
  if (size < a + b && a + b > 0) [a, b] = [(a * size) / (a + b), (b * size) / (a + b)];
  const out: [number, number, number, number][] = [];
  if (a > 0) out.push([at, at + a, 0, lo]);
  const mid = (full - lo - hi) * unit;
  const end = at + size - b;
  for (let i = 0; mid > 0 && at + a + i * mid < end - 1e-6; i++) {
    const s = at + a + i * mid;
    const e = Math.min(s + mid, end);
    out.push([s, e, lo, lo + (e - s) / unit]);
  }
  if (b > 0) out.push([end, at + size, full - hi, full]);
  return out;
}

/**
 * A SpriteRenderer's tiled picture (Continuous): its corners at their own size, its edges and middle again and again from the bottom
 * left. The 4★ cards' special appeals' lines (`cutinline_SR_<member>_00`) have borders at the left and right.
 */
export function tiled(p: Picture, r: Rect): Point[][] {
  const [x, y, w, h] = r;
  const [l, b, right, t] = p.b;
  const out: Point[][] = [];
  const across = tiles(x, w, p.full[0], l, right, 1 / p.ppu);
  for (const [y0, y1, t0, t1] of tiles(y, h, p.full[1], b, t, 1 / p.ppu)) {
    for (const [x0, x1, s0, s1] of across) {
      // the packed part only: its clear edges are left out
      const [a0, a1] = [Math.max(s0, p.off[0]), Math.min(s1, p.off[0] + p.xy[2])];
      const [c0, c1] = [Math.max(t0, p.off[1]), Math.min(t1, p.off[1] + p.xy[3])];
      if (a1 <= a0 || c1 <= c0) continue;
      const px = (s: number) => x0 + ((x1 - x0) * (s - s0)) / (s1 - s0);
      const py = (s: number) => y0 + ((y1 - y0) * (s - t0)) / (t1 - t0);
      const [u0, v0] = uvAt(p, a0 - p.off[0], c0 - p.off[1]);
      const [u1, v1] = uvAt(p, a1 - p.off[0], c1 - p.off[1]);
      out.push([[px(a0), py(c0), u0, v0], [px(a1), py(c0), u1, v0], [px(a1), py(c1), u1, v1], [px(a0), py(c1), u0, v1]]);
    }
  }
  return out;
}

/** where a ray from (cx, cy) at an angle (from +x, turning left) leaves the unit square */
function leave(cx: number, cy: number, a: number): [number, number] {
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  const tx = dx > 1e-9 ? (1 - cx) / dx : dx < -1e-9 ? -cx / dx : Infinity;
  const ty = dy > 1e-9 ? (1 - cy) / dy : dy < -1e-9 ? -cy / dy : Infinity;
  const t = Math.min(tx, ty);
  return [cx + dx * t, cy + dy * t];
}

/**
 * Filled (Image.GenerateFilledSprite): methods 0 across, 1 up, 2 a quarter turn about a corner, 4 all the way round the middle.
 * The turns are measured in the unit square, so a wide picture fills as Unity's does.
 */
export function filled(p: Picture, r: Rect, method: number, origin: number, amount: number, clockwise: boolean): Point[] {
  if (amount <= 0.001) return [];
  const all = simple(p, r);
  if (amount >= 1) return all;
  const [[x0, y0, u0, v0], , [x1, y1, u1, v1]] = all;
  const at = (s: number, t: number): Point => [x0 + (x1 - x0) * s, y0 + (y1 - y0) * t, u0 + (u1 - u0) * s, v0 + (v1 - v0) * t];
  if (method === 0) return origin === 0 ? [at(0, 0), at(amount, 0), at(amount, 1), at(0, 1)] : [at(1 - amount, 0), at(1, 0), at(1, 1), at(1 - amount, 1)];
  if (method === 1) return origin === 0 ? [at(0, 0), at(1, 0), at(1, amount), at(0, amount)] : [at(0, 1 - amount), at(1, 1 - amount), at(1, 1), at(0, 1)];
  const q = Math.PI / 2;
  let c: [number, number];
  let from: number;
  let turn: number;
  if (method === 2) {
    // corners: 0 bottom left, 1 top left, 2 top right, 3 bottom right; each quarter starts at the side the turn comes from
    c = ([[0, 0], [0, 1], [1, 1], [1, 0]] as const)[origin].slice() as [number, number];
    const start = [0, -q, 2 * q, q][origin];
    from = clockwise ? start + q : start;
    turn = amount * q;
  } else if (method === 4) {
    c = [0.5, 0.5];
    from = [-q, 0, q, 2 * q][origin]; // bottom, right, top, left
    turn = amount * 4 * q;
  } else throw new Error(`fill method ${method} isn't drawn yet`);
  const points: [number, number][] = [c, leave(c[0], c[1], from)];
  // the square's corners it passes
  const sign = clockwise ? -1 : 1;
  const corners = ([[0, 0], [1, 0], [1, 1], [0, 1]] as [number, number][])
    .filter(([s, t]) => s !== c[0] || t !== c[1])
    .map(([s, t]) => {
      let d = (Math.atan2(t - c[1], s - c[0]) - from) * sign;
      d = ((d % (4 * q)) + 4 * q) % (4 * q);
      return [d, s, t] as const;
    })
    .filter(([d]) => d > 1e-6 && d < turn - 1e-6)
    .sort((a, b) => a[0] - b[0]);
  for (const [, s, t] of corners) points.push([s, t]);
  points.push(leave(c[0], c[1], from + sign * turn));
  return points.map(([s, t]) => at(s, t));
}
