import * as THREE from "three";

/**
 * Cast swap only: copy a Hasu character's pose onto a Project Sekai model every frame.
 *
 * PJSK's Avatars are Generic (no humanoid muscle data), so the motion can't be solved on the PJSK
 * rig the way Unity would. This follows Cleista's uma.cleista.cc (`js/mv/uma-retarget.js`, Uma
 * Musume models in PJSK MVs): the source character keeps playing everything (story motion,
 * breathing, look-at) on its own hidden rig, and each mapped target bone takes the source bone's
 * root-space rotation times a constant correction measured at rest:
 *
 *   correction = sourceRest⁻¹ · align(target bone direction → source bone direction) · targetRest
 *
 * so the two rest poses don't have to match (Hasu binds in an A-pose, PJSK in a T-pose). The hips
 * take the source hips' position, scaled by the ratio of the rest hip heights. Hands near the chest
 * or each other are then put back where the source's are (relative to the chest, scaled to the
 * torso) by a two-bone arm IK, since PJSK's proportions move them under the rotation copy alone.
 *
 * This is the one place the reader hand-rolls a pose transfer (agreed for this feature only);
 * everything else goes through the game's own data or canonical libraries.
 */

/** Hasu body bone suffix (after `<Chr>DeA_`) -> PJSK bone name */
const BONE_MAP: Record<string, string> = {
  Hips: "Hip",
  Spine_01: "Waist",
  Spine_02: "Spine",
  Spine_03: "Chest",
  Neck: "Neck",
  Head: "Head",
};
for (const [h, p] of [
  ["L", "Left"],
  ["R", "Right"],
] as const) {
  Object.assign(BONE_MAP, {
    [`${h}Shoulder`]: `${p}_Shoulder`,
    [`${h}Arm`]: `${p}_Arm`,
    [`${h}ForeArm`]: `${p}_Elbow`,
    [`${h}Hand`]: `${p}_Wrist`,
    [`${h}UpLeg`]: `${p}_Thigh`,
    [`${h}Leg`]: `${p}_Knee`,
    [`${h}Foot`]: `${p}_Ankle`,
    [`${h}ToeBase`]: `${p}_Toe`,
  });
  for (const f of ["Thumb", "Index", "Middle", "Ring", "Pinky"]) {
    for (const s of ["01", "02", "03"]) BONE_MAP[`${h}Hand${f}_${s}`] = `${p}_${f}_${s}`;
  }
}

/** PJSK bone -> the child that gives its direction (for the rest alignment) */
const NEXT: Record<string, string> = { Hip: "Waist", Waist: "Spine", Spine: "Chest", Chest: "Neck", Neck: "Head" };
for (const side of ["Left", "Right"]) {
  for (const [a, b] of [
    ["Shoulder", "Arm"],
    ["Arm", "Elbow"],
    ["Elbow", "Wrist"],
    ["Wrist", "Middle_01"],
    ["Thigh", "Knee"],
    ["Knee", "Ankle"],
    ["Ankle", "Toe"],
  ]) {
    NEXT[`${side}_${a}`] = `${side}_${b}`;
  }
  for (const f of ["Thumb", "Index", "Middle", "Ring", "Pinky"]) {
    NEXT[`${side}_${f}_01`] = `${side}_${f}_02`;
    NEXT[`${side}_${f}_02`] = `${side}_${f}_03`;
  }
}

interface Pair {
  source: THREE.Object3D;
  target: THREE.Object3D;
  correction: THREE.Quaternion;
  /** this frame's target rotation in the target root's space */
  rootQ: THREE.Quaternion;
}

/** `node`'s transform relative to `root`, from the local transforms on the way up. */
export function rootSpace(root: THREE.Object3D, node: THREE.Object3D): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  for (let n: THREE.Object3D | null = node; n && n !== root; n = n.parent) {
    n.updateMatrix();
    m.premultiply(n.matrix);
  }
  return m;
}

/**
 * The bone's bind (rest) transform relative to `root`, from a skin's inverse bind matrix: the
 * source rig is usually mid-motion when a swap is attached, so its current pose isn't the rest.
 */
export function bindSpace(root: THREE.Object3D, bone: THREE.Object3D): THREE.Matrix4 | null {
  let found: THREE.Matrix4 | null = null;
  root.traverse((n) => {
    if (found || !(n as THREE.SkinnedMesh).isSkinnedMesh) return;
    const mesh = n as THREE.SkinnedMesh;
    const i = mesh.skeleton.bones.indexOf(bone as THREE.Bone);
    if (i < 0) return;
    // GLTFLoader binds with the mesh's world matrix at load, when the scene root was the origin
    found = mesh.bindMatrix.clone().multiply(mesh.skeleton.boneInverses[i].clone().invert());
  });
  return found;
}

