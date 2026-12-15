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
import { createPjskRetarget } from "./pjskRetarget";
import { createUtjSpringBones } from "./utjSpringBone";

/**
 * The PJSK cast swap: a Project Sekai model stands in for a Hasu character. The Hasu character
 * stays loaded with its meshes hidden, so the story motion, breathing, look-at and expressions keep
 * running on it exactly as before; every frame its pose and face weights are copied onto the PJSK
 * model (pjskRetarget.ts, pjskFace.ts), and its hair and skirt run PJSK's spring bones
 * (utjSpringBone.ts). Models come from scripts/export_pjsk_model.py, listed in
 * `pjsk/models.json`.
 */

export interface PjskModelEntry {
  id: string;
  name: string;
  characterId: number;
  heightM: number;
  glbUrl: string;
}

export interface CastSwap {
  modelId: string;
  /** The stand-in itself (the live viewer matches its visibility to the hidden member's). */
  model: THREE.Object3D;
  /** Copy pose and face from the hidden Hasu character (after its motion, look-at and emotion),
   * then step the spring bones by `dt` seconds. */
  update(dt: number): void;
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
}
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
}

const _q = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qd = new THREE.Quaternion(), _qs = new THREE.Quaternion();
const _qw = new THREE.Quaternion(), _qLook = new THREE.Quaternion(), _qUp = new THREE.Quaternion(), _twist = new THREE.Quaternion();
const _m = new THREE.Matrix4(), _mT = new THREE.Matrix4(), _mA = new THREE.Matrix4(), _mB = new THREE.Matrix4();
const _p = new THREE.Vector3(), _a = new THREE.Vector3(), _t = new THREE.Vector3(), _up = new THREE.Vector3();
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3();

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
 * (`pjskExtraBone`, `pjskConstraints`): Sekai.ExtraBone (the arm/forearm roll and elbow-support helpers, `coefficient` ×
 * the reference bone's local twist about one axis, on the helper's rest) and Unity's Aim/Position/Rotation/
 * ParentConstraint (the skirt roots aiming at the knees, the hair roots following the chest). The cast swap maps only
 * the main bones: without these the roll bones stayed at rest (stiff arms) and the skirt hung straight through high
 * knees. Ported from pjsk-hasu's pjskPerformer.ts (after pjsk.cleista.cc's loader.js ConstraintDriver /
 * ExtraBoneDriver), in its order: extra bones, then constraints in node order. Constraint weights and offsets are the
 * prefab's; the affect-axis flags aren't applied (every constraint read so far affects all three).
 */
