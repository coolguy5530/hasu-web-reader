import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { createPjskFace } from "./pjskFace";
import {
  newPjskShaderState,
  preparePjskShaders,
  setPjskShaderTime,
  updatePjskShaderState,
  type PjskShaderState,
} from "./pjskMaterial";
import { BONE_MAP, createPjskRetarget } from "./pjskRetarget";
import { createUtjSpringBones } from "./utjSpringBone";
import { assetUrl } from "../../remoteAssets";
import { playStoryMotion, updateStoryMotion, type MotionHost, type StoryMotionStart } from "../storyMotion";

/**
 * The PJSK cast swap: a Project Sekai model stands in for a Hasu character. The Hasu character
 * stays loaded with its meshes hidden, so the story motion, breathing, look-at and expressions keep
 * running on it exactly as before.
 *
 * Body: the stand-in plays its own copy of each story motion, baked onto it with Unity's humanoid
 * retargeting (scripts/pjsk_bake_motions.py, `pjsk/3d/motions/<model>/<motion>.glb`): StageCanvas
 * starts it with the same command on the same frame as the Hasu motion, and the same storyMotion.ts
 * runs both, so switches, blends and breathing match. Look-at (computed on the Hasu rig) carries over
 * as the turn it adds to the spine and head. A motion that isn't baked falls back to copying the Hasu
 * pose bone by bone (pjskRetarget.ts) until the next baked one.
 *
 * Face weights are copied (pjskFace.ts), and hair and skirt run PJSK's spring bones
 * (utjSpringBone.ts). Models come from scripts/export_pjsk_model.py, listed in `pjsk/models.json`.
 */

export interface PjskModelEntry {
  id: string;
  name: string;
  characterId: number;
  heightM: number;
  glbUrl: string;
}

/** The Hasu character's look-at (StoryLookAt): its bones, parents first, with their pre-look-at rotation. */
export interface LookBonesSource {
  lookBones(): ReadonlyArray<{ bone: THREE.Object3D; before: THREE.Quaternion }>;
}

export interface CastSwap {
  modelId: string;
  /** The stand-in itself (the live viewer matches its visibility to the hidden member's). */
  model: THREE.Object3D;
  /** The stand-in's Unity-baked copy of a story motion, or null if it isn't baked. */
  prepareMotion(motionId: string): Promise<THREE.AnimationClip[] | null>;
  /** Start a story motion on the stand-in, with the Hasu motion's command, on the same frame; null
   * clips (not baked): copy the Hasu pose until the next baked motion. */
  playMotion(clips: THREE.AnimationClip[] | null, motionId: string, start: StoryMotionStart): void;
  /** pose(dt, lookAt), then finish(dt, timeSec). The live viewer plays no baked motions: it always copies the pose. */
  update(dt: number, timeSec?: number, lookAt?: LookBonesSource): void;
  /** The body, after the Hasu character's motion, look-at and emotion: the baked motion advanced by `dt` with the
   * Hasu look-at carried over, or the bone-by-bone copy and bodyPose; then the hips' placement. The story reader runs
   * every character's, then its contact hand IK (contactIk.ts), then each finish(). */
  pose(dt?: number, lookAt?: LookBonesSource): void;
  /** After the body: the prefab's rig components, the face, the spring bones (by `dt` seconds), shader state.
   * `timeSec` is the stage clock, for the shaders' time (wall clock if not given). */
  finish(dt: number, timeSec?: number): void;
  /** The stand-in's bone for a mapped Hasu bone (pjskRetarget's BONE_MAP), or null. */
  targetOf(bone: THREE.Object3D): THREE.Object3D | null;
  /**
   * Poses the stand-in's body after the bone-by-bone copy (no baked story motion playing), before its helper bones,
   * face and springs: the live viewer solves the stream's muscles on the stand-in's own Avatar instead
   * (src/live/pjskHumanoid.ts).
   */
  bodyPose: ((model: THREE.Object3D) => void) | null;
  /**
   * Where a hand prop on the Hasu bone `bone` hangs on the stand-in: a node on the matching PJSK bone in the Hasu
   * bone's frame (rotation back through the retarget's rest correction, the Hasu bone's scale), so the prop keeps the
   * story command's local transform (exact while the copy poses the body and `bodyPose` is null: the retarget sets the
   * mapped bones). While a baked motion plays, a hand's socket turns by the model's measured Unity hand frames
   * instead (hands.json), as Unity posed that hand. An unmapped node hangs off its nearest mapped ancestor at its
   * current offset. Props (`userData.charItem`) the character holds at attach move over; detaching moves them all
   * back. Nodes the host places on the stand-in itself each frame (`userData.castSwapKeep`: the live viewer's prop
   * holders) stay where they are, shown.
   */
  socket(bone: THREE.Object3D): THREE.Object3D | null;
  detach(): void;
}

