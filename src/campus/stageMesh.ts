import * as THREE from "three";

/**
 * The Unity walk's `StageMesh` (hasu-campus `Assets/Campus/Scripts/StageMesh.cs`), ported for the council room
 * (councilRoom.ts): flat faces batched into one mesh, drawn unlit. A coloured face's corners point into a palette, a
 * texture two pixels wide whose rows each hold a pair of colours, so a face can wash from one to the other or be shaded
 * by which way it faces; a patch's corners point into a story picture instead. In Unity's space (left-handed, y up):
 * the room mirrors it into the site's.
 */

export type V3 = THREE.Vector3;
/** A region of a picture: x, y from its bottom left, width, height (0–1), as Unity's Rect. */
export interface UvRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const ROWS = 64;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const RIGHT = v(1, 0, 0), UP = v(0, 1, 0), FORWARD = v(0, 0, 1), BACK = v(0, 0, -1), DOWN = v(0, -1, 0);

export class StageMesh {
  private points: number[] = [];
  private uv: number[] = [];
  private triangles: number[] = [];
  private rows = new Map<string, { row: number; a: number; b: number }>();

  /** Its faces as a geometry (positions, uvs, triangles). */
  toGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.points, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.triangles);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }

  /** The palette its coloured faces point into (a second colour of −1: two thirds of the first, its shade). */
  palette(): THREE.DataTexture {
    const data = new Uint8Array(2 * ROWS * 4);
    const put = (i: number, rgb: number, k = 1) => {
      data.set([Math.round(((rgb >> 16) & 255) * k), Math.round(((rgb >> 8) & 255) * k), Math.round((rgb & 255) * k), 255], i * 4);
    };
    for (const { row, a, b } of this.rows.values()) {
      put(row * 2, a);
      if (b < 0) put(row * 2 + 1, a, 0.67);
      else put(row * 2 + 1, b);
    }
    const tex = new THREE.DataTexture(data, 2, ROWS, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  private vertex(p: V3, rgb: number, shade = 0, to = -1) {
    const key = `${rgb},${to}`;
    let entry = this.rows.get(key);
    if (!entry) {
      if (this.rows.size >= ROWS) throw new Error("stage mesh palette is full");
      entry = { row: this.rows.size, a: rgb, b: to };
      this.rows.set(key, entry);
    }
    this.points.push(p.x, p.y, p.z);
    this.uv.push(0.25 + shade * 0.5, (entry.row + 0.5) / ROWS);
  }

  private triangle(a: number, b: number, c: number) {
    this.triangles.push(a, b, c);
  }

  /** A four-cornered face; the first edge can have another colour (`to`) for a wash across it. */
  quad(a: V3, b: V3, c: V3, d: V3, colour: number, to = -1) {
    const i = this.points.length / 3;
    const normal = new THREE.Vector3().crossVectors(b.clone().sub(a), d.clone().sub(a)).normalize();
    const shade = to < 0 ? 0.6 * Math.abs(normal.x) + 0.2 * Math.abs(normal.z) : 0;
    this.vertex(a, colour, shade, to);
    this.vertex(b, colour, shade, to);
    this.vertex(c, colour, to < 0 ? shade : 1, to);
    this.vertex(d, colour, to < 0 ? shade : 1, to);
    this.triangle(i, i + 1, i + 2);
    this.triangle(i, i + 2, i + 3);
  }

  /** A patch of a story picture (for a mesh drawn with that picture rather than the palette). */
  patch(a: V3, b: V3, c: V3, d: V3, r: UvRect) {
    const i = this.points.length / 3;
    for (const p of [a, b, c, d]) this.points.push(p.x, p.y, p.z);
    this.uv.push(r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height);
    this.triangle(i, i + 1, i + 2);
    this.triangle(i, i + 2, i + 3);
  }

  box(centre: V3, size: V3, side: number, top = -1) {
    const p = centre.clone().sub(size.clone().multiplyScalar(0.5));
    const w = RIGHT.clone().multiplyScalar(size.x), h = UP.clone().multiplyScalar(size.y), d = FORWARD.clone().multiplyScalar(size.z);
    const at = (...vs: V3[]) => vs.reduce((s, x) => s.add(x), p.clone());
    this.quad(at(), at(h), at(h, w), at(w), side);
    this.quad(at(d), at(w, d), at(w, d, h), at(d, h), side);
    this.quad(at(), at(d), at(d, h), at(h), side);
    this.quad(at(w), at(w, h), at(w, d, h), at(w, d), side);
    this.quad(at(h), at(h, d), at(h, d, w), at(h, w), top < 0 ? side : top);
    this.quad(at(), at(w), at(w, d), at(d), side);
  }

  /** A straight length of rail, trim or stem. */
  rod(a: V3, b: V3, radius: number, colour: number, sides = 6) {
    const axis = b.clone().sub(a).normalize();
    const u = new THREE.Vector3().crossVectors(axis, Math.abs(axis.y) > 0.9 ? RIGHT : UP).normalize();
    const w = new THREE.Vector3().crossVectors(axis, u);
    const first = this.points.length / 3;
    for (let k = 0; k < sides; k++) {
      const t = (k * 2 * Math.PI) / sides;
      const offset = u.clone().multiplyScalar(radius * Math.cos(t)).addScaledVector(w, radius * Math.sin(t));
      const shade = 0.5 - 0.5 * Math.cos(t);
      this.vertex(a.clone().add(offset), colour, shade);
      this.vertex(b.clone().add(offset), colour, shade);
      const i = first + k * 2, j = first + ((k + 1) % sides) * 2;
      this.triangle(i, j, j + 1);
      this.triangle(i, j + 1, i + 1);
    }
  }
}
