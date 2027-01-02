import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";

/**
 * What the walk's ground (ground.ts) leaves out that's still drawn between a camera and a face (the Unity walk's
 * CampusOccluders, hasu-campus #164: the gate's light strings across Ginko's face in her first talk with Kaho): stage 38's
 * additive and see-through meshes, the leaves of the story ground's sets (storyGround.ts `unwalked`), the cherry trees
 * (blossom.ts), the reference's trees (referenceFlora.ts). The story's cameras and the follow camera see them
 * (talkCamera.ts); nothing that finds a floor or plans a path meets them, and of what walks only she meets the trees'
 * trunks (ground.ts clearanceOf, #1038). What they answer, from two tests of its own: whether a ball touches one, and
 * where a line first meets one.
 */
export abstract class Occluder {
  private sphere = new THREE.Sphere();
  private ray = new THREE.Ray();
  private scratch = new THREE.Vector3();

  /** Whether one touches the ball. */
  protected abstract touches(sphere: THREE.Sphere): boolean;
  /** Where the ray (its direction of length 1) first meets one within `far`: its distance, or null. `side`: which faces count. */
  protected abstract first(ray: THREE.Ray, far: number, side: THREE.Side): number | null;
  abstract dispose(): void;

  /**
   * The first one on the line from `from` to `to`: its distance from `from`, or null (the follow camera's, in front of the
   * leaves). `side`: THREE.FrontSide for only the faces' fronts, so a line from inside one (a trunk she stands in) gets out.
   */
  hit(from: THREE.Vector3, to: THREE.Vector3, side: THREE.Side = THREE.DoubleSide): number | null {
    const d = this.scratch.copy(to).sub(from);
    const far = d.length();
    if (far < 1e-6) return null;
    return this.first(this.ray.set(from, d.divideScalar(far)), far, side);
  }

  /** Whether one is within `r` of a point (a camera's near clip in the leaves). */
  near(at: THREE.Vector3, r: number): boolean {
    return this.touches(this.sphere.set(at, r));
  }

  /**
   * The one nearest a face in front of it, seen from an eye: its distance from the face's middle, or null (Before). Over
   * the face, a ball of radius r, not only the line to its middle (the gate's light strings are ribbons 7.6 cm wide that a
   * ray to the middle slips past while they cross the face): the cone from the face's front to the eye in STEPS pieces
   * from the face out, each swept by a ball as wide as the cone where the piece starts (balls along it no further apart
   * than half that width, as Unity's sphere cast sweeps it), and the line itself.
   */
  before(face: THREE.Vector3, eye: THREE.Vector3, r: number): number | null {
    const d = eye.clone().sub(face);
    const len = d.length();
    if (len <= r) return null;
    const dir = d.divideScalar(len);
    const piece = (len - r) / STEPS;
    const at = new THREE.Vector3();
    for (let k = 0; k < STEPS; k++) {
      const a = r + piece * k;
      const rad = (r * (len - a)) / len;
      // (a piece in the open, by one ball round all of it)
      if (!this.touches(this.sphere.set(at.copy(face).addScaledVector(dir, a + piece / 2), piece / 2 + rad))) continue;
      const step = Math.max(rad / 2, MIN_STEP);
      for (let s = 0; s < piece; s += step) {
        if (this.touches(this.sphere.set(at.copy(face).addScaledVector(dir, a + s), rad))) return a + s;
      }
    }
    // (what's thinner than the last balls, near the eye: the line)
    const hit = this.first(this.ray.set(face.clone().addScaledVector(dir, r), dir), len - r, THREE.DoubleSide);
    return hit === null ? null : r + hit;
  }
}

/** One tree over a set of triangles in world space, as they stand when it's made. */
export class Occluders extends Occluder {
  private bvh: MeshBVH;
  private geometry: THREE.BufferGeometry;
  readonly triangles: number;

