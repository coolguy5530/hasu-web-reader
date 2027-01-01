import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from "three";
import { MeshBVH } from "three-mesh-bvh";
import { gunzip, readPack, type PackPart } from "./packCodec";
import type { BuiltFloor } from "./ground";
import { cutGrounds, type Piece } from "./storyGroundLook";

/**
 * The campus walk's work that would hold up the page (referenceJobs.ts runs it in workers, referenceWorker.ts): unpacking
 * the reference's packs and making its leaf cut-outs' smaller versions, as its viewer's `image-worker.js` does (ported
 * line for line), and, the walk's own, a floor (ground.ts) with its bounding volume tree (the reference's pieces, the
 * story ground's), and the story ground's cuts (storyGroundLook.ts cutGrounds), which held up the page for 300 ms (#964).
 */

/** The alpha from which its shaders draw a leaf. */
const CUT = 102;

// ---- leaf cut-outs (image-worker.js; from the site's page/app.js, version of 2026-12-22) ------------------------------
// A plain mipmap of a cut-out thins out with distance; these keep the share of the picture that is not cut away.

/** Shrinks RGBA pixels, their colours weighted by alpha, so that none of what is cut away bleeds in. */
function shrink(src: ArrayLike<number>, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dw * dh * 4), sx = sw / dw, sy = sh / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0, g = 0, b = 0, a = 0, r0 = 0, g0 = 0, b0 = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
        const i = (yy * sw + xx) * 4, ai = src[i + 3];
        r += src[i] * ai; g += src[i + 1] * ai; b += src[i + 2] * ai; a += ai;
        r0 += src[i]; g0 += src[i + 1]; b0 += src[i + 2]; n++;
      }
      const o = (y * dw + x) * 4;
      if (a > 0) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; }
      else if (n > 0) { out[o] = r0 / n; out[o + 1] = g0 / n; out[o + 2] = b0 / n; }
      out[o + 3] = n > 0 ? a / n : 0;
    }
  }
  return out;
}
/** What a canvas makes of pixels, which the site drew them through: it stores colours multiplied by alpha, so where nothing shows they become black. */
function throughCanvas(px: Uint8ClampedArray): Uint8ClampedArray {
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    if (a === 255) continue;
    for (let k = i; k < i + 3; k++) px[k] = a ? Math.round((Math.round((px[k] * a) / 255) * 255) / a) : 0;
  }
  return px;
}
/** The share of pixels with an alpha of `least` or more. */
function coverage(px: ArrayLike<number>, least: number): number {
  let n = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i] >= least) n++;
  return n / (px.length / 4);
}

export interface Mip {
  data: Uint8Array;
  width: number;
  height: number;
}

/** Takes RGBA pixels of w × h, shrinks them to width × height, and returns that and all its mipmaps. */
export function leafMips(rgba: ArrayLike<number>, w: number, h: number, width: number, height: number): Mip[] {
  const top = throughCanvas(width === w && height === h ? new Uint8ClampedArray(rgba) : shrink(rgba, w, h, width, height)), levels: Mip[] = [];
  let px = new Float32Array(top);
  const whole = coverage(px, CUT);
  for (;;) {
    const out = new Uint8ClampedArray(px);
    if (levels.length) { // its alpha is scaled until it covers as much as the first
      let lo = 0.5, hi = 8;
      for (let i = 0; i < 12; i++) {
        const k = (lo + hi) / 2;
        if (coverage(px, CUT / k) < whole) lo = k;
        else hi = k;
      }
      for (let i = 3; i < out.length; i += 4) out[i] = px[i] * lo;
    }
    levels.push({ data: new Uint8Array(out.buffer), width, height });
    if (width <= 8 || height <= 4) return levels;
    const dw = width / 2, dh = height / 2, next = new Float32Array(dw * dh * 4), row = width * 4;
    for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
      const p = (y * 2 * width + x * 2) * 4, q = p + 4, r = p + row, s = r + 4, o = (y * dw + x) * 4;
      const a = px[p + 3], b = px[q + 3], c = px[r + 3], d = px[s + 3], sum = a + b + c + d;
      for (let k = 0; k < 3; k++) next[o + k] = sum > 0 ? (px[p + k] * a + px[q + k] * b + px[r + k] * c + px[s + k] * d) / sum : (px[p + k] + px[q + k] + px[r + k] + px[s + k]) / 4;
      next[o + 3] = sum / 4;
    }
    px = next; width = dw; height = dh;
  }
}

// ---- the packs (pack-codec.js) ------------------------------------------------------------------------------------------