function restTop(model: THREE.Object3D): number {
  model.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(model, true).max.y;
}

type Xyz = [number, number, number] | null | undefined;

/** Unity Euler degrees (applied Z, X, Y) -> glTF quaternion (x mirrored), as pjsk.cleista.cc's loader.js unityEulerToQuat. */
function unityEulerToQuat(e: Xyz): THREE.Quaternion {
  const [x, y, z] = (e ?? [0, 0, 0]).map(THREE.MathUtils.degToRad);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), y);
  q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), x));
  q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), z));
  return new THREE.Quaternion(q.x, -q.y, -q.z, q.w);
}
/** Unity vector -> glTF axes (loader.js unityVec). */
const unityVec = (v: Xyz, fallback: [number, number, number] = [0, 0, 0]) => {
  const [x, y, z] = v ?? fallback;
  return new THREE.Vector3(-x, y, z);
};

interface ExtraBoneExtras {
  reference: number;
  coefficient: number;
  axis: [number, number, number];
  /** Unity RotationOrder (0 XYZ, 1 XZY, 2 YZX, 3 YXZ, 4 ZXY, 5 ZYX: the order the axes are applied in) */
  rotationOrder?: number;
  defaultEulerAngles?: Xyz;
}
/** Unity RotationOrder -> three's Euler order (three names the axes outermost first, so the name reverses) */
const EULER_ORDER: THREE.EulerOrder[] = ["ZYX", "YZX", "XZY", "ZXY", "YXZ", "XYZ"];
/** Unity WorldUpType */
const UP = { scene: 0, object: 1, objectRotation: 2, vector: 3, none: 4 } as const;
interface ConstraintExtras {
  type: "AimConstraint" | "PositionConstraint" | "RotationConstraint" | "ParentConstraint";
  weight: number;
  sources: [number, number][];
  rotationAtRest?: Xyz;
  translationAtRest?: Xyz;
  rotationOffset?: Xyz;
  translationOffset?: Xyz;
  rotationOffsets?: Xyz[];
  translationOffsets?: Xyz[];
  aimVector?: Xyz;
  upVector?: Xyz;
  worldUpVector?: Xyz;
  worldUpObject?: number | null;
  upType?: number;
}

const _q = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qd = new THREE.Quaternion(), _qs = new THREE.Quaternion();
const _qw = new THREE.Quaternion(), _qLook = new THREE.Quaternion(), _qUp = new THREE.Quaternion(), _twist = new THREE.Quaternion();
const _m = new THREE.Matrix4(), _mT = new THREE.Matrix4(), _mA = new THREE.Matrix4(), _mB = new THREE.Matrix4();
const _p = new THREE.Vector3(), _a = new THREE.Vector3(), _t = new THREE.Vector3(), _up = new THREE.Vector3();
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3();
const _euler = new THREE.Euler();

function basisFrom(fwd: THREE.Vector3, upHint: THREE.Vector3, out: THREE.Matrix4) {
  _bz.copy(fwd).normalize();
  _bx.crossVectors(upHint, _bz);
  if (_bx.lengthSq() < 1e-8) _bx.crossVectors(_by.set(1, 0, 0), _bz);
  _bx.normalize();
  _by.crossVectors(_bz, _bx);
  return out.makeBasis(_bx, _by, _bz);
}

