/**
 * The MV's props (the game's MusicItems: guitars, drums, mics, flags…), played from our own export
 * (scripts/export_pjsk_mv_items.py: `items/stage.json` + `stage.glb` in the stage's format, loaded as an MvEnvironment).
 * Each prop is a root `MusicItem<n>_<k>` (position n's k-th item) with a Position / PositionOffset frame like a
 * dancer's, which its timeline track moves; the game scales the prop's Position node by the original dancer's height
 * in metres (MusicItemModel.SetScaleAdjust, RVA 0x562E31C: localScale = one × height), so the prop keeps the size it
 * was authored for, beside the PJSK dancer the clip was made on.
 *
 * Contact (ported from pjsk-hasu's MusicItems.ts, after uma.cleista.cc's music-item-contact.js): the clips put a prop
 * where the PJSK dancer's hand was, and the Hasu member's hand is elsewhere (other proportions). A held part authored
 * within reach of a PJSK hand moves with the member's hand: the rigid move that takes the PJSK wrist onto hers,
 * turned by the hand's own turn. The PJSK hands are a reference rig's, the MV's muscles solved on the original
 * character's Avatar at her height (MvStage). A guitar is anchored on the fretting (left) hand, turned a little
 * (up to 12°) towards the line between her hands while she strums, and pushed out of her chest; a hat or mask follows
 * her head. Held parts are found by the node names the game's item prefabs use (HELD). Not ported: pjsk-hasu's arm IK
 * that brings her strumming hand onto the strings.
 */
import * as THREE from "three";
import type { ExternalCapsuleCollider } from "../../engine/cloth";
import type { MvEnvironment } from "./MvEnvironment";

/** Held parts of the game's item prefabs by node name, and how they're held (the names uma.cleista.cc lists). */
const HELD: Record<string, "hand" | "guitar" | "head"> = {
  Guitar: "guitar", Vortex_wireless: "guitar", SilkHat: "head", Mask: "head",
  Pick: "hand", Left_stick: "hand", Right_stick: "hand", mic: "hand", Stick: "hand", Fan: "hand",
  Handle01: "hand", BaseballBat: "hand", joint_Brush_01: "hand", pipette_01: "hand", test_tube_01: "hand",
  pen_01: "hand", Card: "hand", PaperPlanes: "hand", flag_base: "hand", blowgun: "hand", transmitter: "hand",
  mic_main_01: "hand",
};
/** a held part further than this from the hand it would follow is lying about, not held */
const HOLD_REACH = 0.35;
/** a guitar further than this from her fretting hand (its axis) is set down or slung away, not played (ours) */
const GUITAR_REACH = 0.6;
/** maximum guitar twist (radians) from the PJSK → Hasu two-hand alignment */
const MAX_GUITAR_TWIST = (12 * Math.PI) / 180;
/** maximum forward chest-clearance push for a guitar (metres) */
const MAX_CHEST_PUSH = 0.09;

/** One of the dancer's bones on both bodies: the reference rig's (source) and the member's (target). */
export interface BonePair {
  source: THREE.Object3D;
  target: THREE.Object3D;
  /** source rest⁻¹ · target rest (model-space rest rotations): the hand's turn is target · correction⁻¹ · source⁻¹ */
  correction: THREE.Quaternion;
}

/** The bones a position's props follow. */
export interface Contact {
  hands: [BonePair, BonePair] | null;
  head: BonePair | null;
  /** the member's waist and chest, and the chest's forward axis in its own frame (the guitar's clearance) */
  torso: { waist: THREE.Object3D; chest: THREE.Object3D; chestForwardLocal: THREE.Vector3 } | null;
}

export interface ItemInfo {
  binding: string;
  position: number;
  index: number;
  item: number;
  characterId: number | null;
  heightM: number | null;
}

interface GuitarGeom {
  axisA: THREE.Vector3;
  axisB: THREE.Vector3;
  backPoints: THREE.Vector3[];
  colliders: { a: THREE.Vector3; b: THREE.Vector3; r: number }[];
}

