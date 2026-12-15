import * as THREE from "three";
import { solveArm } from "../../live/handIk";
import type { Quat, Vec3 } from "../../live/humanoid";
import type { CastSwap } from "./castSwap";
import { hasuBodyPrefix } from "./pjskRetarget";

/**
 * Story reader, cast swap only: keep the hands' contacts when stand-ins of other proportions replace the cast.
 *
 * The bone-by-bone copy (pjskRetarget.ts) gives a stand-in the Hasu character's angles, so on a body of other
 * proportions her hands land elsewhere: a 1.80 m stand-in for a 1.5 m character puts them 15-20 cm off, and a hand on
 * someone's shoulder, her own chest, her knee or a held phone misses. Each frame, for each stand-in's hand, this finds
 * the body segments the Hasu hand is near (anyone's spine, neck, head, shoulders, arms, hands, legs, her own
 * included), records where along each segment it is and its offset from it in the segment bone's frame, and rebuilds
 * that point on whoever stands there now: the stand-in's matching bone (`CastSwap.socket`, the Hasu bone's frame on
 * it) or the Hasu bone. The goal is the weighted mean of those points, blended in by distance (full within NEAR,
 * none past FAR), so gestures away from any body keep the copied pose. Unity's arm solve (src/live/handIk.ts,
 * `solveArm`) moves the upper and lower arm onto it; the hand keeps its copied world rotation.
 *
 * Hand-to-hand contacts are one-way so two hands don't chase each other: a hand anchors to a stand-in's hand only
 * once that hand is solved (in body order, right before left), or to a Hasu character's hand.
 *
 * Hand-rolled, approved by the user for the cast swap only (2026-12-15), like the bone copy itself.
 */

/** world metres: full contact within NEAR of a segment, none beyond FAR */
const NEAR = 0.12;
const FAR = 0.25;
/** Unity Avatar armStretch (the soft reach near full extension), as the live viewer's hand IK */
const ARM_STRETCH = 0.05;

/** Hasu body bone suffixes: segment start -> end (null: a point) */
const SEGMENTS: [string, string | null][] = [
  ["Hips", "Spine_01"],
  ["Spine_01", "Spine_02"],
  ["Spine_02", "Spine_03"],
  ["Spine_03", "Neck"],
  ["Neck", "Head"],
  ["Head", null],
];
for (const s of ["L", "R"]) {
  SEGMENTS.push(
    [`${s}Shoulder`, `${s}Arm`],
    [`${s}Arm`, `${s}ForeArm`],
    [`${s}ForeArm`, `${s}Hand`],
    [`${s}Hand`, `${s}HandMiddle_01`],
    [`${s}UpLeg`, `${s}Leg`],
    [`${s}Leg`, `${s}Foot`]
  );
}
/** a hand's own arm: never its anchor */
const OWN_ARM: Record<string, Set<string>> = {
  L: new Set(["LShoulder", "LArm", "LForeArm", "LHand"]),
  R: new Set(["RShoulder", "RArm", "RForeArm", "RHand"]),
};

export interface ContactBody {
  /** the Hasu character's scene (hidden when she has a stand-in) */
  source: THREE.Object3D;
  swap: CastSwap | null;
}

interface Rig {
  bones: Map<string, THREE.Object3D>;
}
const rigs = new WeakMap<THREE.Object3D, Rig | null>();
function rigOf(source: THREE.Object3D): Rig | null {
  if (rigs.has(source)) return rigs.get(source)!;
  const prefix = hasuBodyPrefix(source);
  let rig: Rig | null = null;
  if (prefix) {
    const bones = new Map<string, THREE.Object3D>();
    source.traverse((n) => {
      if (n.name.startsWith(prefix)) bones.set(n.name.slice(prefix.length), n);
    });
    rig = { bones };
  }
  rigs.set(source, rig);
  return rig;
}

const _inv = new THREE.Matrix4(), _inv2 = new THREE.Matrix4();
const _p = new THREE.Vector3(), _pl = new THREE.Vector3(), _cl = new THREE.Vector3(), _off = new THREE.Vector3();
const _w = new THREE.Vector3(), _q = new THREE.Vector3(), _sum = new THREE.Vector3(), _goal = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _sa = new THREE.Vector3();
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qh = new THREE.Quaternion(), _qp = new THREE.Quaternion();
const v3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
const q4 = (q: THREE.Quaternion): Quat => [q.x, q.y, q.z, q.w];
const smooth = (t: number) => t * t * (3 - 2 * t);

function setWorldRotation(node: THREE.Object3D, q: THREE.Quaternion) {
  node.parent!.getWorldQuaternion(_qp);
  node.quaternion.copy(_qp.invert().multiply(q));
  node.updateMatrixWorld(true);
}

