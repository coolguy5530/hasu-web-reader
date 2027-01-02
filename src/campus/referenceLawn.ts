/**
 * The reference's grass blades on the ground the walk draws where it isn't the reference's (#1053). They root on its
 * height and lawn map (`t56`: red the ground's height, green lawn; their vertex shader stands each on `r − 0.02`), which
 * is the top of its ground meshes (campus.js isGround), with lawn where that top is grass: over the courtyard and the
 * gate the top to 1 cm on 84% of the texels with ground, and over its copies of the story's sets (`court_*`, `gate_*`)
 * lawn on 95% of their grass and 0.15% of the rest (2027-01-01, referenceLawn.test.mjs). The walk doesn't draw those
 * copies: it lays the story's own sets (storyGround.ts), fitted elsewhere (the courtyard turned 77°, its ground up to
 * 2.4 m off theirs), so the blades stood in the air or sank there.
 *
 * The walk's map over the story ground is made the same way from what it draws there: the top of the sets' ground and of
 * stage 38's ground that shows round it, lawn where that's grass. Where that top is the reference's own (within SAME) or
 * it had no ground, its map stays; where nothing's drawn over stage 38's ground the sets hide, no lawn. Pure: tested in
 * node.
 */

/** Where the map lies (the reference's space), its texels per metre and its size. */
export const LAWN_MAP = { x0: -240, z0: -131, scale: 5, width: 2380, height: 1410 } as const;
/** Below this the map has no ground (its −900: the blades' shader leaves the texel out). */
export const NO_GROUND = -800;
/** Two tops this near are the same ground (m): the map's half floats hold 8 mm at 8-16 m. */
export const SAME = 0.01;
/** Grass this near under another ground still shows over it (m): the courtyard's grass is drawn nearer than its road, which lies level with it to 2 mm (storyGroundLook.ts GRASS_OFFSET). */
export const LEVEL = 0.002;

/** Texels of the map: from (i0, j0), w × h. */
export interface Box { i0: number; j0: number; w: number; h: number }

/** The texel a point falls in (the reference's space), as the blades' shader finds it (`ivec2(st + .5)`). */
export const texelOf = (x: number, z: number): [number, number] =>
  [Math.floor((x - LAWN_MAP.x0) * LAWN_MAP.scale + 0.5), Math.floor((z - LAWN_MAP.z0) * LAWN_MAP.scale + 0.5)];

/** The texels over an area (the reference's space), within the map; null if it misses the map. */
export function boxOver(minX: number, maxX: number, minZ: number, maxZ: number): Box | null {
  const [a, b] = texelOf(minX, minZ), [c, d] = texelOf(maxX, maxZ);
  const i0 = Math.max(0, a), j0 = Math.max(0, b), i1 = Math.min(LAWN_MAP.width - 1, c), j1 = Math.min(LAWN_MAP.height - 1, d);
  return i1 < i0 || j1 < j0 ? null : { i0, j0, w: i1 - i0 + 1, h: j1 - j0 + 1 };
}

/** The box round both (either may be null). */
export function union(a: Box | null, b: Box | null): Box | null {
  if (!a || !b) return a ?? b;
  const i0 = Math.min(a.i0, b.i0), j0 = Math.min(a.j0, b.j0);
  return { i0, j0, w: Math.max(a.i0 + a.w, b.i0 + b.w) - i0, h: Math.max(a.j0 + a.h, b.j0 + b.h) - j0 };
}

/**
 * The top of the ground drawn over a box, and of its grass, at each texel's middle (−Infinity: none); and of the ground
 * the reference has there that the walk hides (stage 38's under the sets).
 */
export class GroundTop {
  readonly top: Float32Array;
  readonly grass: Float32Array;
  readonly hidden: Float32Array;
  readonly box: Box;

  constructor(box: Box) {
    this.box = box;
    this.top = new Float32Array(box.w * box.h).fill(-Infinity);
    this.grass = new Float32Array(box.w * box.h).fill(-Infinity);
    this.hidden = new Float32Array(box.w * box.h).fill(-Infinity);
  }

  /**
   * A piece's triangles (each corner's x, y, z, three to a triangle, the reference's space); `lawn`: it's grass; `hidden`:
   * the walk doesn't draw it.
   */
  add(tris: ArrayLike<number>, lawn: boolean, hidden = false) {
    const { box, grass } = this, top = hidden ? this.hidden : this.top, { x0, z0, scale } = LAWN_MAP;
    for (let k = 0; k + 8 < tris.length; k += 9) {
      const ax = tris[k], ay = tris[k + 1], az = tris[k + 2], bx = tris[k + 3], by = tris[k + 4], bz = tris[k + 5], cx = tris[k + 6], cy = tris[k + 7], cz = tris[k + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-12) continue; // (upright)
      const i0 = Math.max(box.i0, Math.ceil((Math.min(ax, bx, cx) - x0) * scale)), i1 = Math.min(box.i0 + box.w - 1, Math.floor((Math.max(ax, bx, cx) - x0) * scale));
      const j0 = Math.max(box.j0, Math.ceil((Math.min(az, bz, cz) - z0) * scale)), j1 = Math.min(box.j0 + box.h - 1, Math.floor((Math.max(az, bz, cz) - z0) * scale));
      for (let j = j0; j <= j1; j++) {
        const z = z0 + j / scale;
        for (let i = i0; i <= i1; i++) {
          const x = x0 + i / scale;
          const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, l3 = 1 - l1 - l2;
          if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
          const y = l1 * ay + l2 * by + l3 * cy, q = (j - box.j0) * box.w + (i - box.i0);
          if (y > top[q]) top[q] = y;
          if (lawn && !hidden && y > grass[q]) grass[q] = y;
        }
      }
    }
  }
}

/** What the map becomes over a box: its heights and lawn (1, 0; −1 where it stays the reference's). */
export interface Laid {
  box: Box;
  r: Float32Array;
  lawn: Int8Array;
}

/**
 * The map over `box` (the reference's heights there, `r`) with the ground drawn (`drawn`, over a box within it; null:
 * none, the reference's everywhere) laid on it. Where nothing's drawn and the reference's ground is one the walk hides,
 * no lawn: what's under it isn't in the map (its top only), so the blades' ground isn't known.
 */
export function layGround(box: Box, r: Float32Array, drawn: GroundTop | null): Laid {
  const n = box.w * box.h;
  const out: Laid = { box, r: Float32Array.from(r), lawn: new Int8Array(n).fill(-1) };
  if (!drawn) return out;
  const d = drawn.box;
  for (let j = 0; j < d.h; j++) {
    for (let i = 0; i < d.w; i++) {
      const s = drawn.top[j * d.w + i];
      const q = (j + d.j0 - box.j0) * box.w + (i + d.i0 - box.i0), was = r[q];
      if (was < NO_GROUND || Math.abs(s - was) <= SAME) continue;
      if (s === -Infinity) {
        if (Math.abs(drawn.hidden[j * d.w + i] - was) <= SAME) out.lawn[q] = 0;
        continue;
      }
      out.r[q] = s;
      out.lawn[q] = drawn.grass[j * d.w + i] >= s - LEVEL ? 1 : 0;
    }
  }
  return out;
}
