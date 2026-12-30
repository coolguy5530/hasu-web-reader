import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { loadSetGltf } from "../../characters/room";
import { prepareRawProp, releaseGlbBinary, findItemParent, setUnityLocalTransform } from "../../engine/storyItems";
import { loadStoryPropLighting } from "../../engine/storyPropLighting";
import { assetUrl } from "../../remoteAssets";
import type { CharacterItemState, PropState } from "../../types/scenario";
import type { CampusMember } from "../member";

/**
 * Story props for a minigame's place, as the story reader loads them (StageCanvas.loadPropModel's raw-data path): each
 * of its GLBs (ASTC where WebGL takes it: room.ts loadSetGltf), made ready as the game spawns it (prepareRawProp: its
 * root's own transform dropped, the sets' background shader, the venues' lightbake ones, else the prop shader). Loaded
 * once per model; each use is a clone (sharing its materials), so the prototypes are freed with `dispose`.
 */
export class StoryProps {
  private loads = new Map<string, Promise<THREE.Group | null>>();
  private loader: GLTFLoader;

  constructor(loader: GLTFLoader) {
    this.loader = loader;
  }

  /** A prop's model (its GLB and any extra ones), null where none loaded. */
  load(p: Pick<PropState, "id" | "glbUrl" | "extraGlbUrls">): Promise<THREE.Group | null> {
    let got = this.loads.get(p.id);
    if (!got) {
      got = this.build(p);
      this.loads.set(p.id, got);
    }
    return got;
  }

  private async build(p: Pick<PropState, "id" | "glbUrl" | "extraGlbUrls">): Promise<THREE.Group | null> {
    const group = new THREE.Group();
    group.name = p.id;
    for (const url of [p.glbUrl, ...(p.extraGlbUrls ?? [])]) {
      try {
        const { gltf } = await loadSetGltf(this.loader, assetUrl(url));
        const lightbake = (m: THREE.Material) => import("../../live/stageLighting")
          .then((l) => l.propLightbakeMaterial(m, gltf.parser, loadStoryPropLighting), () => null);
        // an ASTC version keeps Unity's bottom-up texture rows (export_astc.py)
        await prepareRawProp(gltf.scene, gltf.parser, lightbake, gltf.scene.userData.textureRows === "unity");
        releaseGlbBinary(gltf);
        group.add(gltf.scene);
      } catch (e) {
        console.warn(`[campus] story prop ${p.id} (${url}):`, e);
      }
    }
    return group.children.length ? group : null;
  }

  /** A copy of a loaded prop (null: it didn't load). */
  async copy(p: Pick<PropState, "id" | "glbUrl" | "extraGlbUrls">): Promise<THREE.Object3D | null> {
    const proto = await this.load(p);
    return proto ? proto.clone(true) : null;
  }

  /** Free every prototype (their copies share its materials and geometry). */
  async dispose() {
    const protos = await Promise.all(this.loads.values());
    this.loads.clear();
    for (const g of protos) {
      g?.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          for (const v of Object.values((m as THREE.ShaderMaterial).uniforms ?? {})) (v.value as THREE.Texture | null)?.isTexture && (v.value as THREE.Texture).dispose();
          (m as THREE.MeshBasicMaterial).map?.dispose();
          m.dispose();
        }
      });
    }
  }
}

/**
 * A hand prop on a member (CharaItemBoneShowCommand → ModelAttachItemHandler.Attach: SetParent(bone, false), then the
 * local position, euler angles and scale), as the reader hangs one (storyItems.ts). Null if she has no such bone.
 */
export function attachItem(m: CampusMember, model: THREE.Object3D, item: CharacterItemState): THREE.Object3D | null {
  const parent = findItemParent(m.model, item);
  if (!parent) return null;
  model.name = item.id;
  setUnityLocalTransform(model, item.position, item.rotation, item.scale);
  parent.add(model);
  return model;
}