interface Instance {
  info: ItemInfo;
  root: THREE.Object3D;
  position: THREE.Object3D | null;
  held: { node: THREE.Object3D; mode: "hand" | "guitar" | "head"; guitar: GuitarGeom | null }[];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** A guitar's axis, back plane and body capsules in its bone's frame, measured from the skinned mesh (pjsk-hasu's). */
function measureGuitar(bone: THREE.Object3D, scene: THREE.Object3D): GuitarGeom | null {
  const box = new THREE.Box3();
  const verts: THREE.Vector3[] = [];
  const p = new THREE.Vector3();
  const toBone = new THREE.Matrix4();
  scene.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    const idx = mesh.skeleton.bones.indexOf(bone as THREE.Bone);
    if (idx < 0) return;
    toBone.multiplyMatrices(mesh.skeleton.boneInverses[idx], mesh.bindMatrix);
    const pos = mesh.geometry.attributes.position;
    const si = mesh.geometry.attributes.skinIndex;
    const sw = mesh.geometry.attributes.skinWeight;
    for (let i = 0; i < pos.count; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === idx) w += sw.getComponent(i, k);
      if (w > 0.5) {
        const v = p.fromBufferAttribute(pos, i).applyMatrix4(toBone).clone();
        box.expandByPoint(v);
        verts.push(v);
      }
    }
  });
  if (box.isEmpty() || verts.length < 4) return null;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const dims: [0 | 1 | 2, number][] = [[0, size.x], [1, size.y], [2, size.z]];
  dims.sort((a, b) => b[1] - a[1]);
  const longAx = dims[0][0], widthAx = dims[1][0], thickAx = dims[2][0];
  const getC = (v: THREE.Vector3, ax: 0 | 1 | 2) => (ax === 0 ? v.x : ax === 1 ? v.y : v.z);
  const setC = (v: THREE.Vector3, ax: 0 | 1 | 2, val: number) => {
    if (ax === 0) v.x = val;
    else if (ax === 1) v.y = val;
    else v.z = val;
  };
  const axisA = center.clone();
  const axisB = center.clone();
  setC(axisA, longAx, getC(box.min, longAx));
  setC(axisB, longAx, getC(box.max, longAx));
  // which half of the long axis is the wide body (not the neck and headstock)
  const longMin = getC(box.min, longAx), longMax = getC(box.max, longAx);
  const longMid = (longMin + longMax) * 0.5;
  let loWMin = Infinity, loWMax = -Infinity, hiWMin = Infinity, hiWMax = -Infinity;
  for (const v of verts) {
    const l = getC(v, longAx), w = getC(v, widthAx);
    if (l < longMid) {
      loWMin = Math.min(loWMin, w);
      loWMax = Math.max(loWMax, w);
    } else {
      hiWMin = Math.min(hiWMin, w);
      hiWMax = Math.max(hiWMax, w);
    }
  }
  const bodyAtLow = loWMax - loWMin >= hiWMax - hiWMin;
  const bodyCut = bodyAtLow ? longMin + (longMax - longMin) * 0.45 : longMax - (longMax - longMin) * 0.45;
  const bodyBox = new THREE.Box3();
  for (const v of verts) {
    const l = getC(v, longAx);
    if (bodyAtLow ? l <= bodyCut : l >= bodyCut) bodyBox.expandByPoint(v);
  }
  const bMin = bodyBox.min, bMax = bodyBox.max;
  const bCenter = bodyBox.getCenter(new THREE.Vector3());
  const bSize = bodyBox.getSize(new THREE.Vector3());
  const halfThick = Math.max(0.015, getC(bSize, thickAx) * 0.5);
  // points on the body's central plane (the centre and four horns) for the torso clearance
  const backPoints: THREE.Vector3[] = [bCenter.clone()];
  for (const lf of [0.22, 0.78]) {
    for (const wf of [0.2, 0.8]) {
      const sp = bCenter.clone();
      setC(sp, longAx, getC(bMin, longAx) + getC(bSize, longAx) * lf);
      setC(sp, widthAx, getC(bMin, widthAx) + getC(bSize, widthAx) * wf);
      backPoints.push(sp);
    }
  }
  // two capsules across the lower and upper body, for the cloth (a tie or skirt doesn't pass through the guitar)
  const wSpan = getC(bSize, widthAx);
  const colR = Math.max(0.025, halfThick * 1.15);
  const wInset = Math.min(wSpan * 0.35, colR * 0.75);
  const makeCol = (lf: number) => {
    const a = bCenter.clone(), b = bCenter.clone();
    const lv = getC(bMin, longAx) + getC(bSize, longAx) * lf;
    setC(a, longAx, lv);
    setC(b, longAx, lv);
    setC(a, widthAx, getC(bMin, widthAx) + wInset);
    setC(b, widthAx, getC(bMax, widthAx) - wInset);
    return { a, b, r: colR };
  };
  return { axisA, axisB, backPoints, colliders: [makeCol(0.32), makeCol(0.76)] };
}