/**
 * The prefabs' rig components the game runs after the animation, from the node extras export_pjsk_model.py writes
 * (`pjskExtraBone`, `pjskConstraints`): Sekai.ExtraBone (the arm/forearm roll and elbow-support helpers) and Unity's
 * Aim/Position/Rotation/ParentConstraint (the skirt roots aiming at the knees, the hair roots following the chest).
 * The cast swap maps only the main bones: without these the roll bones stayed at rest (stiff arms) and the skirt hung
 * straight through high knees. Ported from pjsk-hasu's pjskPerformer.ts (after pjsk.cleista.cc's loader.js
 * ConstraintDriver / ExtraBoneDriver), in its order: extra bones, then constraints in node order. Constraint weights,
 * offsets and up types are the prefab's; the affect-axis flags aren't applied (every constraint in the 26 models
 * affects all three).
 *
 * ExtraBone: helper = rest × AngleAxis(axis, coefficient × (the reference bone's local Euler angle about the axis, in
 * the component's `rotationOrder`, − `defaultEulerAngles`)). The Euler reading is inferred from the component's
 * fields (Cleista's loader takes a swing-twist angle instead); no PJSK client code was at hand to check it. In the
 * x-mirrored glTF space the Euler order is unchanged and the Y/Z angles change sign, which cancels against the twist
 * applied in the same space, so only the default's sign needs flipping.
 */
