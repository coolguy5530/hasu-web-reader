import * as THREE from "three";
import { setToonLighting } from "../../../engine/gameToonMaterial";
import { warmUp } from "../../../engine/gpuWarmup";
import type { Ground } from "../../ground";
import { ReferenceOutdoor } from "../../referenceOutdoor";
import { HORIZON, LAKE_SUN, inLake } from "./lakeParts.ts";

/**
 * 蓮ノ湖 for the fishing and the rafting (port plan item 32; the Unity walk's LakePlace): the reference's outdoor pieces
 * round the lake (its water, streams, the lakeside's pier, its shores and reed bank: lakeParts.ts inLake), loaded from
 * the campus-mirror files the walk already serves (D2; `live/campus-mirror/`, a beta-only folder, so the lake is on the
 * beta only: D5) and drawn with the reference's own programs in its day (referenceOutdoor.ts), where the Unity walk drew
 * the mirror's meshes by their vertex colours. Its trees aren't drawn: they're the reference viewer's instanced trees
 * (index.json `trees`), which the walk doesn't draw yet. In the walk's space, under a minigame's own scene.
 */
export class LakePlace {
  private constructor(
    readonly outdoor: ReferenceOutdoor,
    /** Its floor and walls (her feet on the pier). */
    readonly ground: Ground,
  ) {}

  /** The lake, loaded and in `scene` (its programs compiled: warmed with `renderer` and `camera`), or null. */
  static async load(scene: THREE.Scene, renderer: THREE.WebGLRenderer, camera: THREE.Camera, coarse: boolean, signal: AbortSignal): Promise<LakePlace | null> {
    let out: ReferenceOutdoor | null = null;
    try {
      out = await ReferenceOutdoor.load(coarse, signal, { name: "lake", meshes: inLake });
      out.setMood("Day");
      const ground = out.floor();
      scene.add(out.group);
      await warmUp(renderer, out.group, camera, scene, { stop: () => signal.aborted });
      const lake = new LakePlace(out, ground);
      out = null;
      return lake;
    } catch (e) {
      if (!signal.aborted) console.warn("[campus] the lake:", e);
      return null;
    } finally {
      out?.dispose();
    }
  }

  /** The lake's light on the members (the Unity walk's LakePlace.Light: the reference's day), and its horizon behind. */
  light(scene: THREE.Scene) {
    setToonLighting({ lightEulerUnity: LAKE_SUN.euler, color: LAKE_SUN.colour, ambientSH: LAKE_SUN.sky });
    scene.background = new THREE.Color().setRGB(...HORIZON, THREE.SRGBColorSpace);
  }

  /** Each frame: its details shown or hidden by how near and big they are (referenceOutdoor.ts update). */
  update(camera: THREE.PerspectiveCamera, viewHeight: number) {
    this.outdoor.update(camera, viewHeight);
  }

  dispose() {
    this.ground.dispose();
    this.outdoor.group.removeFromParent();
    this.outdoor.dispose();
  }
}