export class MvItems {
  readonly root: THREE.Object3D;
  private instances: Instance[] = [];

  constructor(private env: MvEnvironment, items: ItemInfo[]) {
    this.root = env.root;
    const byId = new Map<string, THREE.Object3D>();
    env.root.traverse((o) => {
      if (o.userData.stageId !== undefined) byId.set(String(o.userData.stageId), o);
    });
    for (const info of items) {
      const root = byId.get(`${info.binding}:item`);
      if (!root) continue;
      let position: THREE.Object3D | null = null;
      const held: Instance["held"] = [];
      // by each GameObject's own name, its stageId's last part (the loader renames repeats: a second prop's Position is
      // Position_1); nodes without a stageId are the loader's mesh wrappers' meshes, not GameObjects
      root.traverse((o) => {
        if (o.userData.stageId === undefined) return;
        const name = String(o.userData.stageId).split("/").pop()!;
        if (!position && name === "Position") position = o;
        const mode = HELD[name];
        if (mode) held.push({ node: o, mode, guitar: mode === "guitar" ? measureGuitar(o, root) : null });
      });
      this.instances.push({ info, root, position, held });
    }
  }

  /** The characters whose reference rigs the contact needs (game character id, height in metres), by position: those
   * whose props have held parts. */
  references(): Map<number, { characterId: number; heightM: number }> {
    const out = new Map<number, { characterId: number; heightM: number }>();
    for (const { info, held } of this.instances) {
      if (held.length && info.characterId && info.heightM) out.set(info.position, { characterId: info.characterId, heightM: info.heightM });
    }
    return out;
  }

  /**
   * Pose the props for song time t: their tracks, the Position scale, then each held part onto the member's hands
   * (`contact`: position n's bones, or null to leave them where the MV put them). `shown`: whether position n's
   * dancer is drawn (her props go with her). Returns the guitars' body capsules for the cloth, by position.
   */
  update(t: number, shown: (position: number) => boolean, contact: (position: number) => Contact | null): Map<number, ExternalCapsuleCollider[]> {
    this.env.update(t);
    const colliders = new Map<number, ExternalCapsuleCollider[]>();
    for (const it of this.instances) {
      const on = shown(it.info.position);
      it.root.visible = on;
      if (!on) continue;
      if (it.position && it.info.heightM) it.position.scale.setScalar(it.info.heightM);
      const c = contact(it.info.position);
      if (c) {
        const out: ExternalCapsuleCollider[] = [];
        holdOn(it, c, out);
        if (out.length) colliders.set(it.info.position, out);
      }
    }
    return colliders;
  }

  /** the props' meshes a planar floor reflection draws (their Character/Toon shader's MusicItem-Caster pass) */
  get casters() {
    return this.env.casters;
  }

