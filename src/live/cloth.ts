/**
 * Costume secondary physics for Link! Like! Love Live! models (hair, ribbons, neckties, collars,
 * accessories, and both bone-driven and vertex-mesh skirts).
 *
 * Reads the per-costume JSON exported by `scripts/export_live_cloth.py` (`live/cloth/<id>_cloth.json`),
 * covering every catalogued costume:
 *   - `system: "utj"` (203 costumes): UTJ SpringBone (UnityChan SpringBone 1.1) via
 *     `../engine/castSwap/utjSpringBone.ts`.
 *   - `system: "magica2"` (264 costumes): clean-room Position-Based Dynamics (Müller et al. 2007)
 *     particle solver driving both BoneCloth (`type: "bone"`) chains/meshes and MeshCloth
 *     (`type: "mesh"`) vertex skirts, colliding with sphere, uniform/tapered capsule, and plane
 *     body colliders. No third-party solver source is ported or redistributed here; parameters come
 *     from the game's exported costume data and are tuned against Unity PlayMode oracle trajectories.
 */
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  createUtjSpringBonesFromJson,
  type UtjClothJson,
  type UtjSpringBones,
} from "../engine/castSwap/utjSpringBone";

// ---- JSON schema ---------------------------------------------------------------------------------

export interface CurveParam {
  /** Base scalar value. */
  v: number;
  /** Optional 9-knot curve multiplier sampled uniformly over depth t in [0, 1]. */
  c?: number[];
}

export interface MagicaColliderJson {
  path: string;
  type: "sphere" | "capsule" | "plane";
  enabled: boolean;
  center: [number, number, number];
  size: [number, number, number];
  direction?: 0 | 1 | 2;
  reverseDirection?: boolean;
  radiusSeparation?: boolean;
  alignedOnCenter?: boolean;
}

export interface MagicaClothComponentJson {
  name: string;
  path: string;
  type: "bone" | "mesh";
  /** 0 = Line, 1 = MeshSequential, 2 = MeshSequentialLoop, 3 = MeshAutomatic */
  connectionMode: number;
  rotationalInterpolation: number;
  rootRotation: number;
  animationPoseRatio: number;
  blendWeight: number;
  gravity: number;
  gravityDirection: [number, number, number];
  gravityFalloff: number;
  damping: CurveParam;
  radius: CurveParam;
  roots?: string[];
  renderers?: string[];
  selection?: {
    maxConnectionDistance: number;
    positions: number[];
    attributes: number[];
  };
  inertia: {
    world: number;
    local: number;
    depth: number;
    centrifugal: number;
    moveLimit: number | null;
    rotLimit: number | null;
    particleLimit: number | null;
    teleportMode: number;
    teleportDistance: number;
    teleportRotation: number;
  };
  distance: { stiffness: CurveParam };
  tether: { compression: number };
  bending: { stiffness: number };
  angleRestoration: {
    enabled: boolean;
    stiffness: CurveParam;
    velocityAttenuation: number;
    gravityFalloff: number;
  };
  angleLimit: {
    enabled: boolean;
    limitAngle: CurveParam;
    stiffness: number;
  };
  motion: {
    useMaxDistance: boolean;
    maxDistance: CurveParam;
    useBackstop: boolean;
    backstopRadius: number;
    backstopDistance: CurveParam;
    stiffness: number;
  };
  spring: {
    enabled: boolean;
    power: number;
    limitDistance: number;
    normalLimitRatio: number;
  };
  collision: {
    /** 0 = None, 1 = Point, 2 = Edge */
    mode: number;
    friction: number;
    colliders: number[];
  };
}

export interface MagicaClothJson {
  v: number;
  costume: string;
  system: "magica2";
  colliders: MagicaColliderJson[];
  cloths: MagicaClothComponentJson[];
}

export type CostumeClothJson = UtjClothJson | MagicaClothJson;

export interface CostumeCloth {
  readonly system: "utj" | "magica2";
  readonly stats: { chains: number; particles: number; meshes: number; colliders: number };
  /** Step physics after the skeleton pose is updated for this frame. `dt <= 0` skips stepping. */
  update(dt: number): void;
  /** Snap particles back to the current posed rest configuration with zero velocity. */
  reset(): void;
  /** Restore rest transforms / original mesh vertices. */
  dispose(): void;
}

// ---- Path resolution (handles GLTFLoader name sanitizing & duplicate sibling names) -------------

/**
 * Record each node's original glTF name from `gltf.parser.json` into `userData.__origName`.
 * Survives `SkeletonUtils.clone`, allowing unambiguous resolution of duplicate sibling names
 * (`name#1`, `name#2`) exported by `scripts/export_live_cloth.py`.
 */
export function tagGltfOrigNames(gltf: GLTF): void {
  const json = gltf.parser?.json as { nodes?: { name?: string }[] } | undefined;
  const assoc = gltf.parser?.associations;
  if (!json?.nodes || !assoc) return;
  gltf.scene.traverse((o) => {
    const a = assoc.get(o) as { nodes?: number } | undefined;
    if (a?.nodes !== undefined) {
      const n = json.nodes![a.nodes]?.name;
      if (n !== undefined) o.userData.__origName = n;
    }
  });
}

function origNameOf(o: THREE.Object3D): string {
  return typeof o.userData.__origName === "string" ? o.userData.__origName : o.name;
}

function isSyntheticTwin(o: THREE.Object3D): boolean {
  return Boolean(o.userData.toonOutlineOf || o.userData.isOutline || o.userData.isDepthTwin);
}

/**
 * Build a path resolver matching `export_live_cloth.py` / `ClothExport.cs`:
 * paths are relative to the costume prefab root (`3d_costume_<id>`), with duplicate sibling names
 * disambiguated by `#<occ>` (0-based occurrence among earlier same-named siblings).
 */
export function buildCostumePathResolver(model: THREE.Object3D): (path: string) => THREE.Object3D | null {
  const exact = new Map<string, THREE.Object3D>();
  const sanitized = new Map<string, THREE.Object3D>();
  const sanitize = THREE.PropertyBinding.sanitizeNodeName;

  // Determine the prefab root (GLTFLoader wraps the prefab root node inside a Scene group)
  let root: THREE.Object3D = model;
  if (model.children.length === 1 && /^3d_costume_/.test(origNameOf(model.children[0]))) {
    root = model.children[0];
  }
  exact.set("", root);
  sanitized.set("", root);

  const walk = (parent: THREE.Object3D, prefix: string, sanPrefix: string) => {
    const counts = new Map<string, number>();
    const sanCounts = new Map<string, number>();
    for (const ch of parent.children) {
      // Skip outline / depth twin meshes inserted by gameToonMaterial.ts (not prefab hierarchy nodes)
      if (isSyntheticTwin(ch)) continue;
      const raw = origNameOf(ch);
      const occ = counts.get(raw) ?? 0;
      counts.set(raw, occ + 1);
      const seg = occ > 0 ? `${raw}#${occ}` : raw;
      const p = prefix ? `${prefix}/${seg}` : seg;
      exact.set(p, ch);

      const san = sanitize(raw);
      const socc = sanCounts.get(san) ?? 0;
      sanCounts.set(san, socc + 1);
      const sseg = socc > 0 ? `${san}#${socc}` : san;
      const sp = sanPrefix ? `${sanPrefix}/${sseg}` : sseg;
      if (!sanitized.has(sp)) sanitized.set(sp, ch);

      walk(ch, p, sp);
    }
  };
  walk(root, "", "");

  return (path: string) => {
    const hit = exact.get(path);
    if (hit) return hit;
    const sp = path
      .split("/")
      .map((seg) => {
        const hash = seg.lastIndexOf("#");
        if (hash > 0 && /^\d+$/.test(seg.slice(hash + 1))) {
          return `${sanitize(seg.slice(0, hash))}#${seg.slice(hash + 1)}`;
        }
        return sanitize(seg);
      })
      .join("/");
    return sanitized.get(sp) ?? null;
  };
}

// ---- Math helpers --------------------------------------------------------------------------------

function evalCurve(p: CurveParam | undefined, t: number): number {
  if (!p) return 0;
  const c = p.c;
  if (!c || c.length === 0) return p.v;
  const u = Math.max(0, Math.min(1, t)) * (c.length - 1);
  const i = Math.min(c.length - 2, Math.floor(u));
  const f = u - i;
  return p.v * (c[i] + (c[i + 1] - c[i]) * f);
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _vE = new THREE.Vector3();
const _vF = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _mA = new THREE.Matrix4();
const _m3 = new THREE.Matrix3();

/** Closest points on segments P0-P1 (param s) and Q0-Q1 (param t). Writes s,t into outST. */
function closestSegments(
  p0x: number, p0y: number, p0z: number,
  p1x: number, p1y: number, p1z: number,
  q0x: number, q0y: number, q0z: number,
  q1x: number, q1y: number, q1z: number,
  out: Float64Array,
): void {
  const d1x = p1x - p0x, d1y = p1y - p0y, d1z = p1z - p0z;
  const d2x = q1x - q0x, d2y = q1y - q0y, d2z = q1z - q0z;
  const rx = p0x - q0x, ry = p0y - q0y, rz = p0z - q0z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;
  let s = 0, t = 0;
  if (a <= 1e-12 && e <= 1e-12) {
    s = 0; t = 0;
  } else if (a <= 1e-12) {
    s = 0; t = Math.max(0, Math.min(1, f / e));
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-12) {
      t = 0; s = Math.max(0, Math.min(1, -c / a));
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      s = denom > 1e-12 ? Math.max(0, Math.min(1, (b * f - c * e) / denom)) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0; s = Math.max(0, Math.min(1, -c / a));
      } else if (t > 1) {
        t = 1; s = Math.max(0, Math.min(1, (b - c) / a));
      }
    }
  }
  out[0] = s;
  out[1] = t;
}

const _st = new Float64Array(2);

/** Parameter in [0, 1] of the point on segment a-b closest to (px, py, pz). */
function segmentParam(px: number, py: number, pz: number, a: THREE.Vector3, b: THREE.Vector3): number {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const ab2 = abx * abx + aby * aby + abz * abz;
  if (ab2 <= 1e-12) return 0;
  const u = ((px - a.x) * abx + (py - a.y) * aby + (pz - a.z) * abz) / ab2;
  return u < 0 ? 0 : u > 1 ? 1 : u;
}

// ---- Body colliders (sphere, uniform/tapered capsule, plane) ------------------------------------

