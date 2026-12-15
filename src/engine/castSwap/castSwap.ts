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
  /** Copy pose and face from the hidden Hasu character (after its motion, look-at and emotion),
   * then step the spring bones by `dt` seconds. */
  update(dt: number): void;
  detach(): void;
}

function restTop(model: THREE.Object3D): number {
  model.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(model, true).max.y;
}

export async function attachCastSwap(opts: {
  rootGroup: THREE.Group;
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
    update(dt) {
      retarget.update();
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