  dispose() {
    this.env.dispose();
  }
}

const m = {
  authored: new THREE.Matrix4(), delta: new THREE.Matrix4(), tmp: new THREE.Matrix4(), parentInv: new THREE.Matrix4(),
  q: new THREE.Quaternion(), qs: new THREE.Quaternion(), qId: new THREE.Quaternion(),
  from: new THREE.Vector3(), to: new THREE.Vector3(),
  a: new THREE.Vector3(), b: new THREE.Vector3(), p: new THREE.Vector3(), one: new THREE.Vector3(1, 1, 1),
  l: [new THREE.Vector3(), new THREE.Vector3()], r: [new THREE.Vector3(), new THREE.Vector3()],
  seg: new THREE.Line3(), closest: new THREE.Vector3(),
  waist: new THREE.Vector3(), chest: new THREE.Vector3(), fwd: new THREE.Vector3(),
  sp: new THREE.Vector3(), cp: new THREE.Vector3(), diff: new THREE.Vector3(),
};

/** Clamp a quaternion's rotation angle to `maxAngle` radians. */
function clampQuat(q: THREE.Quaternion, maxAngle: number) {
  const w = Math.max(-1, Math.min(1, q.w));
  const angle = 2 * Math.acos(Math.abs(w));
  if (angle > maxAngle && angle > 1e-6) {
    const sign = w < 0 ? -1 : 1;
    m.qs.set(q.x * sign, q.y * sign, q.z * sign, Math.abs(w));
    q.copy(m.qId).slerp(m.qs, maxAngle / angle);
  }
}