class PbdCollider {
  readonly type: "sphere" | "capsule" | "plane";
  readonly enabled: boolean;
  // Local-space geometry
  readonly localA = new THREE.Vector3();
  readonly localB = new THREE.Vector3();
  readonly rA: number;
  readonly rB: number;
  // World-space cache updated per substep
  readonly worldA = new THREE.Vector3();
  readonly worldB = new THREE.Vector3();
  readonly worldNormal = new THREE.Vector3(0, 1, 0);
  worldRA = 0;
  worldRB = 0;
  /** Last frame's segment, to tell which side a particle came from (see collidePoint). */
  readonly prevA = new THREE.Vector3();
  readonly prevB = new THREE.Vector3();
  private hasPrev = false;

  constructor(readonly node: THREE.Object3D, data: MagicaColliderJson) {
    this.type = data.type;
    this.enabled = data.enabled;
    const cx = data.center[0], cy = data.center[1], cz = data.center[2];
    if (data.type === "sphere") {
      this.localA.set(cx, cy, cz);
      this.localB.set(cx, cy, cz);
      this.rA = data.size[0];
      this.rB = data.size[0];
    } else if (data.type === "capsule") {
      const dir = data.direction ?? 1;
      const sign = data.reverseDirection ? -1 : 1;
      const ax = dir === 0 ? sign : 0;
      const ay = dir === 1 ? sign : 0;
      const az = dir === 2 ? sign : 0;
      this.rA = data.size[0];
      this.rB = data.radiusSeparation ? data.size[1] : data.size[0];
      const len = Math.max(data.size[2], this.rA + this.rB);
      if (data.alignedOnCenter !== false) {
        const offA = this.rA - len * 0.5;
        const offB = len * 0.5 - this.rB;
        this.localA.set(cx + ax * offA, cy + ay * offA, cz + az * offA);
        this.localB.set(cx + ax * offB, cy + ay * offB, cz + az * offB);
      } else {
        const offA = this.rA;
        const offB = Math.max(this.rA, len - this.rB);
        this.localA.set(cx + ax * offA, cy + ay * offA, cz + az * offA);
        this.localB.set(cx + ax * offB, cy + ay * offB, cz + az * offB);
      }
    } else {
      // Plane: point at center, normal along local +Y
      this.localA.set(cx, cy, cz);
      this.localB.set(cx, cy, cz);
      this.rA = 0;
      this.rB = 0;
    }
  }

  updateWorld(): void {
    const m = this.node.matrixWorld;
    const sx = Math.hypot(m.elements[0], m.elements[1], m.elements[2]);
    const sy = Math.hypot(m.elements[4], m.elements[5], m.elements[6]);
    const sz = Math.hypot(m.elements[8], m.elements[9], m.elements[10]);
    const s = (sx + sy + sz) / 3 || 1;
    if (this.hasPrev) {
      this.prevA.copy(this.worldA);
      this.prevB.copy(this.type === "capsule" ? this.worldB : this.worldA);
    }
    this.worldA.copy(this.localA).applyMatrix4(m);
    if (this.type === "capsule") {
      this.worldB.copy(this.localB).applyMatrix4(m);
      this.worldRA = this.rA * s;
      this.worldRB = this.rB * s;
    } else if (this.type === "sphere") {
      this.worldRA = this.rA * s;
      this.worldRB = this.worldRA;
    } else {
      this.worldNormal.set(m.elements[4], m.elements[5], m.elements[6]).normalize();
    }
    // No history yet, or the body jumped (a stream teleport): there is no side to come from
    if (!this.hasPrev || this.prevA.distanceToSquared(this.worldA) > 0.25 * s * s) this.settlePrev();
    this.hasPrev = true;
  }

  /**
   * Make the current pose the "previous" one. Colliders hold one pose per frame, so after the
   * frame's first substep the particles' previous positions are already measured against it.
   */
  settlePrev(): void {
    this.prevA.copy(this.worldA);
    this.prevB.copy(this.type === "capsule" ? this.worldB : this.worldA);
  }

  /** Forget last frame's pose (after a reset). */
  resetPrev(): void {
    this.hasPrev = false;
  }

  /**
   * Push a single point particle out of this collider. Returns true if a collision occurred.
   * With `prevPos` (the particle's position before this step), a particle that crossed the
   * collider's axis this step (a fast kick sweeping a thigh through the skirt) is pushed back out on
   * the side it came from, measured against the collider's previous pose, instead of out the back.
   */
  collidePoint(pos: Float32Array, idx3: number, pRadius: number, prevPos?: Float32Array): boolean {
    const px = pos[idx3], py = pos[idx3 + 1], pz = pos[idx3 + 2];
    if (this.type === "plane") {
      const d = (px - this.worldA.x) * this.worldNormal.x +
                (py - this.worldA.y) * this.worldNormal.y +
                (pz - this.worldA.z) * this.worldNormal.z;
      if (d < pRadius) {
        const push = pRadius - d;
        pos[idx3] = px + this.worldNormal.x * push;
        pos[idx3 + 1] = py + this.worldNormal.y * push;
        pos[idx3 + 2] = pz + this.worldNormal.z * push;
        return true;
      }
      return false;
    }
    // Sphere or tapered capsule: the closest point q on the segment (a sphere's has zero length)
    const b = this.type === "capsule" ? this.worldB : this.worldA;
    let u = segmentParam(px, py, pz, this.worldA, b);
    const qx = this.worldA.x + (b.x - this.worldA.x) * u;
    const qy = this.worldA.y + (b.y - this.worldA.y) * u;
    const qz = this.worldA.z + (b.z - this.worldA.z) * u;
    let dx = px - qx, dy = py - qy, dz = pz - qz;
    const minD = this.worldRA + (this.worldRB - this.worldRA) * u + pRadius;
    let d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= minD * minD) return false;
    if (prevPos) {
      const ox = prevPos[idx3], oy = prevPos[idx3 + 1], oz = prevPos[idx3 + 2];
      u = segmentParam(ox, oy, oz, this.prevA, this.prevB);
      const ex = ox - (this.prevA.x + (this.prevB.x - this.prevA.x) * u);
      const ey = oy - (this.prevA.y + (this.prevB.y - this.prevA.y) * u);
      const ez = oz - (this.prevA.z + (this.prevB.z - this.prevA.z) * u);
      if (dx * ex + dy * ey + dz * ez < 0 || d2 < 1e-12) {
        dx = ex; dy = ey; dz = ez;
        d2 = dx * dx + dy * dy + dz * dz;
      }
    }
    if (d2 < 1e-12) return false;
    const scale = minD / Math.sqrt(d2);
    pos[idx3] = qx + dx * scale;
    pos[idx3 + 1] = qy + dy * scale;
    pos[idx3 + 2] = qz + dz * scale;
    return true;
  }

  /** Push a cloth edge (i0, i1) out of a sphere or tapered capsule (mode 2 collision). */
  collideEdge(
    pos: Float32Array, invMass: Float32Array,
    i0: number, i1: number, r0: number, r1: number,
  ): boolean {
    if (this.type === "plane") return false;
    const w0 = invMass[i0], w1 = invMass[i1];
    if (w0 === 0 && w1 === 0) return false;
    const o0 = i0 * 3, o1 = i1 * 3;
    const p0x = pos[o0], p0y = pos[o0 + 1], p0z = pos[o0 + 2];
    const p1x = pos[o1], p1y = pos[o1 + 1], p1z = pos[o1 + 2];
    const bx = this.type === "capsule" ? this.worldB.x : this.worldA.x;
    const by = this.type === "capsule" ? this.worldB.y : this.worldA.y;
    const bz = this.type === "capsule" ? this.worldB.z : this.worldA.z;
    closestSegments(p0x, p0y, p0z, p1x, p1y, p1z, this.worldA.x, this.worldA.y, this.worldA.z, bx, by, bz, _st);
    const s = _st[0], u = _st[1];
    const cx = p0x + (p1x - p0x) * s, cy = p0y + (p1y - p0y) * s, cz = p0z + (p1z - p0z) * s;
    const qx = this.worldA.x + (bx - this.worldA.x) * u;
    const qy = this.worldA.y + (by - this.worldA.y) * u;
    const qz = this.worldA.z + (bz - this.worldA.z) * u;
    const dx = cx - qx, dy = cy - qy, dz = cz - qz;
    const minD = (this.worldRA + (this.worldRB - this.worldRA) * u) + (r0 + (r1 - r0) * s);
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= minD * minD || d2 < 1e-12) return false;
    const d = Math.sqrt(d2);
    const corr = minD - d;
    const nx = dx / d, ny = dy / d, nz = dz / d;
    // Skip contacts near a fixed endpoint where dividing by s^2 would launch the free end,
    // and cap lever gain to 1x so edge collisions cannot inject high-frequency impulses.
    if ((w0 === 0 && s < 0.2) || (w1 === 0 && s > 0.8)) return false;
    const k0 = (1 - s) * w0, k1 = s * w1;
    const denom = Math.max(0.25, k0 * (1 - s) + k1 * s);
    const f0 = Math.min(corr, (k0 / denom) * corr);
    const f1 = Math.min(corr, (k1 / denom) * corr);
    pos[o0] += nx * f0; pos[o0 + 1] += ny * f0; pos[o0 + 2] += nz * f0;
    pos[o1] += nx * f1; pos[o1 + 1] += ny * f1; pos[o1 + 2] += nz * f1;
    return true;
  }
}

// ---- Core PBD Cloth System (shared math for BoneCloth & MeshCloth) -------------------------------

const SUBSTEP_HZ = 60;
const SUBSTEP_DT = 1 / SUBSTEP_HZ;
const MAX_SUBSTEPS = 3;
const PBD_ITERS = 4;

interface EdgeConstraint {
  a: number;
  b: number;
  restLen: number;
  stiffness: number;
  isParentChild: boolean;
}

/**
 * Shared Position-Based Dynamics particle state for one MagicaCloth component (BoneCloth or MeshCloth).
 */
