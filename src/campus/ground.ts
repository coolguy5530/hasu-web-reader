import * as THREE from "three";
import { MeshBVH, acceleratedRaycast } from "three-mesh-bvh";

/**
 * Where she can walk on the campus: one bounding volume tree (three-mesh-bvh) over the venue's solid surfaces in world
 * space, copied as the venue comes in (before LiveVenue batches its renderers). Its floor is whatever level surface is
 * under her feet within a step; its walls are whatever stands in her way at knee or chest height.
 *
 * Left out of it: the moving lights and their beams, effects, the sky, additive and see-through surfaces (light cones,
 * glows), and the far campus's base plane under everything (y −23, Ground_outfield_base): none of it is something to
 * stand on or bump into.
 */
const SKIP = /fixture|movingspot|beam|effect|sky|flare|laser|light|glow|outfield_base/i;

/** How high a step she climbs and how far down one she steps (m); her body's radius (m). */
export const STEP_UP = 0.45;
export const STEP_DOWN = 0.9;
export const RADIUS = 0.25;
/** A surface this level (normal's y) is floor; steeper is wall. */
const LEVEL = 0.6;

const DOWN = new THREE.Vector3(0, -1, 0);

export class Ground {
  private bvh: MeshBVH;
  private geometry: THREE.BufferGeometry;
  private mesh: THREE.Mesh;
  private caster = new THREE.Raycaster();
  private normal = new THREE.Vector3();
  readonly box = new THREE.Box3();

  /** From the venue's scene as loaded (its world matrices up to date). */
  constructor(scene: THREE.Object3D) {
    scene.updateMatrixWorld(true);
    const positions: number[] = [];
    const indices: number[] = [];
    const v = new THREE.Vector3();
    const path = (o: THREE.Object3D | null): string => (o ? `${path(o.parent)}/${o.name}` : "");
    const shown = (o: THREE.Object3D | null): boolean => !o || (o.visible && shown(o.parent));
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (mesh as THREE.Mesh & { isSkinnedMesh?: boolean }).isSkinnedMesh || !shown(mesh)) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (mats.every((m) => !m.visible || m.userData.additive || (m.transparent && !m.depthWrite))) return;
      if (SKIP.test(path(mesh))) return;
      const pos = mesh.geometry.getAttribute("position");
      if (!pos) return;
      const base = positions.length / 3;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        positions.push(v.x, v.y, v.z);
      }
      const index = mesh.geometry.getIndex();
      if (index) for (let i = 0; i < index.count; i++) indices.push(base + index.getX(i));
      else for (let i = 0; i < pos.count; i++) indices.push(base + i);
    });
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    this.geometry.setIndex(indices);
    this.bvh = new MeshBVH(this.geometry);
    this.geometry.boundsTree = this.bvh;
    this.geometry.computeBoundingBox();
    this.box.copy(this.geometry.boundingBox!);
    // a mesh that's never drawn, for the raycaster (it asks the tree through the geometry's boundsTree)
    this.mesh = new THREE.Mesh(this.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    this.mesh.raycast = acceleratedRaycast;
  }

  /** The floor's height under (x, z) for feet at y: the highest level surface within STEP_UP above and STEP_DOWN below. */
  floorAt(x: number, z: number, y: number): number | null {
    this.caster.set(new THREE.Vector3(x, y + STEP_UP, z), DOWN);
    this.caster.far = STEP_UP + STEP_DOWN;
    for (const h of this.caster.intersectObject(this.mesh, false)) {
      if (!h.face) continue;
      if (Math.abs(this.normal.copy(h.face.normal).y) >= LEVEL) return h.point.y;
    }
    return null;
  }

  /** The highest floor anywhere under (x, z) (to drop someone on the campus from above). */
  topAt(x: number, z: number): number | null {
    this.caster.set(new THREE.Vector3(x, this.box.max.y + 1, z), DOWN);
    this.caster.far = this.box.max.y - this.box.min.y + 2;
    for (const h of this.caster.intersectObject(this.mesh, false)) {
      if (h.face && Math.abs(h.face.normal.y) >= LEVEL) return h.point.y;
    }
    return null;
  }

  /**
   * How far she can go from `from` (feet) along the level direction `dir` (unit) before a wall, up to `far` (m), her
   * radius kept clear: rays at knee and chest height, and one each side of her, meet no steep surface sooner.
   */
  clearance(from: THREE.Vector3, dir: THREE.Vector3, far: number): number {
    let free = far;
    const side = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(RADIUS * 0.8);
    for (const up of [STEP_UP + 0.05, 1.1]) {
      for (const s of [0, 1, -1]) {
        const o = new THREE.Vector3(from.x + side.x * s, from.y + up, from.z + side.z * s);
        this.caster.set(o, dir);
        this.caster.far = far + RADIUS;
        for (const h of this.caster.intersectObject(this.mesh, false)) {
          if (!h.face || Math.abs(h.face.normal.y) >= LEVEL) continue;
          free = Math.min(free, Math.max(0, h.distance - RADIUS));
          break;
        }
      }
    }
    return free;
  }

  /**
   * The nearest open floor to (x, z) within `radius` (m): a spot with floor under it and room to step `room` m each
   * way (not in a flower bed or a hedge), searched in rings 0.5 m apart. null where there's none.
   */
  openSpotNear(x: number, z: number, radius = 8, room = 0.6): THREE.Vector3 | null {
    const dirs = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)];
    for (let r = 0; r <= radius; r += 0.5) {
      const n = r === 0 ? 1 : Math.ceil((2 * Math.PI * r) / 0.5);
      for (let k = 0; k < n; k++) {
        const a = (k / n) * 2 * Math.PI;
        const px = x + r * Math.cos(a), pz = z + r * Math.sin(a);
        const y = this.topAt(px, pz);
        if (y === null) continue;
        const p = new THREE.Vector3(px, y, pz);
        if (dirs.every((d) => this.clearance(p, d, room) >= room - 1e-3)) return p;
      }
    }
    return null;
  }

  /** The first surface the camera's line from `target` to `eye` meets, as a distance (the camera stays in front of it). */
  sightline(target: THREE.Vector3, eye: THREE.Vector3): number | null {
    const dir = eye.clone().sub(target);
    const far = dir.length();
    this.caster.set(target, dir.normalize());
    this.caster.far = far;
    const hit = this.caster.intersectObject(this.mesh, false)[0];
    return hit ? hit.distance : null;
  }

  dispose() {
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