/** Move an instance's held parts from the PJSK dancer's hands (or head) onto the member's (pjsk-hasu's holdOn). */
function holdOn(it: Instance, c: Contact, outColliders: ExternalCapsuleCollider[]) {
  it.root.updateWorldMatrix(true, true);
  for (const { node, mode, guitar } of it.held) {
    if (!node.visible || !node.parent) continue;
    m.authored.copy(node.matrixWorld);
    m.p.setFromMatrixPosition(m.authored);
    let pair: BonePair | null = null;
    m.q.identity();
    let rhDist = Infinity;
    if (mode === "head") pair = c.head;
    else if (c.hands) {
      const [lh, rh] = c.hands;
      lh.source.getWorldPosition(m.l[0]);
      rh.source.getWorldPosition(m.l[1]);
      pair = mode === "guitar" || m.p.distanceTo(m.l[0]) < m.p.distanceTo(m.l[1]) ? lh : rh;
      if (mode === "guitar") {
        lh.target.getWorldPosition(m.r[0]);
        rh.target.getWorldPosition(m.r[1]);
        // the authored right hand's distance from the guitar: a strumming flourish away from it doesn't turn it
        if (guitar) {
          m.seg.start.copy(guitar.axisA).applyMatrix4(m.authored);
          m.seg.end.copy(guitar.axisB).applyMatrix4(m.authored);
          rhDist = m.seg.closestPointToPoint(m.l[1], true, m.closest).distanceTo(m.l[1]);
        } else rhDist = m.p.distanceTo(m.l[1]);
        m.a.subVectors(m.l[1], m.l[0]);
        m.b.subVectors(m.r[1], m.r[0]);
        const sepSrc = m.a.length();
        const sepTgt = m.b.length();
        // turned towards her right hand only when it's at the guitar and well apart from the fretting hand
        const wRot = smoothstep(0.32, 0.14, rhDist) * smoothstep(0.18, 0.3, Math.min(sepSrc, sepTgt));
        if (wRot > 1e-3 && sepSrc > 0.03 && sepTgt > 0.03) {
          m.q.setFromUnitVectors(m.a.divideScalar(sepSrc), m.b.divideScalar(sepTgt));
          clampQuat(m.q, MAX_GUITAR_TWIST);
          if (wRot < 0.999) {
            m.qs.copy(m.q);
            m.q.copy(m.qId).slerp(m.qs, wRot);
          }
        }
      }
    }
    if (!pair) continue;
    pair.source.getWorldPosition(m.from);
    pair.target.getWorldPosition(m.to);
    if (mode !== "guitar" && m.p.distanceTo(m.from) > HOLD_REACH) continue;
    if (mode === "guitar") {
      const reach = guitar ? m.seg.closestPointToPoint(m.from, true, m.closest).distanceTo(m.from) : m.p.distanceTo(m.from);
      if (reach > GUITAR_REACH) continue;
    }
    if (mode !== "guitar") {
      // the hand's own turn: target rotation · correction⁻¹ · source rotation⁻¹
      pair.target.getWorldQuaternion(m.q);
      m.q.multiply(m.qs.copy(pair.correction).invert()).multiply(pair.source.getWorldQuaternion(m.qs).invert()).normalize();
    }
    m.delta.compose(m.to, m.q, m.one).multiply(m.tmp.makeTranslation(-m.from.x, -m.from.y, -m.from.z));

    // a guitar's body and upper horn kept out of her chest, tie and waist
    if (mode === "guitar" && guitar && c.torso) {
      let chestPush = 0;
      m.tmp.multiplyMatrices(m.delta, m.authored);
      c.torso.waist.getWorldPosition(m.waist);
      c.torso.chest.getWorldPosition(m.chest);
      c.torso.chest.getWorldQuaternion(m.qs);
      m.fwd.copy(c.torso.chestForwardLocal).applyQuaternion(m.qs).normalize();
      const segLenSq = m.waist.distanceToSquared(m.chest);
      for (const bp of guitar.backPoints) {
        m.sp.copy(bp).applyMatrix4(m.tmp);
        const u = segLenSq > 1e-8
          ? Math.max(-0.2, Math.min(1.15, m.diff.subVectors(m.sp, m.waist).dot(m.a.subVectors(m.chest, m.waist)) / segLenSq))
          : 0.5;
        m.cp.copy(m.waist).lerp(m.chest, Math.max(0, Math.min(1, u)));
        m.diff.subVectors(m.sp, m.cp);
        const fwdDist = m.diff.dot(m.fwd);
        const latSq = Math.max(0, m.diff.lengthSq() - fwdDist * fwdDist);
        // only points across the torso's width (about 18 cm) and inside its depth (about 13 cm)
        const torsoDepth = 0.115 + 0.015 * Math.max(0, Math.min(1, u));
        if (latSq < 0.18 * 0.18 && fwdDist < torsoDepth && fwdDist > -0.16) chestPush = Math.max(chestPush, torsoDepth - fwdDist);
      }
      chestPush = Math.min(MAX_CHEST_PUSH, chestPush);
      if (chestPush > 1e-4) {
        m.delta.elements[12] += m.fwd.x * chestPush;
        m.delta.elements[13] += m.fwd.y * chestPush;
        m.delta.elements[14] += m.fwd.z * chestPush;
      }
    }

    m.tmp.multiplyMatrices(m.delta, m.authored);
    m.parentInv.copy(node.parent.matrixWorld).invert();
    m.tmp.premultiply(m.parentInv).decompose(node.position, node.quaternion, node.scale);
    node.updateWorldMatrix(false, true);

    if (mode === "guitar" && guitar) {
      const mw = node.matrixWorld;
      const sc = (Math.hypot(mw.elements[0], mw.elements[1], mw.elements[2]) + Math.hypot(mw.elements[4], mw.elements[5], mw.elements[6]) +
        Math.hypot(mw.elements[8], mw.elements[9], mw.elements[10])) / 3 || 1;
      for (const col of guitar.colliders) {
        outColliders.push({ a: col.a.clone().applyMatrix4(mw), b: col.b.clone().applyMatrix4(mw), rA: col.r * sc, rB: col.r * sc });
      }
    }
  }
}