class PbdParticleSystem {
  readonly count: number;
  readonly pos: Float32Array;
  readonly prevPos: Float32Array;
  readonly animPos: Float32Array;
  readonly animNormal: Float32Array;
  /** Positions at the start of the current substep (collisions tell which side a particle came from). */
  readonly stepStart: Float32Array;
  readonly invMass: Float32Array;
  readonly depth: Float32Array;
  readonly parentIdx: Int32Array;
  readonly rootIdx: Int32Array;
  readonly restParentLen: Float32Array;
  readonly restRootLen: Float32Array;
  readonly dampingPerParticle: Float32Array;
  readonly radiusPerParticle: Float32Array;
  readonly angleRestoreK: Float32Array;
  readonly angleLimitCos: Float32Array;
  readonly maxDistPerParticle: Float32Array;
  readonly backstopDistPerParticle: Float32Array;
  readonly edges: EdgeConstraint[] = [];
  readonly colliders: PbdCollider[];
  readonly lastRootPos = new THREE.Vector3(NaN, NaN, NaN);
  readonly lastRootRot = new THREE.Quaternion();
  readonly rootDelta = new THREE.Vector3();
  lastSubDt = SUBSTEP_DT;
  needsReset = true;

  constructor(
    count: number,
    readonly cfg: MagicaClothComponentJson,
    readonly hostNode: THREE.Object3D,
    colliders: PbdCollider[],
  ) {
    this.count = count;
    this.pos = new Float32Array(count * 3);
    this.prevPos = new Float32Array(count * 3);
    this.animPos = new Float32Array(count * 3);
    this.animNormal = new Float32Array(count * 3);
    this.stepStart = new Float32Array(count * 3);
    this.invMass = new Float32Array(count);
    this.depth = new Float32Array(count);
    this.parentIdx = new Int32Array(count).fill(-1);
    this.rootIdx = new Int32Array(count).fill(-1);
    this.restParentLen = new Float32Array(count);
    this.restRootLen = new Float32Array(count);
    this.dampingPerParticle = new Float32Array(count);
    this.radiusPerParticle = new Float32Array(count);
    this.angleRestoreK = new Float32Array(count);
    this.angleLimitCos = new Float32Array(count).fill(-2); // -2 = disabled
    this.maxDistPerParticle = new Float32Array(count).fill(-1);
    this.backstopDistPerParticle = new Float32Array(count).fill(-1);
    this.colliders = colliders;
  }

  bakePerParticleCurves(): void {
    const { cfg } = this;
    for (let i = 0; i < this.count; i++) {
      const t = this.depth[i];
      this.dampingPerParticle[i] = Math.max(0, Math.min(1, evalCurve(cfg.damping, t)));
      this.radiusPerParticle[i] = Math.max(0, evalCurve(cfg.radius, t));
      this.angleRestoreK[i] = cfg.angleRestoration.enabled
        ? Math.max(0, Math.min(1, evalCurve(cfg.angleRestoration.stiffness, t)))
        : 0;
      if (cfg.angleLimit.enabled) {
        const deg = Math.max(0, Math.min(179, evalCurve(cfg.angleLimit.limitAngle, t)));
        this.angleLimitCos[i] = Math.cos((deg * Math.PI) / 180);
      }
      if (cfg.motion.useMaxDistance) {
        this.maxDistPerParticle[i] = Math.max(0, evalCurve(cfg.motion.maxDistance, t));
      }
      if (cfg.motion.useBackstop) {
        this.backstopDistPerParticle[i] = Math.max(0, evalCurve(cfg.motion.backstopDistance, t));
      }
    }
  }

  snapToAnim(): void {
    this.pos.set(this.animPos);
    this.prevPos.set(this.animPos);
    this.lastSubDt = SUBSTEP_DT;
    this.needsReset = false;
  }

  checkTeleport(scale: number): boolean {
    const p = _vA.setFromMatrixPosition(this.hostNode.matrixWorld);
    const q = _qA.setFromRotationMatrix(_mA.extractRotation(this.hostNode.matrixWorld));
    const maxD = (this.cfg.inertia.teleportDistance || 0.5) * scale;
    const maxA = ((this.cfg.inertia.teleportRotation || 90) * Math.PI) / 180;
    let jumped = false;
    if (!Number.isFinite(this.lastRootPos.x)) {
      jumped = true;
      this.rootDelta.set(0, 0, 0);
    } else {
      this.rootDelta.copy(p).sub(this.lastRootPos);
      if (this.rootDelta.lengthSq() > maxD * maxD || q.angleTo(this.lastRootRot) > maxA) {
        jumped = true;
        this.rootDelta.set(0, 0, 0);
      }
    }
    this.lastRootPos.copy(p);
    this.lastRootRot.copy(q);
    if (jumped) this.needsReset = true;
    return jumped;
  }

  stepSub(dt: number, scale: number): void {
    const { cfg, count, pos, prevPos, animPos, invMass } = this;
    const gx = cfg.gravityDirection[0] * cfg.gravity * scale;
    const gy = cfg.gravityDirection[1] * cfg.gravity * scale;
    const gz = cfg.gravityDirection[2] * cfg.gravity * scale;
    const dt2 = dt * dt;
    const dtScale = dt * SUBSTEP_HZ;
    const dtRatio = Math.max(0.5, Math.min(2.0, dt / this.lastSubDt));
    this.lastSubDt = dt;
    const worldInertia = Math.max(0, Math.min(1, cfg.inertia.world));
    const moveShift = 1 - worldInertia;
    const speedLimit = (cfg.inertia.particleLimit ?? 5.0) * scale;
    const maxDisp = speedLimit * dt;
    const maxDisp2 = maxDisp * maxDisp;
    const animPull = Math.max(0, Math.min(1, cfg.animationPoseRatio));
    const springK = cfg.spring.enabled ? Math.max(0, Math.min(0.15, cfg.spring.power * 0.35)) : 0;

    // 1. Predict positions via damped Verlet integration
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      if (invMass[i] === 0) {
        pos[o] = animPos[o];
        pos[o + 1] = animPos[o + 1];
        pos[o + 2] = animPos[o + 2];
        prevPos[o] = animPos[o];
        prevPos[o + 1] = animPos[o + 1];
        prevPos[o + 2] = animPos[o + 2];
        continue;
      }
      // Shift with root when worldInertia < 1 so fast stage travel doesn't blow cloth backwards
      if (moveShift > 0) {
        pos[o] += this.rootDelta.x * moveShift;
        pos[o + 1] += this.rootDelta.y * moveShift;
        pos[o + 2] += this.rootDelta.z * moveShift;
        prevPos[o] += this.rootDelta.x * moveShift;
        prevPos[o + 1] += this.rootDelta.y * moveShift;
        prevPos[o + 2] += this.rootDelta.z * moveShift;
      }
      // Exponential velocity damping calibrated against Unity PlayMode oracle (60 Hz substeps)
      const damp = Math.pow(Math.max(0.01, 1 - this.dampingPerParticle[i]), dt * 6.0) * dtRatio;
      let vx = (pos[o] - prevPos[o]) * damp;
      let vy = (pos[o + 1] - prevPos[o + 1]) * damp;
      let vz = (pos[o + 2] - prevPos[o + 2]) * damp;
      const v2 = vx * vx + vy * vy + vz * vz;
      if (v2 > maxDisp2) {
        const s = maxDisp / Math.sqrt(v2);
        vx *= s; vy *= s; vz *= s;
      }
      const gScale = 1 - Math.max(0, Math.min(1, cfg.gravityFalloff)) * (1 - this.depth[i]);
      prevPos[o] = pos[o];
      prevPos[o + 1] = pos[o + 1];
      prevPos[o + 2] = pos[o + 2];
      pos[o] += vx + gx * gScale * dt2;
      pos[o + 1] += vy + gy * gScale * dt2;
      pos[o + 2] += vz + gz * gScale * dt2;

      // Gentle pull toward animated pose (animationPoseRatio + springConstraint)
      const pull = Math.min(0.25, (animPull * 0.02 + springK) * dtScale);
      if (pull > 0) {
        pos[o] += (animPos[o] - pos[o]) * pull;
        pos[o + 1] += (animPos[o + 1] - pos[o + 1]) * pull;
        pos[o + 2] += (animPos[o + 2] - pos[o + 2]) * pull;
      }
    }
    // Root delta applied once per substep (split across substeps if multiple)
    this.rootDelta.set(0, 0, 0);
    // prevPos is nudged during the iterations (restoration velocity attenuation, friction)
    this.stepStart.set(prevPos);

    const colMode = cfg.collision.mode;
    const friction = Math.max(0, Math.min(1, cfg.collision.friction));
    const useTether = cfg.tether.compression > 0;
    const angleLimitStiff = Math.max(0, Math.min(1, cfg.angleLimit.stiffness));
    const motionStiff = Math.max(0, Math.min(1, cfg.motion.stiffness));