/** A pack as it was downloaded: what readPack() makes of it, of the parts `ids` only. */
export async function unpack(buffer: ArrayBuffer, ids: readonly string[]): Promise<Map<string, PackPart>> {
  return readPack(await gunzip(buffer), ids);
}

/** The same for a leaf cut-out of width × height: it and all its mipmaps. */
export async function unpackLeaf(buffer: ArrayBuffer, id: string, width: number, height: number): Promise<Mip[]> {
  const part = (await unpack(buffer, [id])).get(id);
  if (!part?.px) throw new Error(`no leaf picture ${id}`);
  return leafMips(part.px.data, width, height, width, height);
}

// ---- a piece's floor (the walk's) ---------------------------------------------------------------------------------------

/** A piece's floor as ground.ts takes it (Ground.built). */
export type FloorData = BuiltFloor;

/**
 * A piece's model (its positions, three a vertex, and its corners) placed by `matrix` (the reference's, or null) and the
 * shift into the walk's space, its triangles turned so each faces the way it's drawn (a mirrored placement's turned
 * back), and its tree built.
 */
export function floor(position: Float32Array, corners: ArrayLike<number>, matrix: number[] | null, shift: [number, number, number], twoSided: boolean | Uint8Array): FloorData {
  const m = new Matrix4().makeTranslation(shift[0], shift[1], shift[2]);
  if (matrix) m.multiply(new Matrix4().fromArray(matrix));
  // (nothing to move it by: what's handed over is used as it is, ground.ts buildOffPage's own arrays)
  const still = !matrix && !shift[0] && !shift[1] && !shift[2];
  const n = position.length / 3, positions = still ? position : new Float32Array(n * 3), v = new Vector3();
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    v.set(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]);
    if (!still) {
      v.applyMatrix4(m);
      positions[i * 3] = v.x; positions[i * 3 + 1] = v.y; positions[i * 3 + 2] = v.z;
    }
    min[0] = Math.min(min[0], v.x); min[1] = Math.min(min[1], v.y); min[2] = Math.min(min[2], v.z);
    max[0] = Math.max(max[0], v.x); max[1] = Math.max(max[1], v.y); max[2] = Math.max(max[2], v.z);
  }
  const index = still && corners instanceof Uint32Array ? corners : Uint32Array.from(corners);
  if (m.determinant() < 0) for (let i = 0; i + 2 < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  const { roots, index: reordered } = MeshBVH.serialize(new MeshBVH(geometry), { cloneBuffers: false });
  return { positions, index: reordered as Uint32Array, twoSided: typeof twoSided === "boolean" ? new Uint8Array(n).fill(twoSided ? 1 : 0) : twoSided, roots, box: [...min, ...max] };
}

// ---- the story ground's cuts (the walk's) ------------------------------------------------------------------------------

/** A Piece as typed arrays, to move between the page and a worker (its positions in doubles going in, as the page's sums were). */
export interface TypedPiece {
  pos: Float32Array | Float64Array;
  nrm: Float32Array | Float64Array;
  uv0: Float32Array;
  uv1: Float32Array;
  col?: Float32Array;
  ind: Uint32Array;
}
const toPiece = (p: TypedPiece): Piece => ({
  pos: Array.from(p.pos), nrm: Array.from(p.nrm), uv0: Array.from(p.uv0), uv1: Array.from(p.uv1),
  ...(p.col ? { col: Array.from(p.col) } : {}), ind: Array.from(p.ind),
});
const toTyped = (p: Piece): TypedPiece => ({
  pos: Float32Array.from(p.pos), nrm: Float32Array.from(p.nrm), uv0: Float32Array.from(p.uv0), uv1: Float32Array.from(p.uv1),
  ...(p.col ? { col: Float32Array.from(p.col) } : {}), ind: Uint32Array.from(p.ind),
});

/** storyGroundLook.ts cutGrounds over typed pieces. */
export function storyCuts(ask: { courtyard: Float64Array; steps: Float64Array; gate: { piece: TypedPiece; paving: boolean }[]; grass: TypedPiece[] }) {
  const r = cutGrounds({ courtyard: ask.courtyard, steps: ask.steps, gate: ask.gate.map((g) => ({ piece: toPiece(g.piece), paving: g.paving })), grass: ask.grass.map(toPiece) });
  return { gate: r.gate.map(toTyped), grass: r.grass.map((g) => ({ off: toTyped(g.off), edge: toTyped(g.edge) })), kept: r.kept, grassKept: r.grassKept };
}
