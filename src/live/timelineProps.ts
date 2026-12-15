/**
 * The meshes the timeline prefabs carry under Root/UniqueRoot (neither screens nor effects): BGP's neon flowers
 * (Root/UniqueRoot/Densyoku_2603_merge, URP Unlit), which stand in for the venue's own while its three timelines
 * play (venueActivations.ts keeps those off), and 竜胆祭's mirror ball (MirrorBall_anm: the ball, RS_LightBake_Ref
 * with its own reflection probe, and the wire it hangs from; GameObject_Wall_A: five MirrorBallDecal boxes that throw
 * its dots on the hall). And the venue objects the scene stores inactive, so the venue export leaves them out, that a
 * timeline switches on: the hall's screen frame (Sc_bg026_Hall_2/monita), raised from under the stage in BGP's
 * Overture. Data: <live>/timeline-props.json + .glb (scripts/export_live_timeline_props.py), the materials converted
 * like the venue's (LiveStage.prepareVenue; the dots' by createMirrorBallDecalMaterial, drawn with the DmxRenderer's
 * depth).
 *
 * A prefab object shows while its segment's timeline plays, inside its activation windows (a renderer with its own
 * windows, inside those); a venue object while renderers.json's activations have it on (venueActivations.ts, from
 * its inactive scene state), so it carries across segments as in the game. Its AnimationTracks (Timeline 1.7.7, held
 * at their ends) move it and the objects under it (position, rotation, scale), set its materials' colours (the dots'
 * _Color) and its probe's intensity; elsewhere a venue object rests at its scene place. The segment's renderer
 * tracks colour it through StageLighting, which finds its materials by scene path and timeline (materialsAt:
 * "Wire_Densyoku (1)" sets the flowers' _BaseColor, "Screen" the frame's, "MirrorBall" the ball's).
 */
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

export interface TimelinePropsJson {
  format: string;
  timelines: Record<string, PropJson[]>;
}

/** An object's local transform at segment times (glTF space); what it doesn't animate keeps its own value. */
interface TransformCurve {
  times: number[];
  position?: number[][];
  rotation?: number[][];
  scale?: number[][];
}

interface PropJson {
  /** glTF node name in timeline-props.glb. */
  node: string;
  /** Scene path under the prefab (renderers.json targets). */
  path: string;
  /** Seconds from the segment start (null: to its end); prefab objects only. */
  windows?: [number, number | null][];
  /** Renderers under it with windows of their own, by path. */
  nodeWindows?: Record<string, [number, number | null][]>;
  /** World matrix of the parent and the object's own local matrix (glTF space, column-major). */
  parent: number[];
  rest: number[];
  /** The object's and the objects under it's transform curves, by path. */
  curves?: Record<string, TransformCurve>;
  /** Material colours by renderer path, then property: [r, g, b, a] at segment times. */
  materialCurves?: Record<string, Record<string, { times: number[]; values: number[][] }>>;
  /** Reflection probes' intensity under it, by path. */
  probeCurves?: Record<string, { times: number[]; intensity: number[] }>;
  /** A venue object: `path` is its scene path, its node a group of its renderers, named by their scene paths. */
  venue?: boolean;
}

interface Prop {
  json: PropJson;
  obj: THREE.Object3D;
  rest: THREE.Matrix4;
  parent: THREE.Matrix4;
  /** the nodes under it by path (itself included), with their own local transform and materials */
  nodes: Map<string, { o: THREE.Object3D; rest: { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }; mats: THREE.Material[] }>;
  /** the materials under it that reflect a probe (its probe curves set their intensity) */
  reflecting: THREE.ShaderMaterial[];
}

const mat4 = (a: number[]) => new THREE.Matrix4().fromArray(a);
const TMP = { p: new THREE.Vector3(), q: new THREE.Quaternion(), q2: new THREE.Quaternion(), s: new THREE.Vector3() };

/** The segment of a curve at `t` and how far into it: [i, k] with k in [0, 1] (held at the ends). */
function at(times: number[], t: number): [number, number] {
  let i = 0;
  while (i < times.length - 2 && times[i + 1] <= t) i++;
  const k = Math.min(1, Math.max(0, (t - times[i]) / Math.max(1e-6, (times[i + 1] ?? times[i]) - times[i])));
  return [i, k];
}

const lerp = (a: number[], b: number[] | undefined, k: number, j: number) => a[j] + ((b ?? a)[j] - a[j]) * k;