    // 2. PBD Constraint projection iterations
    for (let iter = 0; iter < PBD_ITERS; iter++) {
      // 2a. Angle restoration (pull child toward parent + animated bone direction * restLen)
      const velAtten = Math.max(0, Math.min(1, cfg.angleRestoration.velocityAttenuation));
      for (let i = 0; i < count; i++) {
        const p = this.parentIdx[i];
        if (p < 0 || invMass[i] === 0) continue;
        const k = this.angleRestoreK[i];
        if (k <= 0) continue;
        const o = i * 3, po = p * 3;
        const ax = animPos[o] - animPos[po];
        const ay = animPos[o + 1] - animPos[po + 1];
        const az = animPos[o + 2] - animPos[po + 2];
        const tx = pos[po] + ax, ty = pos[po + 1] + ay, tz = pos[po + 2] + az;
        const alpha = 1 - Math.pow(Math.max(0.01, 1 - k * 0.16 * dtScale), 1 / PBD_ITERS);
        const dx = (tx - pos[o]) * alpha;
        const dy = (ty - pos[o + 1]) * alpha;
        const dz = (tz - pos[o + 2]) * alpha;
        pos[o] += dx;
        pos[o + 1] += dy;
        pos[o + 2] += dz;
        if (velAtten > 0) {
          // Attenuate velocity introduced by restoration so chains settle cleanly without ringing
          prevPos[o] += dx * velAtten;
          prevPos[o + 1] += dy * velAtten;
          prevPos[o + 2] += dz * velAtten;
        }
      }

      // 2b. Distance constraints (structural + lateral + bending)
      for (let e = 0; e < this.edges.length; e++) {
        const edge = this.edges[e];
        const wa = invMass[edge.a], wb = invMass[edge.b];
        const wsum = wa + wb;
        if (wsum === 0) continue;
        const oa = edge.a * 3, ob = edge.b * 3;
        const dx = pos[ob] - pos[oa], dy = pos[ob + 1] - pos[oa + 1], dz = pos[ob + 2] - pos[oa + 2];
        const d = Math.hypot(dx, dy, dz);
        if (d < 1e-9) continue;
        const target = edge.restLen * scale;
        const diff = ((d - target) / d) * edge.stiffness;
        if (edge.isParentChild) {
          // Keep bone chain inextensible from parent -> child
          const fa = wa === 0 ? 0 : 0.15;
          const fb = 1 - fa;
          pos[oa] += dx * diff * fa; pos[oa + 1] += dy * diff * fa; pos[oa + 2] += dz * diff * fa;
          pos[ob] -= dx * diff * fb; pos[ob + 1] -= dy * diff * fb; pos[ob + 2] -= dz * diff * fb;
        } else {
          const fa = wa / wsum, fb = wb / wsum;
          pos[oa] += dx * diff * fa; pos[oa + 1] += dy * diff * fa; pos[oa + 2] += dz * diff * fa;
          pos[ob] -= dx * diff * fb; pos[ob + 1] -= dy * diff * fb; pos[ob + 2] -= dz * diff * fb;
        }
      }

      // 2c. Angle limit cone clamp around animated bone direction
      if (cfg.angleLimit.enabled) {
        for (let i = 0; i < count; i++) {
          const p = this.parentIdx[i];
          const minCos = this.angleLimitCos[i];
          if (p < 0 || invMass[i] === 0 || minCos < -1) continue;
          const o = i * 3, po = p * 3;
          let ax = animPos[o] - animPos[po];
          let ay = animPos[o + 1] - animPos[po + 1];
          let az = animPos[o + 2] - animPos[po + 2];
          const alen = Math.hypot(ax, ay, az);
          if (alen < 1e-6) continue;
          ax /= alen; ay /= alen; az /= alen;
          const cx = pos[o] - pos[po], cy = pos[o + 1] - pos[po + 1], cz = pos[o + 2] - pos[po + 2];
          const clen = Math.hypot(cx, cy, cz);
          if (clen < 1e-6) continue;
          const dot = (cx * ax + cy * ay + cz * az) / clen;
          if (dot >= minCos) continue;
          // Project current vector onto the cone surface at angle acos(minCos)
          const px = cx - ax * (dot * clen);
          const py = cy - ay * (dot * clen);
          const pz = cz - az * (dot * clen);
          const plen = Math.hypot(px, py, pz);
          const sinA = Math.sqrt(Math.max(0, 1 - minCos * minCos));
          let tx: number, ty: number, tz: number;
          if (plen > 1e-6) {
            const k = (sinA * clen) / plen;
            tx = pos[po] + ax * (minCos * clen) + px * k;
            ty = pos[po + 1] + ay * (minCos * clen) + py * k;
            tz = pos[po + 2] + az * (minCos * clen) + pz * k;
          } else {
            tx = pos[po] + ax * clen; ty = pos[po + 1] + ay * clen; tz = pos[po + 2] + az * clen;
          }
          pos[o] += (tx - pos[o]) * angleLimitStiff;
          pos[o + 1] += (ty - pos[o + 1]) * angleLimitStiff;
          pos[o + 2] += (tz - pos[o + 2]) * angleLimitStiff;
        }
      }

      // 2d. Tether constraint (prevent over-stretching away from fixed root)
      if (useTether) {
        for (let i = 0; i < count; i++) {
          const r = this.rootIdx[i];
          if (r < 0 || invMass[i] === 0) continue;
          const o = i * 3, ro = r * 3;
          const dx = pos[o] - pos[ro], dy = pos[o + 1] - pos[ro + 1], dz = pos[o + 2] - pos[ro + 2];
          const d = Math.hypot(dx, dy, dz);
          const maxLen = this.restRootLen[i] * scale * 1.05;
          if (d > maxLen && d > 1e-6) {
            const s = maxLen / d;
            pos[o] = pos[ro] + dx * s;
            pos[o + 1] = pos[ro + 1] + dy * s;
            pos[o + 2] = pos[ro + 2] + dz * s;
          }
        }
      }

      // 2e. Motion constraints (maxDistance sphere + backstop plane along animated outward normal)
      if (cfg.motion.useMaxDistance || cfg.motion.useBackstop) {
        for (let i = 0; i < count; i++) {
          if (invMass[i] === 0) continue;
          const o = i * 3;
          if (cfg.motion.useMaxDistance) {
            const maxD = this.maxDistPerParticle[i] * scale;
            const dx = pos[o] - animPos[o], dy = pos[o + 1] - animPos[o + 1], dz = pos[o + 2] - animPos[o + 2];
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > maxD * maxD && d2 > 1e-12) {
              const s = (maxD / Math.sqrt(d2));
              const tx = animPos[o] + dx * s, ty = animPos[o + 1] + dy * s, tz = animPos[o + 2] + dz * s;
              pos[o] += (tx - pos[o]) * motionStiff;
              pos[o + 1] += (ty - pos[o + 1]) * motionStiff;
              pos[o + 2] += (tz - pos[o + 2]) * motionStiff;
            }
          }
          if (cfg.motion.useBackstop) {
            const nx = this.animNormal[o], ny = this.animNormal[o + 1], nz = this.animNormal[o + 2];
            const n2 = nx * nx + ny * ny + nz * nz;
            if (n2 > 0.25) {
              const bDist = this.backstopDistPerParticle[i] * scale;
              const dx = pos[o] - animPos[o], dy = pos[o + 1] - animPos[o + 1], dz = pos[o + 2] - animPos[o + 2];
              const proj = dx * nx + dy * ny + dz * nz;
              if (proj < -bDist) {
                const push = (-bDist - proj) * motionStiff;
                pos[o] += nx * push;
                pos[o + 1] += ny * push;
                pos[o + 2] += nz * push;
              }
            }
          }
        }
      }

      // 2f. Body collider collision (point + optional edge)
      if (colMode > 0 && this.colliders.length > 0) {
        for (let c = 0; c < this.colliders.length; c++) {
          const col = this.colliders[c];
          if (!col.enabled) continue;
          for (let i = 0; i < count; i++) {
            if (invMass[i] === 0) continue;
            const o = i * 3;
            const hit = col.collidePoint(pos, o, this.radiusPerParticle[i] * scale, this.stepStart);
            if (hit && friction > 0 && iter === PBD_ITERS - 1) {
              prevPos[o] += (pos[o] - prevPos[o]) * friction * 0.5;
              prevPos[o + 1] += (pos[o + 1] - prevPos[o + 1]) * friction * 0.5;
              prevPos[o + 2] += (pos[o + 2] - prevPos[o + 2]) * friction * 0.5;
            }
          }
          if (colMode === 2) {
            for (let e = 0; e < this.edges.length; e++) {
              const edge = this.edges[e];
              if (!edge.isParentChild && edge.stiffness < 0.4) continue;
              const hit = col.collideEdge(
                pos, invMass, edge.a, edge.b,
                this.radiusPerParticle[edge.a] * scale,
                this.radiusPerParticle[edge.b] * scale,
              );
              if (hit && friction > 0 && iter === PBD_ITERS - 1) {
                const fr = friction * 0.5;
                if (invMass[edge.a] > 0) {
                  const oa = edge.a * 3;
                  prevPos[oa] += (pos[oa] - prevPos[oa]) * fr;
                  prevPos[oa + 1] += (pos[oa + 1] - prevPos[oa + 1]) * fr;
                  prevPos[oa + 2] += (pos[oa + 2] - prevPos[oa + 2]) * fr;
                }
                if (invMass[edge.b] > 0) {
                  const ob = edge.b * 3;
                  prevPos[ob] += (pos[ob] - prevPos[ob]) * fr;
                  prevPos[ob + 1] += (pos[ob + 1] - prevPos[ob + 1]) * fr;
                  prevPos[ob + 2] += (pos[ob + 2] - prevPos[ob + 2]) * fr;
                }
              }
            }
          }
        }
      }
    }

    // Final exact parent-child length projection for BoneCloth so rigid bone segments never stretch
    if (cfg.type === "bone") {
      for (let i = 0; i < count; i++) {
        const p = this.parentIdx[i];
        if (p < 0 || invMass[i] === 0) continue;
        const o = i * 3, po = p * 3;
        const dx = pos[o] - pos[po], dy = pos[o + 1] - pos[po + 1], dz = pos[o + 2] - pos[po + 2];
        const d = Math.hypot(dx, dy, dz);
        if (d > 1e-6) {
          const s = (this.restParentLen[i] * scale) / d;
          pos[o] = pos[po] + dx * s;
          pos[o + 1] = pos[po + 1] + dy * s;
          pos[o + 2] = pos[po + 2] + dz * s;
        }
      }
    }
  }
}

// ---- BoneCloth (clothType: 1) --------------------------------------------------------------------

interface BoneNodeEntry {
  node: THREE.Object3D;
  restLocalQ: THREE.Quaternion;
  restChildDirLocal: THREE.Vector3 | null;
  primaryChildIdx: number;
  chainId: number;
  chainDepth: number;
}

class BoneClothSim {
  readonly sys: PbdParticleSystem;
  readonly entries: BoneNodeEntry[] = [];