const pos = (m: THREE.Matrix4) => new THREE.Vector3().setFromMatrixPosition(m);
const rot = (m: THREE.Matrix4) => new THREE.Quaternion().setFromRotationMatrix(m).normalize();

export interface PjskRetarget {
  /** Copy the source's current pose onto the target (call after the source's motion and look-at). */
  update(): void;
  /** target scale that makes its rest hip height equal the source's */
  hipRatio: number;
  /** the source's hips in its root space (updated by update()), and their rest height */
  sourceHips: THREE.Vector3;
  sourceRestHipY: number;
  /** Hasu bones with no PJSK counterpart found */
  missing: string[];
}

/**
 * The Hasu body bones' name prefix: `KahDeA_` on the story costumes, `MegTwA_` and the like on the live
 * ones (export_live_costume.py): the `<prefix>Hips` bone with a `<prefix>Spine_01` child.
 */
export function hasuBodyPrefix(source: THREE.Object3D): string | null {
  let prefix: string | null = null;
  source.traverse((n) => {
    if (prefix || !(n as THREE.Bone).isBone || !n.name.endsWith("_Hips")) return;
    const p = n.name.slice(0, -"Hips".length);
    if (n.children.some((c) => c.name === `${p}Spine_01`)) prefix = p;
  });
  return prefix;
}