/** Move the stand-ins' arms onto their contacts. Call after every body's pose(), before their finish(). */
export function solveContactIk(bodies: ContactBody[]): void {
  if (!bodies.some((b) => b.swap)) return;
  for (const b of bodies) {
    b.source.updateMatrixWorld(true);
    b.swap?.model.updateMatrixWorld(true);
  }
  /** "<body index><side>" of the stand-ins' hands solved so far */
  const solved = new Set<string>();
  bodies.forEach((body, bi) => {
    const swap = body.swap;
    const rig = rigOf(body.source);
    if (!swap || !rig) return;
    for (const side of ["R", "L"] as const) {
      const hand = rig.bones.get(`${side}Hand`);
      const arm = rig.bones.get(`${side}Arm`), fore = rig.bones.get(`${side}ForeArm`);
      const tArm = arm && swap.targetOf(arm), tFore = fore && swap.targetOf(fore), tHand = hand && swap.targetOf(hand);
      if (!hand || !arm || !fore || !tArm || !tFore || !tHand) continue;
      _p.setFromMatrixPosition(hand.matrixWorld);
      _sum.set(0, 0, 0);
      let wsum = 0, wmax = 0;
      bodies.forEach((other, oi) => {
        const orig = rigOf(other.source);
        if (!orig) return;
        for (const [from, to] of SEGMENTS) {
          if (oi === bi && OWN_ARM[side].has(from)) continue;
          // another stand-in's hand only once it's solved
          if (other.swap && from.endsWith("Hand") && !solved.has(`${oi}${from[0]}`)) continue;
          const a = orig.bones.get(from), a2 = to ? orig.bones.get(to) : undefined;
          if (!a || (to && !a2)) continue;
          // the hand in the segment bone's frame: how far along the segment, and its offset from it
          _inv.copy(a.matrixWorld).invert();
          _pl.copy(_p).applyMatrix4(_inv);
          _cl.set(0, 0, 0);
          if (a2) _cl.setFromMatrixPosition(a2.matrixWorld).applyMatrix4(_inv);
          const ll = _cl.lengthSq();
          const t = ll > 1e-12 ? THREE.MathUtils.clamp(_pl.dot(_cl) / ll, 0, 1) : 0;
          _off.copy(_pl).addScaledVector(_cl, -t);
          const d = _w.copy(_cl).multiplyScalar(t).applyMatrix4(a.matrixWorld).distanceTo(_p);
          const w = 1 - smooth(THREE.MathUtils.clamp((d - NEAR) / (FAR - NEAR), 0, 1));
          if (w <= 0) continue;
          // the same point on whoever stands there now
          const s = other.swap?.socket(a) ?? a;
          const s2 = a2 ? other.swap?.socket(a2) ?? a2 : null;
          _inv2.copy(s.matrixWorld).invert();
          _cl.set(0, 0, 0);
          if (s2) _cl.setFromMatrixPosition(s2.matrixWorld).applyMatrix4(_inv2);
          _q.copy(_cl).multiplyScalar(t).add(_off).applyMatrix4(s.matrixWorld);
          _sum.addScaledVector(_q, w);
          wsum += w;
          wmax = Math.max(wmax, w);
        }
      });
      solved.add(`${bi}${side}`);
      if (wsum <= 0) continue;
      _c.setFromMatrixPosition(tHand.matrixWorld);
      _goal.copy(_sum).divideScalar(wsum).lerp(_c, 1 - wmax);
      if (_goal.distanceToSquared(_c) < 1e-8) continue;
      // the solve, in world space; straight arm: bend in the Hasu arm's plane
      _a.setFromMatrixPosition(tArm.matrixWorld);
      _b.setFromMatrixPosition(tFore.matrixWorld);
      tArm.getWorldQuaternion(_qa);
      tFore.getWorldQuaternion(_qb);
      tHand.getWorldQuaternion(_qh);
      _sa.setFromMatrixPosition(arm.matrixWorld).sub(_w.setFromMatrixPosition(fore.matrixWorld));
      const hinge = _sa.cross(_w.sub(_p).negate());
      if (hinge.lengthSq() < 1e-12) hinge.set(0, 1, 0).cross(_w.copy(_c).sub(_a));
      const r = solveArm(v3(_a), v3(_b), v3(_c), q4(_qa), q4(_qb), v3(hinge), v3(_goal), ARM_STRETCH);
      // world rotations back to local ones, parents first; the hand keeps its copied world rotation
      setWorldRotation(tArm, _qa.set(...r.upper).normalize());
      setWorldRotation(tFore, _qb.set(...r.lower).normalize());
      setWorldRotation(tHand, _qh);
    }
  });
}