  constructor(
    cfg: MagicaClothComponentJson,
    hostNode: THREE.Object3D,
    /** One per `roots` entry; null where the path didn't resolve (a gap, so its neighbours stay unjoined). */
    rootNodes: (THREE.Object3D | null)[],
    colliders: PbdCollider[],
  ) {
    // Collect selection attributes in world space (at rest) to honor fixed/invalid bone flags
    const selPoints: { pos: THREE.Vector3; attr: number }[] = [];
    if (cfg.selection && cfg.selection.positions.length >= 3) {
      const sp = cfg.selection.positions;
      const sa = cfg.selection.attributes;
      for (let i = 0; i < sa.length && i * 3 + 2 < sp.length; i++) {
        selPoints.push({
          pos: new THREE.Vector3(sp[i * 3], sp[i * 3 + 1], sp[i * 3 + 2]).applyMatrix4(hostNode.matrixWorld),
          attr: sa[i],
        });
      }
    }

    // Build topological list of bone chain nodes
    const chains: number[][] = [];
    const rawParents: number[] = [];
    const rawRoots: number[] = [];

    const visit = (node: THREE.Object3D, parentIdx: number, rootIdx: number, chainId: number, depthIdx: number) => {
      const idx = this.entries.length;
      this.entries.push({
        node,
        restLocalQ: node.quaternion.clone(),
        restChildDirLocal: null,
        primaryChildIdx: -1,
        chainId,
        chainDepth: depthIdx,
      });
      rawParents.push(parentIdx);
      rawRoots.push(rootIdx < 0 ? idx : rootIdx);
      chains[chainId].push(idx);

      // Walk bone children (skip colliders / extension helpers / outline twins)
      const boneChildren = node.children.filter(
        (c) => !isSyntheticTwin(c) && !/^Extension_/.test(origNameOf(c)),
      );
      for (const ch of boneChildren) {
        const chIdx = visit(ch, idx, rootIdx < 0 ? idx : rootIdx, chainId, depthIdx + 1);
        if (this.entries[idx].primaryChildIdx < 0) this.entries[idx].primaryChildIdx = chIdx;
      }
      return idx;
    };

    rootNodes.forEach((rn, ci) => {
      chains.push([]);
      if (rn) visit(rn, -1, -1, ci, 0);
    });

    const n = this.entries.length;
    this.sys = new PbdParticleSystem(n, cfg, hostNode, colliders);

    // Compute rest positions, lengths, depths, invMass, and rest child directions
    const restWorld: THREE.Vector3[] = this.entries.map((e) => new THREE.Vector3().setFromMatrixPosition(e.node.matrixWorld));
    const maxDepthByChain = chains.map((ch) => Math.max(1, ...ch.map((i) => this.entries[i].chainDepth)));

    for (let i = 0; i < n; i++) {
      const e = this.entries[i];
      const p = rawParents[i];
      const r = rawRoots[i];
      this.sys.parentIdx[i] = p;
      this.sys.rootIdx[i] = r;
      this.sys.depth[i] = e.chainDepth / maxDepthByChain[e.chainId];

      // Determine fixed vs movable
      let isFixed = p < 0;
      if (!isFixed && selPoints.length > 0) {
        let bestD2 = Infinity;
        let bestAttr = 2;
        for (const sp of selPoints) {
          const d2 = restWorld[i].distanceToSquared(sp.pos);
          if (d2 < bestD2) { bestD2 = d2; bestAttr = sp.attr; }
        }
        // Match within 2.5 cm of rest bone position
        if (bestD2 < 0.025 * 0.025 && (bestAttr === 0 || bestAttr === 1)) isFixed = true;
      }
      this.sys.invMass[i] = isFixed ? 0 : 1;

      if (p >= 0) {
        const len = restWorld[i].distanceTo(restWorld[p]);
        this.sys.restParentLen[i] = len;
        this.sys.restRootLen[i] = restWorld[i].distanceTo(restWorld[r]);
        this.sys.edges.push({
          a: p, b: i, restLen: len, stiffness: 1.0, isParentChild: true,
        });
      }
      if (e.primaryChildIdx >= 0) {
        const ch = this.entries[e.primaryChildIdx];
        const dir = ch.node.position.clone();
        if (dir.lengthSq() > 1e-10) {
          e.restChildDirLocal = dir.normalize();
        }
      }
    }

    // Lateral connections for mesh-connected BoneCloth (e.g. bone-driven skirts!).
    // connectionMode is MagicaCloth2's RenderSetupData.BoneConnectionMode: 0 Line (chains stay separate),
    // 1 AutomaticMesh, 2 SequentialLoopMesh, 3 SequentialNonLoopMesh. Sequential modes join the roots in
    // their listed order; AutomaticMesh orders them nearest-first (turning back to the other end at a
    // jump over 1.5x the running average spacing) and closes the loop when the last root lies within that
    // distance of the first.
    const cm = cfg.connectionMode;
    const distStiff = Math.max(0.2, Math.min(1, cfg.distance.stiffness.v || 0.8));
    if (cm >= 1 && cm <= 3 && chains.length >= 2) {
      let order = chains.map((_, ci) => ci);
      let loop = cm === 2;
      if (cm === 1) {
        const rootPos = chains.map((ch) => restWorld[ch[0]]);
        const left = new Set(order.filter((ci) => chains[ci].length > 0));
        order = [...left].slice(0, 1);
        let meanDist = 0;
        while (left.size > 0) {
          const cur = order[order.length - 1];
          left.delete(cur);
          let best = -1, bestD = Infinity;
          for (const c of left) {
            const d = rootPos[cur].distanceTo(rootPos[c]);
            if (d < bestD) { bestD = d; best = c; }
          }
          if (best < 0) break;
          if (meanDist === 0 || bestD < meanDist * 1.5) {
            order.push(best);
            meanDist = meanDist === 0 ? bestD : (meanDist + bestD) * 0.5;
          } else {
            order.reverse();
            meanDist = 0;
          }
        }
        loop = order.length >= 3 &&
          rootPos[order[0]].distanceTo(rootPos[order[order.length - 1]]) < meanDist * 1.5;
      }
      // Connect corresponding depths across neighbouring chains
      const byDepth = (ch: number[]) => {
        const map = new Map<number, number>();
        for (const idx of ch) {
          const d = this.entries[idx].chainDepth;
          if (!map.has(d)) map.set(d, idx);
        }
        return map;
      };
      const depthMaps = chains.map(byDepth);
      const countPairs = loop ? order.length : order.length - 1;
      for (let ci = 0; ci < countPairs; ci++) {
        const mA = depthMaps[order[ci]];
        const mB = depthMaps[order[(ci + 1) % order.length]];
        for (const [d, iA] of mA) {
          if (d === 0) continue;
          const iB = mB.get(d);
          if (iB === undefined) continue;
          const len = restWorld[iA].distanceTo(restWorld[iB]);
          if (len > 1e-4) {
            this.sys.edges.push({ a: iA, b: iB, restLen: len, stiffness: distStiff * 0.7, isParentChild: false });
          }
          // Cross-shear edge to parent of neighbor for torsional stability
          const iBPrev = mB.get(d - 1);
          if (iBPrev !== undefined) {
            const dLen = restWorld[iA].distanceTo(restWorld[iBPrev]);
            if (dLen > 1e-4) {
              this.sys.edges.push({ a: iA, b: iBPrev, restLen: dLen, stiffness: distStiff * 0.35, isParentChild: false });
            }
          }
        }
      }
    }

    this.sys.bakePerParticleCurves();
  }

  /** Restore rest local rotations so we read the clean animated pose (not last frame's cloth). */
  restoreRest(): void {
    for (let i = 0; i < this.entries.length; i++) {
      this.entries[i].node.quaternion.copy(this.entries[i].restLocalQ);
    }
  }

  /** Capture current animated world positions & outward normals after skeleton updateWorldMatrix. */
  captureAnim(): void {
    const center = _vD.setFromMatrixPosition(this.sys.hostNode.matrixWorld);
    for (let i = 0; i < this.entries.length; i++) {
      const m = this.entries[i].node.matrixWorld;
      const o = i * 3;
      const px = m.elements[12], py = m.elements[13], pz = m.elements[14];
      this.sys.animPos[o] = px;
      this.sys.animPos[o + 1] = py;
      this.sys.animPos[o + 2] = pz;
      // Approximate outward normal radially away from cloth host center (horizontal plane)
      const nx = px - center.x, nz = pz - center.z;
      const nl = Math.hypot(nx, nz);
      if (nl > 1e-4) {
        this.sys.animNormal[o] = nx / nl;
        this.sys.animNormal[o + 1] = 0;
        this.sys.animNormal[o + 2] = nz / nl;
      } else {
        this.sys.animNormal[o] = 0;
        this.sys.animNormal[o + 1] = 0;
        this.sys.animNormal[o + 2] = 0;
      }
    }
  }

  /** Apply solved particle positions back to SP_* bone local quaternions in topological order. */
  applyToBones(): void {
    const blend = Math.max(0, Math.min(1, this.sys.cfg.blendWeight));
    if (blend <= 0) return;
    const pos = this.sys.pos;
    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i];
      if (e.primaryChildIdx < 0 || !e.restChildDirLocal || !e.node.parent) continue;
      const co = e.primaryChildIdx * 3;
      const po = i * 3;
      // Target world direction from solved bone position to solved child position
      _vA.set(pos[co] - pos[po], pos[co + 1] - pos[po + 1], pos[co + 2] - pos[po + 2]);
      if (_vA.lengthSq() < 1e-10) continue;
      _vA.normalize();

      // Current world orientation of this bone with restLocalQ under its updated parent
      e.node.parent.updateMatrixWorld(false);
      e.node.quaternion.copy(e.restLocalQ);
      e.node.updateMatrixWorld(false);
      _qA.setFromRotationMatrix(_mA.extractRotation(e.node.matrixWorld));
      // Current rest child direction in world space
      _vB.copy(e.restChildDirLocal).applyQuaternion(_qA).normalize();

      // Shortest-arc world swing rotating rest child direction onto target direction
      _qB.setFromUnitVectors(_vB, _vA);
      // Convert new world rotation back to local space
      _qA.premultiply(_qB);
      _qB.setFromRotationMatrix(_mA.extractRotation(e.node.parent.matrixWorld)).invert();
      _qA.premultiply(_qB);

      if (blend < 1) {
        e.node.quaternion.copy(e.restLocalQ).slerp(_qA, blend);
      } else {
        e.node.quaternion.copy(_qA);
      }
      e.node.updateMatrixWorld(false);
    }
  }
}

// ---- MeshCloth (clothType: 0, boneless vertex skirts / sleeves / belts) --------------------------

interface ControlSkinBind {
  j0: number; j1: number; j2: number; j3: number;
  w0: number; w1: number; w2: number; w3: number;
  restLocalPos: THREE.Vector3;
  restLocalNormal: THREE.Vector3;
}

interface TargetMeshBinding {
  mesh: THREE.SkinnedMesh;
  /** Sibling meshes (e.g. __outline twin) sharing this mesh's deformed BufferGeometry */
  twins: THREE.Mesh[];
  origGeom: THREE.BufferGeometry;
  clonedGeom: THREE.BufferGeometry;
  posAttr: THREE.BufferAttribute;
  restPos: Float32Array;
  /** Indices of vertices driven by movable cloth particles */
  activeVerts: Int32Array;
  /**
   * Control particles per active vertex (CSR: vertex k uses wIdx/wVal[wStart[k] .. wStart[k + 1]]).
   * Weights are a compactly supported kernel of the rest distance, so they change continuously from
   * vertex to vertex (a nearest-3 set switches abruptly and creased / tore the skirt between columns).
   */
  wStart: Int32Array;
  wIdx: Int32Array;
  wVal: Float32Array;
  /** Cached bone skinning matrices per frame (bones.length * 16) */
  boneMats: Float32Array;
}