export function createPjskRetarget(source: THREE.Object3D, target: THREE.Object3D): PjskRetarget | null {
  const prefix = hasuBodyPrefix(source);
  if (!prefix) return null;
  const hips = source.getObjectByName(`${prefix}Hips`);
  if (!hips) return null;
  const sourceByName = new Map<string, THREE.Object3D>();
  source.traverse((n) => {
    if (n.name.startsWith(prefix)) sourceByName.set(n.name.slice(prefix.length), n);
  });
  const targetByName = new Map<string, THREE.Object3D>();
  target.traverse((n) => {
    if ((n as THREE.Bone).isBone || n.children.length) targetByName.set(n.name, n);
  });
  const toSource = Object.fromEntries(Object.entries(BONE_MAP).map(([h, p]) => [p, h]));

  const sourceRest = (suffix: string) => {
    const bone = sourceByName.get(suffix);
    return bone ? bindSpace(source, bone) ?? rootSpace(source, bone) : null;
  };
  const pairs: Pair[] = [];
  const missing: string[] = [];
  for (const [suffix, targetName] of Object.entries(BONE_MAP)) {
    const s = sourceByName.get(suffix);
    const t = targetByName.get(targetName);
    const sRest = sourceRest(suffix);
    if (!s || !t || !sRest) {
      if (s) missing.push(suffix);
      continue;
    }
    const tRest = rootSpace(target, t);
    const align = new THREE.Quaternion();
    const nextName = NEXT[targetName];
    const sChildRest = nextName ? sourceRest(toSource[nextName]) : null;
    const tChild = nextName ? targetByName.get(nextName) : undefined;
    if (sChildRest && tChild) {
      const sDir = pos(sChildRest).sub(pos(sRest)).normalize();
      const tDir = pos(rootSpace(target, tChild)).sub(pos(tRest)).normalize();
      align.setFromUnitVectors(tDir, sDir);
    }
    const correction = rot(sRest).invert().multiply(align).multiply(rot(tRest)).normalize();
    pairs.push({ source: s, target: t, correction, rootQ: new THREE.Quaternion() });
  }

  const targetHip = targetByName.get("Hip");
  const sourceHipRest = sourceRest("Hips");
  if (!targetHip || !sourceHipRest) return null;
  const hipRatio = pos(sourceHipRest).y / pos(rootSpace(target, targetHip)).y;
  const hipParentInv = rootSpace(target, targetHip.parent!).invert();

  const byTarget = new Map(pairs.map((p) => [p.target, p]));
  const order: THREE.Object3D[] = [];
  target.traverse((n) => {
    if (n !== target) order.push(n);
  });
  const rootQ = new Map<THREE.Object3D, THREE.Quaternion>(order.map((n) => [n, new THREE.Quaternion()]));
  rootQ.set(target, new THREE.Quaternion());
  const sourceRootInv = new THREE.Matrix4();
  const m = new THREE.Matrix4();
  const parentInv = new THREE.Quaternion();
  const hipPos = new THREE.Vector3();
  const sourceHips = new THREE.Vector3();

  // Hands. The rotation copy puts PJSK hands somewhere else than the Hasu hands (narrower shoulders,
  // shorter torso, longer arms), so hands that touch the chest or each other in a motion cross or
  // float. Where the source hand is near the chest or the other hand, a two-bone IK (analytic, law
  // of cosines) moves the PJSK hand to the same place relative to the upper chest, scaled by the
  // torso size, with the elbow bent toward the source elbow's side; the wrist keeps its copied
  // orientation. Hands away from the body keep the plain rotation copy.
  interface Arm {
    sArm: THREE.Object3D; sFore: THREE.Object3D; sHand: THREE.Object3D;
    tArm: THREE.Object3D; tElbow: THREE.Object3D; tWrist: THREE.Object3D;
    /** target upper/forearm lengths (target root units), source arm length (m) */
    l1: number; l2: number; sLen: number;
  }
  const sChest = sourceByName.get("Spine_03");
  const tChest = targetByName.get("Chest");
  const tNeck = targetByName.get("Neck");
  const arms: Arm[] = [];
  let torsoRatio = 0;
  if (sChest && tChest && tNeck) {
    const sChestRest = pos(sourceRest("Spine_03")!);
    const tChestRest = pos(rootSpace(target, tChest));
    const ratios: number[] = [];
    const sNeckRest = sourceRest("Neck");
    if (sNeckRest) ratios.push(pos(rootSpace(target, tNeck)).distanceTo(tChestRest) / pos(sNeckRest).distanceTo(sChestRest));
    for (const [h, p] of [["L", "Left"], ["R", "Right"]] as const) {
      const sArm = sourceByName.get(`${h}Arm`), sFore = sourceByName.get(`${h}ForeArm`), sHand = sourceByName.get(`${h}Hand`);
      const tArm = targetByName.get(`${p}_Arm`), tElbow = targetByName.get(`${p}_Elbow`), tWrist = targetByName.get(`${p}_Wrist`);
      const sa = sourceRest(`${h}Arm`), sf = sourceRest(`${h}ForeArm`), sh = sourceRest(`${h}Hand`);
      if (!sArm || !sFore || !sHand || !tArm || !tElbow || !tWrist || !sa || !sf || !sh) continue;
      const ta = pos(rootSpace(target, tArm)), te = pos(rootSpace(target, tElbow)), tw = pos(rootSpace(target, tWrist));
      ratios.push(ta.distanceTo(tChestRest) / pos(sa).distanceTo(sChestRest));
      arms.push({
        sArm, sFore, sHand, tArm, tElbow, tWrist,
        l1: ta.distanceTo(te), l2: te.distanceTo(tw),
        sLen: pos(sa).distanceTo(pos(sf)) + pos(sf).distanceTo(pos(sh)),
      });
    }
    torsoRatio = ratios.reduce((a, b) => a + b, 0) / Math.max(1, ratios.length);
  }
  const NEAR = 0.35, FAR = 0.65; // hand distance to the chest / other hand, in source arm lengths
  const tRootInv = new THREE.Matrix4();
  const v = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), d: new THREE.Vector3() };

  const srcPos = (o: THREE.Object3D, out: THREE.Vector3) => out.setFromMatrixPosition(o.matrixWorld).applyMatrix4(sourceRootInv);
  const tgtPos = (o: THREE.Object3D, out: THREE.Vector3) => out.setFromMatrixPosition(o.matrixWorld).applyMatrix4(tRootInv);

  /** Turn `bone` (world space, about its own origin) so the point `from` moves to `to` (both world). */
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion();
  const pivot = new THREE.Vector3(), u1 = new THREE.Vector3(), u2 = new THREE.Vector3();
  function aim(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) {
    bone.getWorldPosition(pivot);
    u1.subVectors(from, pivot).normalize();
    u2.subVectors(to, pivot).normalize();
    qa.setFromUnitVectors(u1, u2);
    bone.getWorldQuaternion(qb);
    bone.parent!.getWorldQuaternion(qc);
    bone.quaternion.copy(qc.invert().multiply(qa.multiply(qb))).normalize();
    bone.updateMatrixWorld(true);
  }

  function solveHands() {
    if (!arms.length || !sChest || !tChest) return;
    target.updateMatrixWorld(true);
    tRootInv.copy(target.matrixWorld).invert();
    const chestS = srcPos(sChest, new THREE.Vector3());
    const chestT = tgtPos(tChest, new THREE.Vector3());
    const hands = arms.map((a) => srcPos(a.sHand, new THREE.Vector3()));
    // desired hands (target root space): the same offset from the chest, scaled to the PJSK torso...
    const goals = hands.map((h) => h.clone().sub(chestS).multiplyScalar(torsoRatio).add(chestT));
    // ...but hands near each other keep their real separation around their (scaled) midpoint: PJSK
    // hands are about as big as Hasu ones, so a scaled-down gap makes them collide
    if (hands.length === 2) {
      const sLen = (arms[0].sLen + arms[1].sLen) / 2;
      const pair = 1 - THREE.MathUtils.smoothstep(hands[0].distanceTo(hands[1]) / sLen, NEAR, FAR);
      if (pair > 0) {
        const midS = new THREE.Vector3().addVectors(hands[0], hands[1]).multiplyScalar(0.5);
        const midT = midS.clone().sub(chestS).multiplyScalar(torsoRatio).add(chestT);
        const toNative = 1 / target.scale.x; // source metres -> target root units
        hands.forEach((h, i) => goals[i].lerp(h.clone().sub(midS).multiplyScalar(toNative).add(midT), pair));
      }
    }
    arms.forEach((arm, i) => {
      const handS = hands[i];
      const other = hands[1 - i];
      let d = handS.distanceTo(chestS);
      if (other) d = Math.min(d, handS.distanceTo(other));
      const w = 1 - THREE.MathUtils.smoothstep(d / arm.sLen, NEAR, FAR);
      if (w <= 0) return;
      const goal = v.a.copy(goals[i]);
      const fk = tgtPos(arm.tWrist, v.b);
      goal.lerpVectors(fk, goal, w);
      const shoulder = tgtPos(arm.tArm, new THREE.Vector3());
      const toGoal = new THREE.Vector3().subVectors(goal, shoulder);
      const reach = THREE.MathUtils.clamp(toGoal.length(), Math.abs(arm.l1 - arm.l2) + 1e-4, (arm.l1 + arm.l2) * 0.999);
      const dir = toGoal.normalize();
      goal.copy(shoulder).addScaledVector(dir, reach);
      // bend plane: the source elbow's offset from its shoulder-hand line
      const sA = srcPos(arm.sArm, new THREE.Vector3());
      const sE = srcPos(arm.sFore, new THREE.Vector3());
      const line = new THREE.Vector3().subVectors(handS, sA).normalize();
      const pole = sE.sub(sA);
      pole.addScaledVector(line, -pole.dot(line));
      pole.addScaledVector(dir, -pole.dot(dir));
      if (pole.lengthSq() < 1e-10) tgtPos(arm.tElbow, pole).sub(shoulder).addScaledVector(dir, -pole.dot(dir));
      pole.normalize();
      const along = (arm.l1 * arm.l1 - arm.l2 * arm.l2 + reach * reach) / (2 * reach);
      const up = Math.sqrt(Math.max(0, arm.l1 * arm.l1 - along * along));
      const elbow = new THREE.Vector3().copy(shoulder).addScaledVector(dir, along).addScaledVector(pole, up);
      // to world, then turn the upper arm and forearm; the wrist keeps its world rotation
      const wristQ = arm.tWrist.getWorldQuaternion(new THREE.Quaternion());
      const W = target.matrixWorld;
      aim(arm.tArm, arm.tElbow.getWorldPosition(v.c), elbow.applyMatrix4(W));
      aim(arm.tElbow, arm.tWrist.getWorldPosition(v.d), goal.applyMatrix4(W));
      arm.tElbow.getWorldQuaternion(qc);
      arm.tWrist.quaternion.copy(qc.invert().multiply(wristQ)).normalize();
      arm.tWrist.updateMatrixWorld(true);
    });
  }


  function update() {
    source.updateMatrixWorld(true);
    sourceRootInv.copy(source.matrixWorld).invert();
    for (const p of pairs) {
      m.multiplyMatrices(sourceRootInv, p.source.matrixWorld);
      p.rootQ.setFromRotationMatrix(m).normalize().multiply(p.correction);
    }
    // Parents before children: a mapped bone's local rotation is its target rotation seen from
    // its parent's (already updated) frame; unmapped nodes keep their local rotation.
    for (const node of order) {
      const parentQ = rootQ.get(node.parent!)!;
      const pair = byTarget.get(node);
      if (pair) {
        node.quaternion.copy(parentInv.copy(parentQ).invert()).multiply(pair.rootQ).normalize();
        rootQ.get(node)!.copy(pair.rootQ);
      } else {
        rootQ.get(node)!.copy(parentQ).multiply(node.quaternion);
      }
    }
    m.multiplyMatrices(sourceRootInv, hips!.matrixWorld);
    sourceHips.setFromMatrixPosition(m);
    hipPos.copy(sourceHips).divideScalar(hipRatio).applyMatrix4(hipParentInv);
    targetHip!.position.copy(hipPos);
    solveHands();
  }

  return { update, hipRatio, sourceHips, sourceRestHipY: pos(sourceHipRest).y, missing };
}