export class TimelineProps {
  readonly group = new THREE.Group();
  /** The MirrorBallDecal meshes (the DmxRenderer draws them with its depth: adoptDecals). */
  readonly decals: THREE.Mesh[] = [];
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
          const src = glb.scene.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(p.node));
          if (!src) continue;
          obj = src;
          obj.matrixAutoUpdate = false;
          obj.visible = false;
          this.group.add(obj);
          objects.set(p.node, obj);
          obj.traverse((o) => {
            const m = (o as THREE.Mesh).material as THREE.Material | undefined;
            if (m?.userData?.mirrorBallDecal) this.decals.push(o as THREE.Mesh);
          });
        }
        // the nodes by path: "<node>|<path>" under a prefab object, the scene path under a venue one
        const nodes: Prop["nodes"] = new Map();
        obj.traverse((o) => {
          const name = glbNames.get(o);
          if (name === undefined) return;
          const path = o === obj ? p.path : name.includes("|") ? name.slice(name.indexOf("|") + 1) : name;
          const mats = materialsOf(o);
          // the nodes under the object are posed by place() (they're shared between timelines: each poses them)
          if (o !== obj) o.matrixAutoUpdate = false;
          nodes.set(path, { o, rest: { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }, mats });
          if (mats.length) this.materials.set(`${tl}|${path}`, mats);
        });
        const reflecting: THREE.ShaderMaterial[] = [];
        obj.traverse((o) => {
          for (const m of [(o as THREE.Mesh).material ?? []].flat() as THREE.Material[]) {
            if ((m as THREE.ShaderMaterial).uniforms?.uEnvIntensity) reflecting.push(m as THREE.ShaderMaterial);
          }
        });
        const prop = { json: p, obj, rest: mat4(p.rest), parent: mat4(p.parent), nodes, reflecting };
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
      if (p.json.venue || !inside(p.json.windows ?? [], local)) continue;
      this.place(p, local, true);
      shown.add(p.obj);
    }
    for (const [path, rest] of this.venue) {
      if (!this.active?.(path, t)) continue;
      // placed by this segment's AnimationTrack if it has one, else at its scene place
      const own = entries.find((p) => p.json.venue && p.json.path === path);
      this.place(own ?? rest, local, !!own);
      shown.add(rest.obj);
    }
    for (const o of this.shown) if (!shown.has(o)) o.visible = false;
    for (const o of shown) o.visible = true;
    this.shown = shown;
  }

  /** Put an object, the objects under it and their materials where its curves have them at segment time `local`. */
  private place(p: Prop, local: number, animate: boolean) {
    const curves = animate ? p.json.curves : undefined;
    for (const [path, n] of p.nodes) {
      const c = curves?.[path];
      if (n.o === p.obj) {
        if (!c) p.obj.matrix.multiplyMatrices(p.parent, p.rest);
        else {
          p.rest.decompose(TMP.p, TMP.q, TMP.s);
          this.sample(c, local, TMP.p, TMP.q, TMP.s);
          p.obj.matrix.compose(TMP.p, TMP.q, TMP.s).premultiply(p.parent);
        }
        p.obj.matrixWorldNeedsUpdate = true;
      } else {
        TMP.p.copy(n.rest.p);
        TMP.q.copy(n.rest.q);
        TMP.s.copy(n.rest.s);
        if (c) this.sample(c, local, TMP.p, TMP.q, TMP.s);
        n.o.matrix.compose(TMP.p, TMP.q, TMP.s);
        n.o.matrixWorldNeedsUpdate = true;
      }
      const w = p.json.nodeWindows?.[path];
      n.o.visible = n.o === p.obj || !w || inside(w, local);
    }
    if (!animate) return;
    for (const [path, props] of Object.entries(p.json.materialCurves ?? {})) {
      const mats = p.nodes.get(path)?.mats ?? [];
      for (const [name, mc] of Object.entries(props)) {
        const [i, k] = at(mc.times, local);
        const a = mc.values[i], b = mc.values[i + 1];
        for (const m of mats) {
          const u = (m as THREE.ShaderMaterial).uniforms?.[name];
          if (u?.value?.isVector4) (u.value as THREE.Vector4).set(lerp(a, b, k, 0), lerp(a, b, k, 1), lerp(a, b, k, 2), lerp(a, b, k, 3));
        }
      }
    }
    // a probe's intensity reaches what reflects it: the ball's RS_LightBake_Ref (the only reflecting materials here)
    for (const pc of Object.values(p.json.probeCurves ?? {})) {
      const [i, k] = at(pc.times, local);
      const v = pc.intensity[i] + ((pc.intensity[i + 1] ?? pc.intensity[i]) - pc.intensity[i]) * k;
      for (const m of p.reflecting) m.uniforms.uEnvIntensity.value = v;
    }
  }

  /** Overwrite what the curve animates at `local` (position lerped, rotation slerped, scale lerped). */
  private sample(c: TransformCurve, local: number, p: THREE.Vector3, q: THREE.Quaternion, s: THREE.Vector3) {
    const [i, k] = at(c.times, local);
    if (c.position) p.set(lerp(c.position[i], c.position[i + 1], k, 0), lerp(c.position[i], c.position[i + 1], k, 1), lerp(c.position[i], c.position[i + 1], k, 2));
    if (c.rotation) {
      const a = c.rotation[i], b = c.rotation[i + 1] ?? a;
      q.set(a[0], a[1], a[2], a[3]).slerp(TMP.q2.set(b[0], b[1], b[2], b[3]), k);
    }
    if (c.scale) s.set(lerp(c.scale[i], c.scale[i + 1], k, 0), lerp(c.scale[i], c.scale[i + 1], k, 1), lerp(c.scale[i], c.scale[i + 1], k, 2));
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

function inside(w: [number, number | null][], local: number): boolean {
  return w.some(([s, e]) => s <= local && local < (e ?? Infinity));
}