class MeshClothSim {
  readonly sys: PbdParticleSystem;
  readonly controlBinds: ControlSkinBind[] = [];
  readonly controlSourceMesh: THREE.SkinnedMesh;
  readonly targets: TargetMeshBinding[] = [];
  /** Particle neighbours (the structural kNN graph), for each particle's local rotation. */
  private readonly adj: number[][];
  /** Per-particle rotation from its animated neighbourhood to its simulated one (quaternion xyzw). */
  private readonly rot: Float32Array;
  /** The same as row-major 3x3 matrices, refreshed by updateRotations. */
  private rotMat = new Float32Array(0);

  constructor(
    cfg: MagicaClothComponentJson,
    hostNode: THREE.Object3D,
    meshes: THREE.SkinnedMesh[],
    colliders: PbdCollider[],
  ) {
    this.controlSourceMesh = meshes[0];
    const sel = cfg.selection!;
    const sp = sel.positions;
    const sa = sel.attributes;

    // Filter valid particles (1 = Fixed, 2 = Move)
    const restWorld: THREE.Vector3[] = [];
    const attrs: number[] = [];
    for (let i = 0; i < sa.length && i * 3 + 2 < sp.length; i++) {
      const a = sa[i];
      if (a !== 1 && a !== 2) continue;
      restWorld.push(new THREE.Vector3(sp[i * 3], sp[i * 3 + 1], sp[i * 3 + 2]).applyMatrix4(hostNode.matrixWorld));
      attrs.push(a);
    }

    const n = restWorld.length;
    this.sys = new PbdParticleSystem(n, cfg, hostNode, colliders);
    for (let i = 0; i < n; i++) {
      this.sys.invMass[i] = attrs[i] === 1 ? 0 : 1;
    }

    // Build structural edges from proximity (using maxConnectionDistance or local kNN spacing)
    const adj: number[][] = Array.from({ length: n }, () => []);
    const nnDist = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let best = Infinity;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const d = restWorld[i].distanceTo(restWorld[j]);
        if (d < best) best = d;
      }
      nnDist[i] = best;
    }
    const sortedNN = Array.from(nnDist).sort((a, b) => a - b);
    const medNN = sortedNN[Math.floor(sortedNN.length * 0.5)] || 0.05;
    const maxEdge = Math.max(sel.maxConnectionDistance * 1.35, medNN * 1.9);
    const distStiff = Math.max(0.4, Math.min(1, cfg.distance.stiffness.v || 0.9));
    const bendStiff = Math.max(0, Math.min(0.6, (cfg.bending.stiffness || 0.5) * 0.35));

    const edgeSet = new Set<number>();
    const addEdge = (a: number, b: number, stiff: number) => {
      const lo = a < b ? a : b, hi = a < b ? b : a;
      const key = lo * n + hi;
      if (edgeSet.has(key)) return;
      edgeSet.add(key);
      const len = restWorld[lo].distanceTo(restWorld[hi]);
      if (len > 1e-4) {
        this.sys.edges.push({ a: lo, b: hi, restLen: len, stiffness: stiff, isParentChild: false });
      }
    };

    for (let i = 0; i < n; i++) {
      const cands: { j: number; d: number }[] = [];
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const d = restWorld[i].distanceTo(restWorld[j]);
        if (d <= maxEdge) cands.push({ j, d });
      }
      cands.sort((a, b) => a.d - b.d);
      for (const c of cands.slice(0, 6)) {
        adj[i].push(c.j);
        addEdge(i, c.j, distStiff);
      }
    }

    // 2-hop bending edges (keep cloth panels smooth without folding sharp creases)
    if (bendStiff > 0.02) {
      for (let i = 0; i < n; i++) {
        for (const mid of adj[i]) {
          for (const far of adj[mid]) {
            if (far <= i) continue;
            addEdge(i, far, bendStiff);
          }
        }
      }
    }

    // BFS from Fixed (1) particles to compute depth [0, 1], parent, and tether root
    const distHop = new Int32Array(n).fill(-1);
    const queue: number[] = [];
    for (let i = 0; i < n; i++) {
      if (attrs[i] === 1) {
        distHop[i] = 0;
        this.sys.rootIdx[i] = i;
        queue.push(i);
      }
    }
    let head = 0;
    let maxHop = 1;
    while (head < queue.length) {
      const u = queue[head++];
      for (const v of adj[u]) {
        if (distHop[v] >= 0) continue;
        distHop[v] = distHop[u] + 1;
        if (distHop[v] > maxHop) maxHop = distHop[v];
        this.sys.parentIdx[v] = u;
        this.sys.rootIdx[v] = this.sys.rootIdx[u];
        this.sys.restParentLen[v] = restWorld[v].distanceTo(restWorld[u]);
        this.sys.restRootLen[v] = restWorld[v].distanceTo(restWorld[this.sys.rootIdx[v]]);
        queue.push(v);
      }
    }
    for (let i = 0; i < n; i++) {
      this.sys.depth[i] = distHop[i] >= 0 ? distHop[i] / maxHop : 1;
    }

    // Bind each control particle to the nearest rest vertex on controlSourceMesh for exact LBS animation
    const sm = this.controlSourceMesh;
    sm.updateMatrixWorld(true);
    const smInv = _mA.copy(sm.matrixWorld).invert();
    const smPos = sm.geometry.getAttribute("position") as THREE.BufferAttribute;
    const smNorm = sm.geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
    const smJI = sm.geometry.getAttribute("skinIndex") as THREE.BufferAttribute;
    const smJW = sm.geometry.getAttribute("skinWeight") as THREE.BufferAttribute;
    const vCount = smPos.count;

    // Precompute rest vertex positions in world space
    const smWorld = new Float32Array(vCount * 3);
    for (let v = 0; v < vCount; v++) {
      _vA.fromBufferAttribute(smPos, v).applyMatrix4(sm.matrixWorld);
      smWorld[v * 3] = _vA.x; smWorld[v * 3 + 1] = _vA.y; smWorld[v * 3 + 2] = _vA.z;
    }

    for (let i = 0; i < n; i++) {
      const rw = restWorld[i];
      let bestV = 0, bestD2 = Infinity;
      for (let v = 0; v < vCount; v++) {
        const dx = smWorld[v * 3] - rw.x, dy = smWorld[v * 3 + 1] - rw.y, dz = smWorld[v * 3 + 2] - rw.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < bestD2) { bestD2 = d2; bestV = v; }
      }
      const localP = rw.clone().applyMatrix4(smInv);
      const localN = smNorm ? new THREE.Vector3().fromBufferAttribute(smNorm, bestV).normalize() : new THREE.Vector3(0, 0, 1);
      this.controlBinds.push({
        j0: smJI.getX(bestV), j1: smJI.getY(bestV), j2: smJI.getZ(bestV), j3: smJI.getW(bestV),
        w0: smJW.getX(bestV), w1: smJW.getY(bestV), w2: smJW.getZ(bestV), w3: smJW.getW(bestV),
        restLocalPos: localP,
        restLocalNormal: localN,
      });
    }

    this.adj = adj;
    this.rot = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) this.rot[i * 4 + 3] = 1;

    // Bind each target SkinnedMesh's vertex to the control particles within a radius of 1.6x the
    // distance to its 4th nearest, weighted (1 - (d/R)^2)^3: a partition of unity that varies
    // continuously over the surface.
    const influenceCutoff = maxEdge * 1.8;
    const influenceCutoff2 = influenceCutoff * influenceCutoff;
    const nearD2 = new Float64Array(4);
    const vd2 = new Float64Array(n);
    for (const mesh of meshes) {
      mesh.updateMatrixWorld(true);
      const origGeom = mesh.geometry;
      const origAttr = origGeom.getAttribute("position") as THREE.BufferAttribute;
      // Clone BufferGeometry per instance so clones/inserts never overwrite each other's skirt,
      // and share the deformed geometry with sibling outline twins so outlines follow the cloth.
      const clonedGeom = origGeom.clone();
      const clonedAttr = clonedGeom.getAttribute("position") as THREE.BufferAttribute;
      const twins: THREE.Mesh[] = [];
      if (mesh.parent) {
        for (const sib of mesh.parent.children) {
          if (sib !== mesh && (sib as THREE.Mesh).isMesh && (sib as THREE.Mesh).geometry === origGeom) {
            (sib as THREE.Mesh).geometry = clonedGeom;
            twins.push(sib as THREE.Mesh);
          }
        }
      }
      mesh.geometry = clonedGeom;
      const restArr = new Float32Array(origAttr.array as Float32Array);
      const vc = origAttr.count;
      const activeList: number[] = [];
      const wStartList: number[] = [0];
      const wIdxList: number[] = [];
      const wValList: number[] = [];

      for (let v = 0; v < vc; v++) {
        _vA.set(restArr[v * 3], restArr[v * 3 + 1], restArr[v * 3 + 2]).applyMatrix4(mesh.matrixWorld);
        nearD2.fill(Infinity);
        for (let p = 0; p < n; p++) {
          const dd = (vd2[p] = _vA.distanceToSquared(restWorld[p]));
          if (dd >= nearD2[3]) continue;
          let k = 3;
          while (k > 0 && nearD2[k - 1] > dd) { nearD2[k] = nearD2[k - 1]; k--; }
          nearD2[k] = dd;
        }
        if (nearD2[0] > influenceCutoff2) continue;
        const r2 = 2.56 * (Number.isFinite(nearD2[3]) ? nearD2[3] : nearD2[0]) + 1e-10;
        const start = wIdxList.length;
        let wsum = 0;
        let anyMovable = false;
        for (let p = 0; p < n; p++) {
          const q = vd2[p] / r2;
          if (q >= 1) continue;
          const w = (1 - q) ** 3;
          wIdxList.push(p);
          wValList.push(w);
          wsum += w;
          if (attrs[p] === 2) anyMovable = true;
        }
        // Vertices driven only by Fixed particles never move
        if (!anyMovable || wsum <= 0) {
          wIdxList.length = start;
          wValList.length = start;
          continue;
        }
        for (let k = start; k < wValList.length; k++) wValList[k] /= wsum;
        activeList.push(v);
        wStartList.push(wIdxList.length);
      }

      this.targets.push({
        mesh,
        twins,
        origGeom,
        clonedGeom,
        posAttr: clonedAttr,
        restPos: restArr,
        activeVerts: new Int32Array(activeList),
        wStart: new Int32Array(wStartList),
        wIdx: new Int32Array(wIdxList),
        wVal: new Float32Array(wValList),
        boneMats: new Float32Array(mesh.skeleton.bones.length * 16),
      });
    }

    this.sys.bakePerParticleCurves();
  }

  private updateBoneMatrices(target: TargetMeshBinding): void {
    const { mesh, boneMats } = target;
    const bones = mesh.skeleton.bones;
    const invs = mesh.skeleton.boneInverses;
    // Matches Three.js SkinnedMesh skinning: boneWorld * boneInverse * bindMatrix
    for (let b = 0; b < bones.length; b++) {
      _mA.multiplyMatrices(bones[b].matrixWorld, invs[b]).multiply(mesh.bindMatrix);
      boneMats.set(_mA.elements, b * 16);
    }
  }

  captureAnim(): void {
    const t0 = this.targets[0];
    if (!t0) return;
    this.updateBoneMatrices(t0);
    const bm = t0.boneMats;
    const { animPos, animNormal } = this.sys;

    for (let i = 0; i < this.controlBinds.length; i++) {
      const cb = this.controlBinds[i];
      const o0 = cb.j0 * 16, o1 = cb.j1 * 16, o2 = cb.j2 * 16, o3 = cb.j3 * 16;
      const w0 = cb.w0, w1 = cb.w1, w2 = cb.w2, w3 = cb.w3;
      const m00 = bm[o0] * w0 + bm[o1] * w1 + bm[o2] * w2 + bm[o3] * w3;
      const m10 = bm[o0 + 1] * w0 + bm[o1 + 1] * w1 + bm[o2 + 1] * w2 + bm[o3 + 1] * w3;
      const m20 = bm[o0 + 2] * w0 + bm[o1 + 2] * w1 + bm[o2 + 2] * w2 + bm[o3 + 2] * w3;
      const m01 = bm[o0 + 4] * w0 + bm[o1 + 4] * w1 + bm[o2 + 4] * w2 + bm[o3 + 4] * w3;
      const m11 = bm[o0 + 5] * w0 + bm[o1 + 5] * w1 + bm[o2 + 5] * w2 + bm[o3 + 5] * w3;
      const m21 = bm[o0 + 6] * w0 + bm[o1 + 6] * w1 + bm[o2 + 6] * w2 + bm[o3 + 6] * w3;
      const m02 = bm[o0 + 8] * w0 + bm[o1 + 8] * w1 + bm[o2 + 8] * w2 + bm[o3 + 8] * w3;
      const m12 = bm[o0 + 9] * w0 + bm[o1 + 9] * w1 + bm[o2 + 9] * w2 + bm[o3 + 9] * w3;
      const m22 = bm[o0 + 10] * w0 + bm[o1 + 10] * w1 + bm[o2 + 10] * w2 + bm[o3 + 10] * w3;
      const tx = bm[o0 + 12] * w0 + bm[o1 + 12] * w1 + bm[o2 + 12] * w2 + bm[o3 + 12] * w3;
      const ty = bm[o0 + 13] * w0 + bm[o1 + 13] * w1 + bm[o2 + 13] * w2 + bm[o3 + 13] * w3;
      const tz = bm[o0 + 14] * w0 + bm[o1 + 14] * w1 + bm[o2 + 14] * w2 + bm[o3 + 14] * w3;

      const lx = cb.restLocalPos.x, ly = cb.restLocalPos.y, lz = cb.restLocalPos.z;
      const o = i * 3;
      animPos[o] = m00 * lx + m01 * ly + m02 * lz + tx;
      animPos[o + 1] = m10 * lx + m11 * ly + m12 * lz + ty;
      animPos[o + 2] = m20 * lx + m21 * ly + m22 * lz + tz;

      const nx = cb.restLocalNormal.x, ny = cb.restLocalNormal.y, nz = cb.restLocalNormal.z;
      const wnx = m00 * nx + m01 * ny + m02 * nz;
      const wny = m10 * nx + m11 * ny + m12 * nz;
      const wnz = m20 * nx + m21 * ny + m22 * nz;
      const nl = Math.hypot(wnx, wny, wnz) || 1;
      animNormal[o] = wnx / nl;
      animNormal[o + 1] = wny / nl;
      animNormal[o + 2] = wnz / nl;
    }
  }

  /** Back to identity rotations (the cloth was snapped to the animated pose). */
  resetRotations(): void {
    for (let i = 0; i < this.rot.length; i += 4) {
      this.rot[i] = 0; this.rot[i + 1] = 0; this.rot[i + 2] = 0; this.rot[i + 3] = 1;
    }
  }

  /**
   * Each movable particle's rotation from its animated neighbourhood to its simulated one: the
   * rotational part of sum (p_j - c_p)(a_j - c_a)^T over the particle and its graph neighbours,
   * extracted iteratively from last frame's rotation (Mueller et al. 2016, "A Robust Method to
   * Extract the Rotational Part of Deformations"). Fixed particles keep the identity.
   */
  private updateRotations(): void {
    const { pos, animPos, invMass, count } = this.sys;
    const { adj, rot } = this;
    if (this.rotMat.length !== count * 9) this.rotMat = new Float32Array(count * 9);
    const rm = this.rotMat;
    for (let i = 0; i < count; i++) {
      const q4 = i * 4;
      if (invMass[i] === 0) {
        rot[q4] = 0; rot[q4 + 1] = 0; rot[q4 + 2] = 0; rot[q4 + 3] = 1;
      } else {
        const nb = adj[i];
        let cpx = pos[i * 3], cpy = pos[i * 3 + 1], cpz = pos[i * 3 + 2];
        let cax = animPos[i * 3], cay = animPos[i * 3 + 1], caz = animPos[i * 3 + 2];
        for (const j of nb) {
          cpx += pos[j * 3]; cpy += pos[j * 3 + 1]; cpz += pos[j * 3 + 2];
          cax += animPos[j * 3]; cay += animPos[j * 3 + 1]; caz += animPos[j * 3 + 2];
        }
        const inv = 1 / (nb.length + 1);
        cpx *= inv; cpy *= inv; cpz *= inv; cax *= inv; cay *= inv; caz *= inv;
        // A = sum p' a'^T, stored by columns (col k = sum p' * a'_k)
        let a00 = 0, a10 = 0, a20 = 0, a01 = 0, a11 = 0, a21 = 0, a02 = 0, a12 = 0, a22 = 0;
        for (let k = -1; k < nb.length; k++) {
          const j = k < 0 ? i : nb[k];
          const px = pos[j * 3] - cpx, py = pos[j * 3 + 1] - cpy, pz = pos[j * 3 + 2] - cpz;
          const ax = animPos[j * 3] - cax, ay = animPos[j * 3 + 1] - cay, az = animPos[j * 3 + 2] - caz;
          a00 += px * ax; a10 += py * ax; a20 += pz * ax;
          a01 += px * ay; a11 += py * ay; a21 += pz * ay;
          a02 += px * az; a12 += py * az; a22 += pz * az;
        }
        _qA.set(rot[q4], rot[q4 + 1], rot[q4 + 2], rot[q4 + 3]);
        for (let it = 0; it < 6; it++) {
          _mA.makeRotationFromQuaternion(_qA);
          const e = _mA.elements; // column-major: col0 = e[0..2], col1 = e[4..6], col2 = e[8..10]
          const ox = (e[1] * a20 - e[2] * a10) + (e[5] * a21 - e[6] * a11) + (e[9] * a22 - e[10] * a12);
          const oy = (e[2] * a00 - e[0] * a20) + (e[6] * a01 - e[4] * a21) + (e[10] * a02 - e[8] * a22);
          const oz = (e[0] * a10 - e[1] * a00) + (e[4] * a11 - e[5] * a01) + (e[8] * a12 - e[9] * a02);
          const den = Math.abs(
            e[0] * a00 + e[1] * a10 + e[2] * a20 + e[4] * a01 + e[5] * a11 + e[6] * a21 +
            e[8] * a02 + e[9] * a12 + e[10] * a22,
          ) + 1e-9;
          const wx = ox / den, wy = oy / den, wz = oz / den;
          const w = Math.hypot(wx, wy, wz);
          if (w < 1e-9) break;
          _qB.setFromAxisAngle(_vA.set(wx / w, wy / w, wz / w), w);
          _qA.premultiply(_qB).normalize();
        }
        rot[q4] = _qA.x; rot[q4 + 1] = _qA.y; rot[q4 + 2] = _qA.z; rot[q4 + 3] = _qA.w;
      }
      _qA.set(rot[q4], rot[q4 + 1], rot[q4 + 2], rot[q4 + 3]);
      const e = _mA.makeRotationFromQuaternion(_qA).elements;
      const r9 = i * 9;
      rm[r9] = e[0]; rm[r9 + 1] = e[4]; rm[r9 + 2] = e[8];
      rm[r9 + 3] = e[1]; rm[r9 + 4] = e[5]; rm[r9 + 5] = e[9];
      rm[r9 + 6] = e[2]; rm[r9 + 7] = e[6]; rm[r9 + 8] = e[10];
    }
  }

  /**
   * Write the solved cloth into each target SkinnedMesh's local `position` attribute: each vertex's
   * world displacement (its particles' positions plus their rotations of its offset, minus where
   * plain skinning puts it) goes through the inverse of its 3x3 linear skinning matrix:
   *   M_skin * (p_rest + M_skin_3x3^-1 * deltaWorld) = M_skin * p_rest + deltaWorld
   * Requires zero shader changes and updates forward, outline, and depth passes simultaneously.
   */
  applyToMeshes(): void {
    const blend = Math.max(0, Math.min(1, this.sys.cfg.blendWeight));
    const { pos, animPos } = this.sys;
    this.updateRotations();
    const rm = this.rotMat;

    for (let ti = 0; ti < this.targets.length; ti++) {
      const t = this.targets[ti];
      if (ti > 0) this.updateBoneMatrices(t);
      const bm = t.boneMats;
      const dst = t.posAttr.array as Float32Array;
      const rest = t.restPos;
      const smJI = t.mesh.geometry.getAttribute("skinIndex") as THREE.BufferAttribute;
      const smJW = t.mesh.geometry.getAttribute("skinWeight") as THREE.BufferAttribute;
      const { activeVerts, wStart, wIdx, wVal } = t;

      for (let k = 0; k < activeVerts.length; k++) {
        const v = activeVerts[k];
        const v3 = v * 3;
        const o0 = smJI.getX(v) * 16, o1 = smJI.getY(v) * 16, o2 = smJI.getZ(v) * 16, o3 = smJI.getW(v) * 16;
        const w0 = smJW.getX(v), w1 = smJW.getY(v), w2 = smJW.getZ(v), w3 = smJW.getW(v);
        const m00 = bm[o0] * w0 + bm[o1] * w1 + bm[o2] * w2 + bm[o3] * w3;
        const m10 = bm[o0 + 1] * w0 + bm[o1 + 1] * w1 + bm[o2 + 1] * w2 + bm[o3 + 1] * w3;
        const m20 = bm[o0 + 2] * w0 + bm[o1 + 2] * w1 + bm[o2 + 2] * w2 + bm[o3 + 2] * w3;
        const m01 = bm[o0 + 4] * w0 + bm[o1 + 4] * w1 + bm[o2 + 4] * w2 + bm[o3 + 4] * w3;
        const m11 = bm[o0 + 5] * w0 + bm[o1 + 5] * w1 + bm[o2 + 5] * w2 + bm[o3 + 5] * w3;
        const m21 = bm[o0 + 6] * w0 + bm[o1 + 6] * w1 + bm[o2 + 6] * w2 + bm[o3 + 6] * w3;
        const m02 = bm[o0 + 8] * w0 + bm[o1 + 8] * w1 + bm[o2 + 8] * w2 + bm[o3 + 8] * w3;
        const m12 = bm[o0 + 9] * w0 + bm[o1 + 9] * w1 + bm[o2 + 9] * w2 + bm[o3 + 9] * w3;
        const m22 = bm[o0 + 10] * w0 + bm[o1 + 10] * w1 + bm[o2 + 10] * w2 + bm[o3 + 10] * w3;
        const m03 = bm[o0 + 12] * w0 + bm[o1 + 12] * w1 + bm[o2 + 12] * w2 + bm[o3 + 12] * w3;
        const m13 = bm[o0 + 13] * w0 + bm[o1 + 13] * w1 + bm[o2 + 13] * w2 + bm[o3 + 13] * w3;
        const m23 = bm[o0 + 14] * w0 + bm[o1 + 14] * w1 + bm[o2 + 14] * w2 + bm[o3 + 14] * w3;

        // The vertex as plain skinning places it, then carried by its particles: each one's
        // displacement plus its neighbourhood's rotation of the vertex's offset from it.
        const rx = rest[v3], ry = rest[v3 + 1], rz = rest[v3 + 2];
        const vx = m00 * rx + m01 * ry + m02 * rz + m03;
        const vy = m10 * rx + m11 * ry + m12 * rz + m13;
        const vz = m20 * rx + m21 * ry + m22 * rz + m23;
        let tx = 0, ty = 0, tz = 0;
        for (let c = wStart[k]; c < wStart[k + 1]; c++) {
          const p = wIdx[c], wt = wVal[c];
          const p3 = p * 3, r9 = p * 9;
          const ux = vx - animPos[p3], uy = vy - animPos[p3 + 1], uz = vz - animPos[p3 + 2];
          tx += wt * (pos[p3] + rm[r9] * ux + rm[r9 + 1] * uy + rm[r9 + 2] * uz);
          ty += wt * (pos[p3 + 1] + rm[r9 + 3] * ux + rm[r9 + 4] * uy + rm[r9 + 5] * uz);
          tz += wt * (pos[p3 + 2] + rm[r9 + 6] * ux + rm[r9 + 7] * uy + rm[r9 + 8] * uz);
        }
        const dx = (tx - vx) * blend, dy = (ty - vy) * blend, dz = (tz - vz) * blend;
        if (dx * dx + dy * dy + dz * dz < 1e-12) {
          dst[v3] = rx; dst[v3 + 1] = ry; dst[v3 + 2] = rz;
          continue;
        }

        _m3.set(m00, m01, m02, m10, m11, m12, m20, m21, m22);
        if (Math.abs(_m3.determinant()) < 1e-4) {
          dst[v3] = rest[v3]; dst[v3 + 1] = rest[v3 + 1]; dst[v3 + 2] = rest[v3 + 2];
          continue;
        }
        _m3.invert();
        const e = _m3.elements;
        dst[v3] = rest[v3] + (e[0] * dx + e[3] * dy + e[6] * dz);
        dst[v3 + 1] = rest[v3 + 1] + (e[1] * dx + e[4] * dy + e[7] * dz);
        dst[v3 + 2] = rest[v3 + 2] + (e[2] * dx + e[5] * dy + e[8] * dz);
      }
      t.posAttr.needsUpdate = true;
    }
  }

  restoreMeshes(): void {
    for (const t of this.targets) {
      (t.posAttr.array as Float32Array).set(t.restPos);
      t.posAttr.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const t of this.targets) {
      t.mesh.geometry = t.origGeom;
      for (const tw of t.twins) tw.geometry = t.origGeom;
      t.clonedGeom.dispose();
    }
  }
}