function sekaiRigDriver(model: THREE.Object3D): () => void {
  const byIndex = new Map<number, THREE.Object3D>();
  model.traverse((n) => {
    if (typeof n.userData.utjNode === "number") byIndex.set(n.userData.utjNode, n);
  });
  const extraBones: { node: THREE.Object3D; ref: THREE.Object3D; axis: THREE.Vector3; coefficient: number; rest: THREE.Quaternion }[] = [];
  const constraints: {
    def: ConstraintExtras;
    node: THREE.Object3D;
    sources: { node: THREE.Object3D; weight: number }[];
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
      extraBones.push({ node, ref, coefficient: eb.coefficient, rest: node.quaternion.clone(),
        axis: ax ? new THREE.Vector3(1, 0, 0) : ay ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1) });
    }
    for (const def of (node.userData.pjskConstraints as ConstraintExtras[] | undefined) ?? []) {
      const sources = def.sources.flatMap(([i, weight]) => (byIndex.get(i) && weight > 0 ? [{ node: byIndex.get(i)!, weight }] : []));
      if (!sources.length || !node.parent) continue;
      const parent = def.type === "ParentConstraint";
      const aim = unityVec(def.aimVector, [1, 0, 0]);
      const up = unityVec(def.upVector, [0, 1, 0]);
      constraints.push({
        def, node, sources,
        restLocal: unityEulerToQuat(def.rotationAtRest),
        offset: unityEulerToQuat(parent ? def.rotationOffsets?.[0] : def.rotationOffset),
        restPosition: unityVec(def.translationAtRest),
        positionOffset: unityVec(parent ? def.translationOffsets?.[0] : def.translationOffset),
        aimVector: aim.lengthSq() < 1e-8 ? aim.set(1, 0, 0) : aim,
        upVector: up.lengthSq() < 1e-8 ? up.set(0, 1, 0) : up,
        worldUpVector: unityVec(def.worldUpVector, [0, 1, 0]),
        worldUpObject: def.worldUpObject != null ? byIndex.get(def.worldUpObject) ?? null : null,
      });
    }
  });

  return () => {
    for (const it of extraBones) {
      const q = it.ref.quaternion;
      const proj = it.axis.x ? q.x : it.axis.y ? q.y : q.z;
      const angle = q.w < 0 ? 2 * Math.atan2(-proj, -q.w) : 2 * Math.atan2(proj, q.w);
      it.node.quaternion.copy(it.rest).multiply(_twist.setFromAxisAngle(it.axis, angle * it.coefficient));
    }
    for (const it of constraints) {
      const { type, weight } = it.def;
      const src = it.sources[0].node;
      const multi = it.sources.length > 1;
      src.updateWorldMatrix(true, false);
      it.node.parent!.updateWorldMatrix(true, false);
      if (type === "PositionConstraint") {
        let total = 0;
        _p.set(0, 0, 0);
        for (const s of it.sources) {
          s.node.updateWorldMatrix(true, false);
          _p.addScaledVector(_a.setFromMatrixPosition(s.node.matrixWorld), s.weight);
          total += s.weight;
        }
        it.node.parent!.worldToLocal(_p.divideScalar(total)).add(it.positionOffset);
        it.node.position.lerpVectors(it.restPosition, _p, weight);
        continue;
      }
      _qp.setFromRotationMatrix(_m.extractRotation(it.node.parent!.matrixWorld)).invert();
      if (type === "RotationConstraint" || type === "ParentConstraint") {
        _q.setFromRotationMatrix(_m.extractRotation(src.matrixWorld));
        if (multi) {
          const w0 = it.sources[0].weight;
          _qs.copy(_q);
          _q.set(_q.x * w0, _q.y * w0, _q.z * w0, _q.w * w0);
          for (let i = 1; i < it.sources.length; i++) {
            const s = it.sources[i];
            s.node.updateWorldMatrix(true, false);
            _qw.setFromRotationMatrix(_m.extractRotation(s.node.matrixWorld));
            const w = _qw.dot(_qs) < 0 ? -s.weight : s.weight;
            _q.set(_q.x + _qw.x * w, _q.y + _qw.y * w, _q.z + _qw.z * w, _q.w + _qw.w * w);
          }
          _q.normalize();
        }
        _qd.copy(_qp).multiply(_q.multiply(it.offset));
        if (type === "ParentConstraint") {
          it.node.parent!.worldToLocal(_p.copy(it.positionOffset).applyMatrix4(src.matrixWorld));
          it.node.position.lerpVectors(it.restPosition, _p, weight);
        }
      } else {
        // AimConstraint: the aim vector at the (weighted) sources, the up vector toward the world-up object's
        _mT.makeTranslation(it.node.position.x, it.node.position.y, it.node.position.z);
        _p.setFromMatrixPosition(_m.copy(it.node.parent!.matrixWorld).multiply(_mT));
        _a.setFromMatrixPosition(src.matrixWorld);
        if (multi) {
          let total = it.sources[0].weight;
          _a.multiplyScalar(total);
          for (let i = 1; i < it.sources.length; i++) {
            const s = it.sources[i];
            s.node.updateWorldMatrix(true, false);
            _a.addScaledVector(_t.setFromMatrixPosition(s.node.matrixWorld), s.weight);
            total += s.weight;
          }
          _a.divideScalar(total);
        }
        _a.sub(_p);
        if (_a.lengthSq() < 1e-10) continue;
        _a.normalize();
        _up.copy(it.worldUpVector);
        if (it.worldUpObject) {
          it.worldUpObject.updateWorldMatrix(true, false);
          _up.applyQuaternion(_qUp.setFromRotationMatrix(_m.extractRotation(it.worldUpObject.matrixWorld)));
        }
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
}): Promise<CastSwap | null> {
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

  // The Hasu scene can be shared by overlapping syncs of the same character (a superseded load can finish
  // after the newer one), so the hidden meshes are recorded on the scene and shown again only when the
  // last stand-in on it detaches.
  const state = opts.source.userData as { castSwapHidden?: THREE.Object3D[]; castSwapCount?: number };
  if (!state.castSwapHidden) {
    state.castSwapHidden = [];
    opts.source.traverse((n) => {
      if ((n as THREE.Mesh).isMesh && n.visible) {
        n.visible = false;
        state.castSwapHidden!.push(n);
      }
    });
  }
  state.castSwapCount = (state.castSwapCount ?? 0) + 1;
  opts.rootGroup.add(model);
  let detached = false;

  // the stand-in's own height (Project SEKAI's gameCharacters.height): at the replaced character's hip
  // height, its shorter torso put its head well below hers
  model.scale.setScalar(opts.entry.heightM / nativeTop);
  springs?.reset();
  if (import.meta.env.DEV) {
    const w = window as unknown as { __castSwaps?: Record<string, unknown> };
    (w.__castSwaps ??= {})[opts.entry.id] = { model, source: opts.source, retarget, springs, nativeTop, THREE };
  }

  return {
    modelId: opts.entry.id,
    model,
    update(dt) {
      retarget.update();
      sekaiRig();
      face?.();
      springs?.update(dt);
      if (head) updatePjskShaderState(shaderState, head, hairOffset);
      setPjskShaderTime(performance.now() / 1000);
    },
    detach() {
      if (detached) return;
      detached = true;
      opts.rootGroup.remove(model);
      state.castSwapCount = (state.castSwapCount ?? 1) - 1;
      if (state.castSwapCount > 0) return;
      for (const n of state.castSwapHidden ?? []) n.visible = true;
      state.castSwapHidden = undefined;
    },
  };
}