function sekaiRigDriver(model: THREE.Object3D): () => void {
  const byIndex = new Map<number, THREE.Object3D>();
  model.traverse((n) => {
    if (typeof n.userData.utjNode === "number") byIndex.set(n.userData.utjNode, n);
  });
  const extraBones: {
    node: THREE.Object3D;
    ref: THREE.Object3D;
    axis: THREE.Vector3;
    component: "x" | "y" | "z";
    order: THREE.EulerOrder;
    zero: number;
    coefficient: number;
    rest: THREE.Quaternion;
  }[] = [];
  const constraints: {
    def: ConstraintExtras;
    node: THREE.Object3D;
    sources: { node: THREE.Object3D; weight: number; offset: THREE.Quaternion; positionOffset: THREE.Vector3 }[];
    restLocal: THREE.Quaternion;
    offset: THREE.Quaternion;
    restPosition: THREE.Vector3;
    positionOffset: THREE.Vector3;
    aimVector: THREE.Vector3;
    upVector: THREE.Vector3;
    worldUpVector: THREE.Vector3;
    worldUpObject: THREE.Object3D | null;
  }[] = [];
  model.traverse((node) => {
    const eb = node.userData.pjskExtraBone as ExtraBoneExtras | undefined;
    const ref = eb ? byIndex.get(eb.reference) : undefined;
    if (eb && ref) {
      const [ax, ay] = eb.axis;
      const component = ax ? "x" : ay ? "y" : "z";
      const i = { x: 0, y: 1, z: 2 }[component];
      const zero = THREE.MathUtils.degToRad(eb.defaultEulerAngles?.[i] ?? 0) * (component === "x" ? 1 : -1);
      extraBones.push({ node, ref, component, zero, coefficient: eb.coefficient, rest: node.quaternion.clone(),
        order: EULER_ORDER[eb.rotationOrder ?? 4] ?? "YXZ",
        axis: new THREE.Vector3(component === "x" ? 1 : 0, component === "y" ? 1 : 0, component === "z" ? 1 : 0) });
    }
    for (const def of (node.userData.pjskConstraints as ConstraintExtras[] | undefined) ?? []) {
      const parent = def.type === "ParentConstraint";
      // a ParentConstraint's offsets are per source (index into def.sources)
      const sources = def.sources.flatMap(([i, weight], k) => {
        const n = byIndex.get(i);
        return n && weight > 0 ? [{ node: n, weight,
          offset: unityEulerToQuat(parent ? def.rotationOffsets?.[k] : null),
          positionOffset: unityVec(parent ? def.translationOffsets?.[k] : null) }] : [];
      });
      if (!sources.length || !node.parent) continue;
      const aim = unityVec(def.aimVector, [1, 0, 0]);
      const up = unityVec(def.upVector, [0, 1, 0]);
      constraints.push({
        def, node, sources,
        restLocal: unityEulerToQuat(def.rotationAtRest),
        offset: unityEulerToQuat(def.rotationOffset),
        restPosition: unityVec(def.translationAtRest),
        positionOffset: unityVec(def.translationOffset),
        aimVector: aim.lengthSq() < 1e-8 ? aim.set(1, 0, 0) : aim,
        upVector: up.lengthSq() < 1e-8 ? up.set(0, 1, 0) : up,
        worldUpVector: unityVec(def.worldUpVector, [0, 1, 0]),
        worldUpObject: def.worldUpObject != null ? byIndex.get(def.worldUpObject) ?? null : null,
      });
    }
  });

  /** weighted quaternion mean into _q (signs aligned to the first), from each source's rotation (× its offset) */
  const blendRotations = (it: (typeof constraints)[number], withOffsets: boolean) => {
    _q.set(0, 0, 0, 0);
    it.sources.forEach((s, i) => {
      s.node.updateWorldMatrix(true, false);
      _qw.setFromRotationMatrix(_m.extractRotation(s.node.matrixWorld));
      if (withOffsets) _qw.multiply(s.offset);
      if (i === 0) _qs.copy(_qw);
      const w = _qw.dot(_qs) < 0 ? -s.weight : s.weight;
      _q.set(_q.x + _qw.x * w, _q.y + _qw.y * w, _q.z + _qw.z * w, _q.w + _qw.w * w);
    });
    _q.normalize();
  };

  return () => {
    for (const it of extraBones) {
      const angle = _euler.setFromQuaternion(it.ref.quaternion, it.order)[it.component] - it.zero;
      it.node.quaternion.copy(it.rest).multiply(_twist.setFromAxisAngle(it.axis, angle * it.coefficient));
    }
    for (const it of constraints) {
      const { type, weight } = it.def;
      it.node.parent!.updateWorldMatrix(true, false);
      if (type === "PositionConstraint" || type === "ParentConstraint") {
        // the weighted mean of the sources' positions (a ParentConstraint's: each source's own offset point)
        let total = 0;
        _p.set(0, 0, 0);
        for (const s of it.sources) {
          s.node.updateWorldMatrix(true, false);
          if (type === "ParentConstraint") _a.copy(s.positionOffset).applyMatrix4(s.node.matrixWorld);
          else _a.setFromMatrixPosition(s.node.matrixWorld);
          _p.addScaledVector(_a, s.weight);
          total += s.weight;
        }
        it.node.parent!.worldToLocal(_p.divideScalar(total));
        if (type === "PositionConstraint") _p.add(it.positionOffset);
        it.node.position.lerpVectors(it.restPosition, _p, weight);
        if (type === "PositionConstraint") continue;
      }
      _qp.setFromRotationMatrix(_m.extractRotation(it.node.parent!.matrixWorld)).invert();
      if (type === "ParentConstraint") {
        blendRotations(it, true);
        _qd.copy(_qp).multiply(_q);
      } else if (type === "RotationConstraint") {
        blendRotations(it, false);
        _qd.copy(_qp).multiply(_q.multiply(it.offset));
      } else {
        // AimConstraint: the aim vector at the (weighted) sources, the up vector by the world-up type
        _mT.makeTranslation(it.node.position.x, it.node.position.y, it.node.position.z);
        _p.setFromMatrixPosition(_m.copy(it.node.parent!.matrixWorld).multiply(_mT));
        let total = 0;
        _a.set(0, 0, 0);
        for (const s of it.sources) {
          s.node.updateWorldMatrix(true, false);
          _a.addScaledVector(_t.setFromMatrixPosition(s.node.matrixWorld), s.weight);
          total += s.weight;
        }
        _a.divideScalar(total).sub(_p);
        if (_a.lengthSq() < 1e-10) continue;
        _a.normalize();
        const upType = it.def.upType ?? UP.objectRotation;
        const obj = it.worldUpObject;
        obj?.updateWorldMatrix(true, false);
        if (upType === UP.vector || (upType === UP.objectRotation && !obj)) _up.copy(it.worldUpVector);
        else if (upType === UP.objectRotation) {
          _up.copy(it.worldUpVector).applyQuaternion(_qUp.setFromRotationMatrix(_m.extractRotation(obj!.matrixWorld)));
        } else if (upType === UP.object && obj) _up.setFromMatrixPosition(obj.matrixWorld).sub(_p);
        else _up.set(0, 1, 0); // SceneUp, and None (no model uses it)
        basisFrom(it.aimVector, it.upVector, _mA);
        basisFrom(_a, _up, _mB);
        _qLook.setFromRotationMatrix(_mB.multiply(_mA.transpose()));
        _qd.copy(_qp).multiply(_qLook.multiply(it.offset));
      }
      it.node.quaternion.copy(it.restLocal).slerp(_qd, weight);
    }
  };
}