  /** From triangle soups in world space (each its positions, and its indices, or none: three vertices a triangle). */
  constructor(parts: { positions: Float32Array; indices?: Uint32Array | null }[]) {
    super();
    let vertices = 0, corners = 0;
    for (const p of parts) {
      vertices += p.positions.length / 3;
      corners += p.indices?.length ?? p.positions.length / 3;
    }
    const positions = new Float32Array(vertices * 3), indices = new Uint32Array(corners);
    let base = 0, at = 0;
    for (const p of parts) {
      positions.set(p.positions, base * 3);
      const n = p.positions.length / 3;
      if (p.indices) for (const i of p.indices) indices[at++] = base + i;
      else for (let i = 0; i < n; i++) indices[at++] = base + i;
      base += n;
    }
    this.triangles = corners / 3;
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    this.bvh = new MeshBVH(this.geometry);
  }

  /**
   * From the meshes under `roots` that `pick` takes (shown, not skinned; a BatchedMesh's every instance), in world space now.
   * null where none.
   */
  static fromMeshes(roots: THREE.Object3D[], pick: (mesh: THREE.Mesh) => boolean): Occluders | null {
    const parts: { positions: Float32Array; indices: Uint32Array | null }[] = [];
    // (shown under its root: whether the root's own parents show is the caller's, which may ask while they're hidden)
    const shown = (o: THREE.Object3D | null): boolean => !o || (o.visible && (roots.includes(o) || shown(o.parent)));
    const v = new THREE.Vector3(), m = new THREE.Matrix4();
    const soup = (g: THREE.BufferGeometry, world: THREE.Matrix4, start = 0, count = Infinity) => {
      const pos = g.getAttribute("position");
      const index = g.getIndex();
      const n = Math.min(count, (index ? index.count : pos.count) - start);
      const positions = new Float32Array(n * 3);
      // (a mirrored mesh's triangles turned back round, so their fronts face the way they're drawn: hit's FrontSide)
      const flip = world.determinant() < 0;
      for (let i = 0; i < n; i++) {
        v.fromBufferAttribute(pos, index ? index.getX(start + i) : start + i).applyMatrix4(world);
        const j = flip && i % 3 ? i + (i % 3 === 1 ? 1 : -1) : i;
        positions[j * 3] = v.x;
        positions[j * 3 + 1] = v.y;
        positions[j * 3 + 2] = v.z;
      }
      parts.push({ positions, indices: null });
    };
    for (const root of roots) {
      root.updateMatrixWorld(true);
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh || !shown(mesh) || !pick(mesh)) return;
        const batch = mesh as unknown as THREE.BatchedMesh;
        if (!batch.isBatchedMesh) return soup(mesh.geometry, mesh.matrixWorld);
        // (each instance's geometry, as the batch draws it: its range of the batch's shared buffers)
        for (let id = 0; id < batch.maxInstanceCount; id++) {
          let g: number;
          try {
            g = batch.getGeometryIdAt(id);
          } catch {
            continue; // (a deleted or unused instance)
          }
          const r = batch.getGeometryRangeAt(g);
          if (!r || !batch.getVisibleAt(id)) continue;
          batch.getMatrixAt(id, m);
          soup(batch.geometry, m.premultiply(batch.matrixWorld), r.start, r.count);
        }
      });
    }
    return parts.length ? new Occluders(parts) : null;
  }

  protected touches(sphere: THREE.Sphere): boolean {
    return this.bvh.intersectsSphere(sphere);
  }

  protected first(ray: THREE.Ray, far: number, side: THREE.Side): number | null {
    return this.bvh.raycastFirst(ray, side, 0, far)?.distance ?? null;
  }

  dispose() {
    this.geometry.dispose();
  }
}

/** How many pieces `before` sweeps the cone in, and its balls' closest spacing (m). */
const STEPS = 8;
const MIN_STEP = 0.02;

/** A material the walk's ground leaves out for being additive or see-through (ground.ts), which an occluder may be. */
export const seeThrough = (mesh: THREE.Mesh) =>
  (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).some((m) => m.visible && (m.userData.additive || (m.transparent && !m.depthWrite)));
