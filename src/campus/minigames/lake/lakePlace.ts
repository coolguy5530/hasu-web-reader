import * as THREE from "three";
import { setToonLighting } from "../../../engine/gameToonMaterial";
import { warmUp } from "../../../engine/gpuWarmup";
import { Occluders, seeThrough } from "../../occluders";
import { ReferenceOutdoor } from "../../referenceOutdoor";
import { HORIZON, LAKE_SUN, inLake } from "./lakeParts.ts";

/**
 * 蓮ノ湖 for the fishing and the rafting (port plan item 32; the Unity walk's LakePlace): the reference's outdoor pieces
 * round the lake (its water, streams, the lakeside's pier, its shores and reed bank, and its copies of stage 38's ground
 * there: lakeParts.ts inLake), loaded from the campus-mirror files the walk already serves (D2; `live/campus-mirror/`, a
 * beta-only folder, so the lake is on the beta only: D5) and drawn with the reference's own programs in its day
 * (referenceOutdoor.ts), where the Unity walk drew the mirror's meshes by their vertex colours. Its trees aren't drawn:
 * they're the reference viewer's instanced trees (index.json `trees`), which the walk doesn't draw yet. In the walk's
 * space, under a minigame's own scene.
 */
export class LakePlace {
  private ray = new THREE.Raycaster();

  private constructor(
    readonly outdoor: ReferenceOutdoor,
    /** Its solid pieces in one tree (not see-through or blended), for the camera's pull-in. */
    private solid: Occluders | null,
  ) {}

  /** The lake, loaded and in `scene` (its programs compiled: warmed with `renderer` and `camera`), or null. */
  static async load(scene: THREE.Scene, renderer: THREE.WebGLRenderer, camera: THREE.Camera, coarse: boolean, signal: AbortSignal): Promise<LakePlace | null> {
    let out: ReferenceOutdoor | null = null;
    try {
      out = await ReferenceOutdoor.load(coarse, signal, { name: "lake", meshes: inLake });
      out.setMood("Day");
      scene.add(out.group);
      // (no shadow maps, unlike the walk's reference buildings: referenceShadows.ts's depth programs don't build for one of
      // the lake's, which defines HAS_NORMAL itself: #900)
      await warmUp(renderer, out.group, camera, scene, { stop: () => signal.aborted });
      if (signal.aborted) return null;
      const solid = Occluders.fromMeshes([out.group], (m) => !seeThrough(m) && !(Array.isArray(m.material) ? m.material : [m.material]).some((x) => x.transparent));
      const lake = new LakePlace(out, solid);
      out = null;
      return lake;
    } catch (e) {
      if (!signal.aborted) console.warn("[campus] the lake:", e);
      return null;
    } finally {
      out?.dispose(); // (out of the scene too)
    }
  }

  /**
   * The surface under (x, z) from `y` (the walk's space): the first piece a ray down from 1.5 m over `y` meets within
   * 3 m (the Unity walk's Physics.Raycast at the pier's end), or null.
   */
  floorAt(x: number, z: number, y: number): number | null {
    this.ray.set(new THREE.Vector3(x, y + 1.5, z), new THREE.Vector3(0, -1, 0));
    this.ray.far = 3;
    return this.ray.intersectObject(this.outdoor.group, true)[0]?.point.y ?? null;
  }

  /**
   * The camera pulled in where a solid piece of the lake stands between it and her head (the walk's FollowCamera: its
   * sphere cast from her head, here a ray through one tree, and the camera 0.1 m short of what it meets, at least 0.4 m
   * out): `eye` moved.
   */
  pullIn(head: THREE.Vector3, eye: THREE.Vector3) {
    const hit = this.solid?.hit(head, eye) ?? null;
    if (hit === null) return;
    const to = eye.clone().sub(head).normalize();
    eye.copy(head).addScaledVector(to, Math.max(0.4, hit - 0.1));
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
    this.solid?.dispose();
    this.outdoor.dispose();
  }
}