export async function attachCastSwap(opts: {
  /** where the stand-in is added: the character's group in the story reader, the scene in the live viewer */
  rootGroup: THREE.Object3D;
  /** the Hasu character's model (keeps animating, meshes hidden) */
  source: THREE.Object3D;
  entry: PjskModelEntry;
  loadGltf: (url: string) => Promise<GLTF>;
  /** GPU warm-up for the stand-in, awaited before it replaces the character on screen */
  prepare?: (model: THREE.Object3D) => Promise<void>;
  /**
   * The source's root stays put and its hips carry where she stands (the live viewer: her stage position), with
   * `rootGroup` in the source root's frame. The stand-in's hips then keep their own height above the source's rest
   * point (rest hip heights). Otherwise their height is the source's scaled by the bodies' ratio, right when
   * `rootGroup` carries the placement (the story reader). Across the floor they follow the source's 1:1 either way.
   */
  posedInWorld?: boolean;
}): Promise<CastSwap | null> {
  const handFramesP: Promise<Record<string, Record<string, [number, number, number, number]>>> = fetch(
    assetUrl(`/assets/pjsk/3d/motions/${opts.entry.id}/hands.json`)
  )
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  const gltf = await opts.loadGltf(opts.entry.glbUrl);
  // Materials are shared by every clone of the model, so their per-model state (_FaceFront) is too.
  const scene = gltf.scene as THREE.Object3D & { userData: { pjskShaders?: Promise<void>; pjskState?: PjskShaderState } };
  if (!scene.userData.pjskShaders) {
    const shaderState = newPjskShaderState();
    scene.userData.pjskState = shaderState;
    scene.userData.pjskShaders = preparePjskShaders(
      scene,
      (index) => gltf.parser.getDependency("texture", index),
      shaderState
    );
  }
  await scene.userData.pjskShaders;
  const shaderState = scene.userData.pjskState!;
  const model = SkeletonUtils.clone(gltf.scene);
  model.name = `pjsk_${opts.entry.id}`;
  const retarget = createPjskRetarget(opts.source, model);
  if (!retarget) {
    console.warn(`[castSwap] ${opts.entry.id}: no hips to retarget from/to`);
    return null;
  }
  if (retarget.missing.length) console.info(`[castSwap] ${opts.entry.id}: unmapped bones`, retarget.missing);
  const face = createPjskFace(opts.source, model);
  const sekaiRig = sekaiRigDriver(model);
  // On the rest pose, before any scaling. readerCollision: keep the hair out of the body in Hasu's
  // tilted and seated poses (more colliders than the game gives it, along the whole bone).
  const springs = createUtjSpringBones(model, { readerCollision: true });
  const nativeTop = restTop(model);
  // CharacterModel.headTransform, and SekaiCharacterHair's offset (export_pjsk_model.py extras)
  const head = model.getObjectByName("Head") ?? null;
  let hairOffset: THREE.Vector3 | null = null;
  model.traverse((n) => {
    const h = n.userData.sekaiCharacterHair as { offset: [number, number, number] } | undefined;
    if (h && !hairOffset) hairOffset = new THREE.Vector3(...h.offset);
  });
  await opts.prepare?.(model);
  const handFrames = await handFramesP;

  // The Hasu scene can be shared by overlapping syncs of the same character (a superseded load can finish
  // after the newer one), so the hidden meshes are recorded on the scene and shown again only when the
  // last stand-in on it detaches.
  const state = opts.source.userData as { castSwapHidden?: THREE.Object3D[]; castSwapCount?: number };
  // Hand props (`userData.charItem`, StageCanvas) aren't hidden: they move to the stand-in below. Nor are nodes the
  // host places on the stand-in itself each frame (`userData.castSwapKeep`: the live viewer's prop holders).
  if (!state.castSwapHidden) {
    const hidden: THREE.Object3D[] = (state.castSwapHidden = []);
    const hide = (n: THREE.Object3D) => {
      if (n.userData.charItem || n.userData.castSwapKeep) return;
      if ((n as THREE.Mesh).isMesh && n.visible) {
        n.visible = false;
        hidden.push(n);
      }
      n.children.forEach(hide);
    };
    hide(opts.source);
  }
  state.castSwapCount = (state.castSwapCount ?? 0) + 1;
  opts.rootGroup.add(model);
  let detached = false;

  // the stand-in's own height (Project SEKAI's gameCharacters.height): at the replaced character's hip
  // height, its shorter torso put its head well below hers. The game's own scale: CharacterModel.Setup
  // (JP 7.1.1 RVA 0x5443744) sets the model's Position node to localScale = gameCharacters.height * 0.01
  // (ModelUtility.CreateCharacterModel, 0x508DCD8), so a ~0.98-unit model at 1.58 stands ~1.55 m, not 1.58 m
  model.scale.setScalar(opts.entry.heightM);
  springs?.reset();
  // the stand-in's own story motion (Unity-baked clips), run by storyMotion.ts like the Hasu one
  const host: MotionHost = { mixer: new THREE.AnimationMixer(model) };
  const baked = new Map<string, Promise<THREE.AnimationClip[] | null>>();
  let playingBaked = false;
  const look = createLookCarry(opts.source, model);
  if (import.meta.env.DEV) {
    const w = window as unknown as { __castSwaps?: Record<string, unknown> };
    (w.__castSwaps ??= {})[opts.entry.id] = { model, source: opts.source, retarget, springs, nativeTop, host, THREE };
  }

  const sockets = new Map<THREE.Object3D, THREE.Object3D>();
  // hand sockets' two rotations: the copy's (correction⁻¹) and a baked motion's (hands.json)
  const handSockets: { socket: THREE.Object3D; copy: THREE.Quaternion; baked: THREE.Quaternion }[] = [];
  const worldScale = (o: THREE.Object3D) => new THREE.Vector3().setFromMatrixScale(o.matrixWorld).x;

  const swap: CastSwap = {
    modelId: opts.entry.id,
    model,
    bodyPose: null,
    prepareMotion(motionId) {
      let p = baked.get(motionId);
      if (!p) {
        p = opts
          .loadGltf(assetUrl(`/assets/pjsk/3d/motions/${opts.entry.id}/${motionId}.glb`))
          .then((g) => (g.animations.length ? g.animations : null))
          .catch(() => null);
        baked.set(motionId, p);
      }
      return p;
    },
    playMotion(clips, motionId, start) {
      if (!clips) {
        if (playingBaked) host.mixer.stopAllAction();
        playingBaked = false;
        host.storyMotion = undefined;
        return;
      }
      look.restore();
      playStoryMotion(host, clips, motionId, start);
      playingBaked = true;
    },
    socket(bone) {
      const known = sockets.get(bone);
      if (known) return known;
      const pair = retarget.pairOf(bone);
      let socket: THREE.Object3D;
      if (pair) {
        // the target bone's rotation is the source's × correction, so × correction⁻¹ gives the source's back
        socket = new THREE.Object3D();
        socket.quaternion.copy(pair.correction).invert();
        // "<Rig>_LHand" -> hands.json[<Rig>].LeftHand: Q = postQ_pjsk · postQ_hasu⁻¹ (Unity's normalized hand frames,
        // measured by pjsk_bake_motions.py with each rig's game Avatar), the hand's relation under a baked motion
        const m = /^(.+)_([LR])Hand$/.exec(bone.name);
        const q = m ? handFrames[m[1]]?.[m[2] === "L" ? "LeftHand" : "RightHand"] : undefined;
        if (q) {
          const h = { socket, copy: socket.quaternion.clone(), baked: new THREE.Quaternion(...q).normalize() };
          handSockets.push(h);
          if (playingBaked) socket.quaternion.copy(h.baked);
        }
        bone.updateWorldMatrix(true, false);
        pair.target.updateWorldMatrix(true, false);
        socket.scale.setScalar(worldScale(bone) / worldScale(pair.target));
        pair.target.add(socket);
      } else {
        // an unmapped node (a costume socket, a helper bone): its offset from the nearest mapped ancestor, as now
        let up = bone.parent;
        while (up && up !== opts.source && !retarget.pairOf(up)) up = up.parent;
        const base = up && up !== opts.source ? swap.socket(up) : null;
        if (!base || !up) return null;
        socket = new THREE.Object3D();
        bone.updateWorldMatrix(true, false);
        _m.copy(up.matrixWorld).invert().multiply(bone.matrixWorld);
        _m.decompose(socket.position, socket.quaternion, socket.scale);
        base.add(socket);
      }
      socket.name = `socket_${bone.name}`;
      socket.updateWorldMatrix(false, false); // read at once by contactIk.ts
      sockets.set(bone, socket);
      return socket;
    },
    update(dt, timeSec, lookAt) {
      swap.pose(dt, lookAt);
      swap.finish(dt, timeSec);
    },
    targetOf: (bone) => retarget.pairOf(bone)?.target ?? null,
    pose(dt = 0, lookAt) {
      for (const h of handSockets) h.socket.quaternion.copy(playingBaked ? h.baked : h.copy);
      if (playingBaked) {
        look.restore();
        updateStoryMotion(host, dt);
        if (lookAt) look.apply(lookAt);
        if (opts.posedInWorld) return;
        // Unity scales the clip's hips by the bodies' ratio, so across the floor they'd stand off the source's by
        // (k − 1) × the source's offset from her root, as the copy did before it followed 1:1 (below): move the model
        // so the hips land on the source's, keeping the clip's own height
        model.position.set(0, 0, 0);
        model.updateMatrixWorld(true);
        retarget.sourceHipBone.updateWorldMatrix(true, false);
        const parent = model.parent ?? opts.rootGroup;
        const want = parent.worldToLocal(retarget.sourceHipBone.getWorldPosition(new THREE.Vector3()));
        const have = parent.worldToLocal(retarget.targetHip.getWorldPosition(new THREE.Vector3()));
        model.position.set(want.x - have.x, 0, want.z - have.z);
        return;
      }
      retarget.update();
      swap.bodyPose?.(model);
      // The retarget puts her hips at k × the source's (k = scale / hipRatio); move the model by (1 - k) × the source
      // hips' offset across the floor so they land on the source's. Story motions can stand the character well off her
      // root (105-ep4-part3 lines 2–3: 0.79 m); scaled, the stand-in stood 13 cm off, feet and hands (Kosuzu's
      // shoulders) missed. Vertically, see posedInWorld.
      const k = model.scale.x / retarget.hipRatio;
      const hips = retarget.sourceHips;
      model.position.set(hips.x, opts.posedInWorld ? hips.y - retarget.sourceRestHipY : 0, hips.z).multiplyScalar(1 - k);
    },
    finish(dt, timeSec) {
      sekaiRig();
      face?.();
      springs?.update(dt);
      if (head) updatePjskShaderState(shaderState, head, hairOffset);
      setPjskShaderTime(timeSec ?? performance.now() / 1000);
    },
    detach() {
      if (detached) return;
      detached = true;
      for (const [bone, socket] of sockets) for (const prop of [...socket.children]) bone.add(prop);
      opts.rootGroup.remove(model);
      state.castSwapCount = (state.castSwapCount ?? 1) - 1;
      if (state.castSwapCount > 0) return;
      for (const n of state.castSwapHidden ?? []) n.visible = true;
      state.castSwapHidden = undefined;
    },
  };
  // the props she already holds move to the stand-in (detach moves them back)
  const held: THREE.Object3D[] = [];
  opts.source.traverse((n) => {
    if (n.userData.charItem) held.push(n);
  });
  for (const prop of held) {
    const socket = prop.parent && swap.socket(prop.parent);
    if (socket) socket.add(prop);
  }
  return swap;
}

