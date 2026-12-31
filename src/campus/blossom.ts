import * as THREE from "three";
import { Occluders } from "./occluders";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createLightbakeMaterial } from "../live/stageLighting";
import { VenueEffects, type EffectsTimelineJson } from "../live/timelineEffects";
import type { Ground } from "./ground";
import { CHERRY_TREES, CROWN, crown, petalSystem, seeded } from "./blossomLook";
import { toWalk } from "./referenceSpace";

/**
 * Spring's blossom on the campus (the Unity walk's `CampusDaylight.Plant` and `Petal`; docs/data-not-from-the-dump.md,
 * "Spring's blossom and petals on the campus"): in March and April a cherry tree at each of 蓮を散歩's 29, each a crown
 * of seven of stage 33's dense sprays (its amphitheater's, with their blossom material, copied out of our export:
 * live/campus-day/sakura.glb, scripts/make_campus_day.py), and stage 04's own falling petals drifting down from each
 * crown, from emitters of ours.
 */

export class CampusBlossom {
  /** The trees (one batch of every crown's sprays) and their petals, under the venue (freed with it). */
  readonly group = new THREE.Group();
  private petals: VenueEffects | null = null;
  private trees: THREE.BatchedMesh | null = null;
  /** How many of 蓮を散歩's trees were planted (none where there's no ground under them). */
  planted = 0;
  /** Each planted tree: where it stands (the page's x, z) and its sprays' instances in the batch. */
  private planting: { x: number; z: number; ids: number[] }[] = [];
  /** The trees for the story's cameras, made when first asked for (again after `take`). */
  private occluding: Occluders | null | undefined = undefined;

  constructor() {
    this.group.name = "Cherry trees (stage 33's blossom)";
    this.group.visible = false;
  }

  /** Plant the trees on the ground (`Ground.groundUnder`: the lowest upward-facing surface under each), and their petals. */
  async load(loader: GLTFLoader, ground: Ground, assetBase: string, invalidate: () => void) {
    const [gltf, fx] = await Promise.all([
      loader.loadAsync(`${assetBase}/campus-day/sakura.glb`),
      fetch(`${assetBase}/stage-fx/3d_stage_04.json`).then((r) => (r.ok ? (r.json() as Promise<EffectsTimelineJson>) : null)),
    ]);
    const sprays = ["Sakura_L1", "Sakura_R1"].map((n) => gltf.scene.getObjectByName(n) as THREE.Mesh | undefined);
    if (!sprays[0] || !sprays[1]) throw new Error("sakura.glb: no Sakura_L1 / Sakura_R1");
    const src = sprays[0].material as THREE.MeshStandardMaterial;
    const material = await createLightbakeMaterial(src, (i) => gltf.parser.getDependency("texture", i) as Promise<THREE.Texture>, undefined);
    const geometries = sprays.map((m) => m!.geometry);
    const vertices = geometries.reduce((n, g) => n + g.attributes.position.count, 0);
    const indices = geometries.reduce((n, g) => n + (g.index?.count ?? 0), 0);
    const trees = new THREE.BatchedMesh(CHERRY_TREES.length * 7, vertices, indices, material);
    trees.name = "cherry sprays";
    const geometryIds = geometries.map((g) => trees.addGeometry(g));
    const random = seeded(38);
    const roots: [number, number, number][] = [];
    const m = new THREE.Matrix4(), place = new THREE.Matrix4(), q = new THREE.Quaternion();
    for (const [unityX, refZ] of CHERRY_TREES) {
      // (stage 38's Unity x is the page's -x; the reference's space is the walk's 6.3 m further -z, referenceSpace.ts)
      const { x, z } = toWalk(-unityX, 0, refZ);
      // (each tree's turns drawn whether it's planted or not, so a tree left out doesn't turn the rest)
      const sprays = crown(random);
      const y = ground.groundUnder(x, z, 30, 60);
      if (y === null) continue;
      roots.push([-x, y + CROWN.up, z]);
      const ids: number[] = [];
      this.planting.push({ x, z, ids });
      for (const s of sprays) {
        // glTF's mirrored frame (setUnityLocalTransform): the rotation (x, -y, -z, w)
        q.set(s.rotation.x, -s.rotation.y, -s.rotation.z, s.rotation.w);
        place.compose(new THREE.Vector3(x, y + CROWN.up, z), q, new THREE.Vector3(s.scale, s.scale, s.scale));
        const id = trees.addInstance(geometryIds[s.spray]);
        trees.setMatrixAt(id, m.copy(place));
        ids.push(id);
      }
      this.planted++;
    }
    this.group.add(trees);
    this.trees = trees;
    if (!fx) throw new Error("stage-fx/3d_stage_04.json didn't load");
    const stage04 = fx.systems.find((s) => s.path === "pt_sakura_hanabira/Particle hanabira");
    if (!stage04) throw new Error("stage 04 has no pt_sakura_hanabira");
    this.petals = new VenueEffects({ systems: roots.map((at, i) => petalSystem(stage04, at, i)), meshes: {} }, `${assetBase}/stage-fx/3d_stage_04`, invalidate);
    this.group.add(this.petals.group);
    for (const g of geometries) g.dispose(); // (the batch has its own copy)
    console.info(`[campus] blossom: ${this.planted} cherry trees of ${CHERRY_TREES.length}`);
  }

  /**
   * None where a story set laid on the campus has cherries of its own (`CampusDaylight.Plant`'s `theirs`: the spring gate's
   * along the gate road, the user, 2026-12-29): the trees within these areas (x and z) and their petals left out; none
   * given, every tree.
   */
  take(areas: readonly THREE.Box3[]) {
    const taken = new Set<number>();
    this.planting.forEach((t, i) => {
      const inside = areas.some((b) => t.x >= b.min.x && t.x <= b.max.x && t.z >= b.min.z && t.z <= b.max.z);
      if (inside) taken.add(i);
      for (const id of t.ids) this.trees?.setVisibleAt(id, !inside);
    });
    this.occluding?.dispose();
    this.occluding = undefined;
    if (this.petals) this.petals.hidden = taken.size ? (path) => taken.has(Number(path.split("/")[1])) : null;
  }

  get shown(): boolean {
    return this.group.visible;
  }

  set shown(on: boolean) {
    this.group.visible = on;
  }

  /** The trees as they stand (not those taken), for the story's cameras (occluders.ts); null while they're down. */
  get occluders(): Occluders | null {
    if (!this.group.visible || !this.trees) return null;
    if (this.occluding === undefined) this.occluding = Occluders.fromMeshes([this.trees], () => true);
    return this.occluding;
  }

  /** The petals at the walk's time `t` (s), facing this frame's camera. */
  frame(t: number, camera: THREE.Camera) {
    if (!this.group.visible || !this.petals) return;
    this.petals.update(t);
    this.petals.draw(camera);
  }

  dispose() {
    this.occluding?.dispose();
    this.petals?.dispose();
    this.trees?.dispose();
    (this.trees?.material as THREE.Material | undefined)?.dispose();
    this.group.removeFromParent();
  }
}