// ---- Factory -------------------------------------------------------------------------------------

function collectSkinnedMeshes(node: THREE.Object3D): THREE.SkinnedMesh[] {
  const out: THREE.SkinnedMesh[] = [];
  if ((node as THREE.SkinnedMesh).isSkinnedMesh && !isSyntheticTwin(node)) {
    out.push(node as THREE.SkinnedMesh);
  }
  for (const ch of node.children) {
    if ((ch as THREE.SkinnedMesh).isSkinnedMesh && !isSyntheticTwin(ch)) {
      out.push(ch as THREE.SkinnedMesh);
    }
  }
  return out;
}

/**
 * Create a live costume physics controller from a freshly loaded/cloned costume at rest pose
 * and its exported `_cloth.json` (`system: "utj"` or `system: "magica2"`).
 */
export function createCostumeCloth(
  model: THREE.Object3D,
  json: CostumeClothJson,
): CostumeCloth | null {
  const resolve = buildCostumePathResolver(model);

  if (json.system === "utj") {
    const utj: UtjSpringBones | null = createUtjSpringBonesFromJson(model, json, resolve);
    if (!utj) return null;
    return {
      system: "utj",
      stats: {
        chains: utj.managers,
        particles: utj.bones,
        meshes: 0,
        colliders: json.colliders.length,
      },
      update(dt) {
        utj.update(dt);
      },
      reset() {
        utj.reset();
      },
      dispose() {
        utj.reset();
      },
    };
  }

  // MagicaCloth 2 -> clean-room PBD solver
  model.updateMatrixWorld(true);
  const colliders: (PbdCollider | null)[] = json.colliders.map((c) => {
    const node = resolve(c.path);
    return node ? new PbdCollider(node, c) : null;
  });
  const activeColliders = colliders.filter((c): c is PbdCollider => c !== null && c.enabled);

  const boneSims: BoneClothSim[] = [];
  const meshSims: MeshClothSim[] = [];

  for (const cl of json.cloths) {
    const hostNode = resolve(cl.path) ?? model;
    const clColliders = cl.collision.colliders
      .map((i) => colliders[i])
      .filter((c): c is PbdCollider => c !== null && c.enabled);

    if (cl.type === "bone") {
      const roots = (cl.roots ?? []).map((r) => resolve(r));
      if (!roots.some((o) => o !== null)) continue;
      boneSims.push(new BoneClothSim(cl, hostNode, roots, clColliders));
    } else if (cl.type === "mesh" && cl.selection && cl.selection.positions.length >= 3) {
      const meshes: THREE.SkinnedMesh[] = [];
      for (const rp of cl.renderers ?? []) {
        const node = resolve(rp);
        if (node) meshes.push(...collectSkinnedMeshes(node));
      }
      if (meshes.length === 0) continue;
      meshSims.push(new MeshClothSim(cl, hostNode, meshes, clColliders));
    }
  }

  if (boneSims.length === 0 && meshSims.length === 0) return null;

  let needsReset = true;

  return {
    system: "magica2",
    stats: {
      chains: boneSims.length,
      particles:
        boneSims.reduce((s, b) => s + b.sys.count, 0) +
        meshSims.reduce((s, m) => s + m.sys.count, 0),
      meshes: meshSims.length,
      colliders: activeColliders.length,
    },
    reset() {
      needsReset = true;
      for (const b of boneSims) b.sys.needsReset = true;
      for (const m of meshSims) {
        m.sys.needsReset = true;
        m.restoreMeshes();
      }
    },
    update(dt) {
      // 1. Restore BoneCloth SP_* bones to rest local rotations before reading animated pose
      for (const b of boneSims) b.restoreRest();
      model.updateMatrixWorld(true);
      const scale = _vE.setFromMatrixScale(model.matrixWorld).x || 1;

      if (needsReset) for (const c of activeColliders) c.resetPrev();
      for (const c of activeColliders) c.updateWorld();
      for (const b of boneSims) {
        b.captureAnim();
        if (b.sys.checkTeleport(scale) || needsReset || b.sys.needsReset) b.sys.snapToAnim();
      }
      for (const m of meshSims) {
        m.captureAnim();
        if (m.sys.checkTeleport(scale) || needsReset || m.sys.needsReset) {
          m.sys.snapToAnim();
          m.resetRotations();
        }
      }
      if (needsReset) {
        needsReset = false;
      }

      if (dt > 0) {
        const clampedDt = Math.min(dt, MAX_SUBSTEPS * SUBSTEP_DT);
        const steps = Math.max(1, Math.min(MAX_SUBSTEPS, Math.ceil(clampedDt / SUBSTEP_DT - 1e-4)));
        const subDt = clampedDt / steps;
        for (let s = 0; s < steps; s++) {
          for (const b of boneSims) b.sys.stepSub(subDt, scale);
          for (const m of meshSims) m.sys.stepSub(subDt, scale);
          if (s === 0) for (const c of activeColliders) c.settlePrev();
        }
      } else {
        for (const c of activeColliders) c.settlePrev();
      }

      // 2. Write solved state back to bones and skirt meshes
      for (const b of boneSims) b.applyToBones();
      for (const m of meshSims) m.applyToMeshes();
    },
    dispose() {
      for (const b of boneSims) b.restoreRest();
      for (const m of meshSims) m.dispose();
    },
  };
}