/**
 * Carry the Hasu look-at over to the stand-in: per look bone (spine, neck, head), the turn the look-at
 * added in the Hasu model's space, applied to the matching PJSK bone in the PJSK model's space (both
 * models face the same way under the character's root). `restore` puts the animated rotations back,
 * since the mixer won't rewrite a held pose (the same reason StoryLookAt.restore exists).
 */
function createLookCarry(source: THREE.Object3D, model: THREE.Object3D) {
  const suffixes = Object.keys(BONE_MAP);
  const targetOf = new Map<THREE.Object3D, THREE.Object3D | null>();
  const saved: { bone: THREE.Object3D; q: THREE.Quaternion }[] = [];
  const srcRootInv = new THREE.Quaternion();
  const dstRootInv = new THREE.Quaternion();
  const tmp = new THREE.Quaternion();
  const rootQ = (node: THREE.Object3D, rootInv: THREE.Quaternion) => node.getWorldQuaternion(new THREE.Quaternion()).premultiply(rootInv);

  return {
    restore() {
      for (const s of saved) s.bone.quaternion.copy(s.q);
      saved.length = 0;
    },
    apply(lookAt: LookBonesSource) {
      const bones = lookAt.lookBones();
      source.updateMatrixWorld(true);
      model.updateMatrixWorld(true);
      source.getWorldQuaternion(srcRootInv).invert();
      model.getWorldQuaternion(dstRootInv).invert();
      // the look-at's turn per bone (source model space), and the stand-in's animated rotations
      const preByBone = new Map<THREE.Object3D, THREE.Quaternion>();
      const work: { dst: THREE.Object3D; turn: THREE.Quaternion; animated: THREE.Quaternion }[] = [];
      for (const { bone, before } of bones) {
        if (!targetOf.has(bone)) {
          const suffix = suffixes.find((k) => bone.name.endsWith(`_${k}`) || bone.name.endsWith(k));
          targetOf.set(bone, suffix ? model.getObjectByName(BONE_MAP[suffix]) ?? null : null);
        }
        const parentPre = bone.parent ? preByBone.get(bone.parent) ?? rootQ(bone.parent, srcRootInv) : new THREE.Quaternion();
        const pre = parentPre.clone().multiply(before);
        preByBone.set(bone, pre);
        const dst = targetOf.get(bone);
        if (!dst) continue;
        const turn = rootQ(bone, srcRootInv).multiply(pre.clone().invert());
        work.push({ dst, turn, animated: rootQ(dst, dstRootInv) });
      }
      // parents first: each bone's new model-space rotation, made local to its (already turned) parent
      for (const { dst, turn, animated } of work) {
        saved.push({ bone: dst, q: dst.quaternion.clone() });
        const target = turn.multiply(animated);
        const parent = dst.parent ? rootQ(dst.parent, dstRootInv) : new THREE.Quaternion();
        dst.quaternion.copy(tmp.copy(parent).invert().multiply(target)).normalize();
        dst.updateMatrixWorld(true);
      }
    },
  };
}
