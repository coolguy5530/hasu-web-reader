/**
 * The plain meshes the timeline prefabs carry under Root/UniqueRoot (neither screens nor effects): BGP's neon flowers
 * (Root/UniqueRoot/Densyoku_2603_merge, URP Unlit), which stand in for the venue's own while its three timelines
 * play (venueActivations.ts keeps those off). And the venue objects the scene stores inactive, so the venue export
 * leaves them out, that a timeline switches on: the hall's screen frame (Sc_bg026_Hall_2/monita), raised from under
 * the stage in BGP's Overture. Data: <live>/timeline-props.json + .glb (scripts/export_live_timeline_props.py), the
 * materials converted like the venue's (LiveStage.prepareVenue).
 *
 * A prefab object shows while its segment's timeline plays, inside its activation windows; a venue object while
 * renderers.json's activations have it on (venueActivations.ts, from its inactive scene state), so it carries across
 * segments as in the game. An AnimationTrack's localPosition curve (Timeline 1.7.7, held at its ends) moves it in
 * that track's segment (elsewhere a venue object rests at its scene place); the segment's renderer tracks colour it
 * through StageLighting, which finds its materials by scene path and timeline (materialsAt: "Wire_Densyoku (1)" sets
 * the flowers' _BaseColor, "Screen" the frame's).
 */
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

export interface TimelinePropsJson {
  format: string;
  timelines: Record<string, PropJson[]>;
}

interface PropJson {
  /** glTF node name in timeline-props.glb. */
  node: string;
  /** Scene path under the prefab (renderers.json targets). */
  path: string;
  /** Seconds from the segment start (null: to its end); prefab objects only. */
  windows?: [number, number | null][];
  /** World matrix of the parent and the object's own local matrix (glTF space, column-major). */
  parent: number[];
  rest: number[];
  /** localPosition (glTF space) at segment times. */
  curve?: { times: number[]; position: number[][] };
  /** A venue object: `path` is its scene path, its node a group of its renderers, named by their scene paths. */
  venue?: boolean;
}

interface Prop {
  json: PropJson;
  obj: THREE.Object3D;
  rest: THREE.Matrix4;
  parent: THREE.Matrix4;
}

const mat4 = (a: number[]) => new THREE.Matrix4().fromArray(a);
const pos = new THREE.Vector3();

export class TimelineProps {
  readonly group = new THREE.Group();
  /** timeline -> its objects */
  private props = new Map<string, Prop[]>();
  /** the venue objects (by scene path), each with its scene place */
  private venue = new Map<string, Prop>();
  private shown = new Set<THREE.Object3D>();
  /** "timeline|renderer scene path" -> its materials (StageLighting's renderer tracks) */
  private materials = new Map<string, THREE.Material[]>();

  /**
   * `active`: whether the venue object at a scene path is active at live time t, from its inactive scene state
   * (VenueActivations.stateAt); without it the venue objects stay hidden.
   */
  constructor(
    json: TimelinePropsJson, glb: GLTF, private segments: { start: number; timeline: string }[],
    private active: ((path: string, t: number) => boolean) | null,
  ) {
    this.group.name = "timelineProps";
    const objects = new Map<string, THREE.Object3D>();
    // the nodes' names as written (GLTFLoader sanitizes them: the "/" goes)
    const json0 = glb.parser.json as { nodes: { name?: string }[] };
    const glbNames = new Map<THREE.Object3D, string>();
    glb.scene.traverse((o) => {
      const i = (glb.parser.associations.get(o) as { nodes?: number } | undefined)?.nodes;
      if (i !== undefined && json0.nodes[i].name) glbNames.set(o, json0.nodes[i].name!);
    });
    /** a renderer node's materials, one per submesh (a multi-primitive mesh is a group of unnamed meshes) */
    const materialsOf = (o: THREE.Object3D): THREE.Material[] =>
      (o as THREE.Mesh).isMesh
        ? [(o as THREE.Mesh).material as THREE.Material]
        : o.children.filter((c) => (c as THREE.Mesh).isMesh && !glbNames.has(c)).map((c) => (c as THREE.Mesh).material as THREE.Material);
    for (const [tl, list] of Object.entries(json.timelines)) {
      const props: Prop[] = [];
      for (const p of list) {
        let obj = objects.get(p.node);
        if (!obj) {
          const src = glb.scene.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(p.node)); // GLTFLoader drops the "/"
          if (!src) continue;
          obj = src;
          obj.matrixAutoUpdate = false;
          obj.visible = false;
          this.group.add(obj);
          objects.set(p.node, obj);
        }
        if (!p.venue) this.materials.set(`${tl}|${p.path}`, materialsOf(obj));
        else for (const c of obj.children) this.materials.set(`${tl}|${glbNames.get(c) ?? c.name}`, materialsOf(c));
        const prop = { json: p, obj, rest: mat4(p.rest), parent: mat4(p.parent) };
        if (p.venue && !this.venue.has(p.path)) this.venue.set(p.path, prop);
        props.push(prop);
      }
      this.props.set(tl, props);
    }
  }

  /** The materials of the renderer at a scene path in a timeline's segment (one per submesh): for StageLighting. */
  materialsAt(path: string, timeline: string): THREE.Material[] | undefined {
    return this.materials.get(`${timeline}|${path}`);
  }

  /** Place the objects for live time t. */
  update(t: number) {
    const shown = new Set<THREE.Object3D>();
    let seg: { start: number; timeline: string } | null = null;
    for (const s of this.segments) if (s.start <= t) seg = s;
    const local = seg ? t - seg.start : 0;
    const entries = seg ? (this.props.get(seg.timeline) ?? []) : [];
    for (const p of entries) {
      if (p.json.venue || !p.json.windows?.some(([s, e]) => s <= local && local < (e ?? Infinity))) continue;
      this.place(p, local);
      shown.add(p.obj);
    }
    for (const [path, rest] of this.venue) {
      if (!this.active?.(path, t)) continue;
      // placed by this segment's AnimationTrack if it has one, else at its scene place
      this.place(entries.find((p) => p.json.venue && p.json.path === path) ?? { ...rest, json: { ...rest.json, curve: undefined } }, local);
      shown.add(rest.obj);
    }
    for (const o of this.shown) if (!shown.has(o)) o.visible = false;
    for (const o of shown) o.visible = true;
    this.shown = shown;
  }

  private place(p: Prop, local: number) {
    const c = p.json.curve;
    if (!c) p.obj.matrix.multiplyMatrices(p.parent, p.rest);
    else {
      const ts = c.times;
      let i = 0;
      while (i < ts.length - 2 && ts[i + 1] <= local) i++;
      const k = Math.min(1, Math.max(0, (local - ts[i]) / Math.max(1e-6, (ts[i + 1] ?? ts[i]) - ts[i])));
      const a = c.position[i], b = c.position[i + 1] ?? a;
      pos.set(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
      p.obj.matrix.copy(p.rest).setPosition(pos).premultiply(p.parent);
    }
    p.obj.matrixWorldNeedsUpdate = true;
  }

  dispose() {
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      for (const m of [mesh.material].flat()) {
        (m as THREE.MeshBasicMaterial).map?.dispose();
        m.dispose();
      }
    });
  }
}
