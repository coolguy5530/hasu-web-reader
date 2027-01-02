import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { disposeRoom, loadSetGltf } from "../characters/room";
import { hasDeferredMip0, upgradeDeferredMip0, catchUpDeferredMip0 } from "../engine/deferredMip0";
import { prepareRawProp, releaseGlbBinary } from "../engine/storyItems";
import { loadStoryPropLighting } from "../engine/storyPropLighting";
import type { LiveVenue } from "../live/liveVenue";
import { assetUrl } from "../remoteAssets";
import { scenePath } from "./daylight";
import { Ground } from "./ground";
import { Occluders } from "./occluders";
import { Hides, hiddenOnlyByStory, hidesChanged } from "./hides";
import type { DaySlot } from "./schedule";
import type { Season } from "./season";
import {
  BOLLARDS, COURTYARD_FAR_TREES, COURTYARD_GRASS, COURTYARD_GROUND, COURTYARD_STEPS, FAR_SCENERY, FRAMES, GATE_DRESSING, GATE_GROUND, GRASS_OFFSET, NIGHT_SKY,
  SET_GROUND, SKY_SCALE, UNDER_COURTYARD, UNDER_GATE,
  daySkyAt, keyOf, listed, pieceOf, schoolShadow, trunkOf, unwalked, versionsOf,
} from "./storyGroundLook";
import { storyCuts } from "./referenceJobs";
import type { TypedPiece } from "./referenceUnpack";
import { slices } from "./referenceTasks";

/**
 * The story's courtyard and gate laid on stage 38 (the port's item 27; the Unity walk's `CampusStoryGround`;
 * docs/data-not-from-the-dump.md, "The story's courtyard and gate laid on the campus walk"): one campus, no separate story
 * areas. The courtyard's version follows the clock's hour and the gate's the month and the hour (storyGroundLook.ts
 * versionsOf; at Halloween and in December by day, and at night but in February, the gate is stage 38's own). Each set
 * stands at its fitted frame and stands in for stage 38's pieces under it (hidden by name: whole pieces, as the game's
 * meshes can't be cut); a gate set's ground, which lies over the courtyard's, is drawn from copies cut at run time (as
 * the Unity walk's make_collision.py cuts them ahead). A day or evening courtyard brings its own sky (3× round the walk)
 * and puts away stage 38's night sky, snow and far scenery. The walk's ground (ground.ts) is built again from what shows.
 * Shows on the campus play on stage 38 as it was: `shown` false steps the sets aside.
 */

/** A set's piece by its path under the scene root (names as GLTFLoader keeps them), or null. */
function pieceAt(top: THREE.Object3D, path: string): THREE.Object3D | null {
  let o: THREE.Object3D | undefined = top;
  for (const part of path.split("/")) {
    const want = THREE.PropertyBinding.sanitizeNodeName(part);
    o = o.children.find((c) => c.name === want);
    if (!o) return null;
  }
  return o;
}

/** The meshes under an object (it too), each primitive of a multi-primitive node. */
function meshesOf(o: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  o.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) out.push(c as THREE.Mesh);
  });
  return out;
}

/**
 * A mesh's vertices in world space and its triangles (storyGroundLook.ts's Piece, as typed arrays to move to a worker; its
 * positions and normals in doubles, as the page's sums were).
 */
function pieceOfMesh(mesh: THREE.Mesh): TypedPiece {
  mesh.updateWorldMatrix(true, false);
  const g = mesh.geometry;
  const p = g.getAttribute("position"), n = g.getAttribute("normal"), u0 = g.getAttribute("uv"), u1 = g.getAttribute("uv1") ?? u0;
  const c = g.getAttribute("color");
  const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const v = new THREE.Vector3();
  const k = p.count;
  const pos = new Float64Array(k * 3), nrm = new Float64Array(k * 3), uv0 = new Float32Array(k * 2), uv1 = new Float32Array(k * 2);
  const col = c ? new Float32Array(k * 4) : undefined;
  for (let i = 0; i < k; i++) {
    if (col) {
      col[i * 4] = c.getX(i); col[i * 4 + 1] = c.getY(i); col[i * 4 + 2] = c.getZ(i); col[i * 4 + 3] = c.itemSize > 3 ? c.getW(i) : 1;
    }
    v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
    pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
    if (n) v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
    else v.set(0, 1, 0);
    nrm[i * 3] = v.x; nrm[i * 3 + 1] = v.y; nrm[i * 3 + 2] = v.z;
    uv0[i * 2] = u0 ? u0.getX(i) : 0; uv0[i * 2 + 1] = u0 ? u0.getY(i) : 0;
    uv1[i * 2] = u1 ? u1.getX(i) : 0; uv1[i * 2 + 1] = u1 ? u1.getY(i) : 0;
  }
  const index = g.getIndex();
  const ind = new Uint32Array(index ? index.count : k);
  for (let i = 0; i < ind.length; i++) ind[i] = index ? index.getX(i) : i;
  return { pos, nrm, uv0, uv1, ...(col ? { col } : {}), ind };
}

/** A piece's triangles as their corners' positions (9 numbers each). */
function trianglesOf(p: TypedPiece): Float64Array {
  const out = new Float64Array(p.ind.length * 3);
  for (let j = 0; j < p.ind.length; j++) {
    const i = p.ind[j];
    out[j * 3] = p.pos[i * 3]; out[j * 3 + 1] = p.pos[i * 3 + 1]; out[j * 3 + 2] = p.pos[i * 3 + 2];
  }
  return out;
}

/**
 * A story set as the story reader loads one (its materials, ASTC on phones, its top mip levels after), without placing it:
 * the campus walk's copy, without the pieces it never draws (`3d/ppadv-campus/`, scripts/make_campus_story_sets.py).
 */
async function loadSet(loader: GLTFLoader, id: string): Promise<THREE.Group> {
  const { gltf, loUrl } = await loadSetGltf(loader, assetUrl(`/assets/3d/ppadv-campus/${id}/${id}.glb`));
  const lightbake = (m: THREE.Material) => import("../live/stageLighting")
    .then((l) => l.propLightbakeMaterial(m, gltf.parser, loadStoryPropLighting), () => null);
  await prepareRawProp(gltf.scene, gltf.parser, lightbake, gltf.scene.userData.textureRows === "unity");
  releaseGlbBinary(gltf);
  if (loUrl && hasDeferredMip0(gltf)) {
    const abort = new AbortController();
    const alive = () => !abort.signal.aborted;
    gltf.scene.userData.__abortMip0 = abort;
    gltf.scene.userData.__upgradeMip0 = () =>
      upgradeDeferredMip0(gltf, loUrl, { alive, signal: abort.signal }).then(() => catchUpDeferredMip0(gltf, gltf.scene, alive));
  }
  gltf.scene.name = id;
  return gltf.scene;
}

/**
 * A story set's top mip levels that didn't come, logged unless aborted: `disposeRoom` aborts them when the set goes first
 * (the month or the hour laid other versions, or the walk left the place).
 */
export const notAborted = (e: unknown) => {
  if ((e as Error | null)?.name !== "AbortError") console.warn("[campus] a story set's top mip levels didn't load", e);
};

/** Each laid story ground's own key for the venue's particle filter (an old one and its successor overlap while one lays). */
let laid = 0;

export class CampusStoryGround {
  /** The sets (and the gate's cut ground), under the campus's ground. */
  readonly group = new THREE.Group();
  readonly key: string;
  readonly daySky: boolean;
  /**
   * The walk's ground with the sets laid (stage 38's pieces under them left out): its two parts, prepared off the page as
   * it's laid (prepareGround), asked as one when it first shows; stage 38's part built again on the page when another
   * part's hides changed (buildGround, forgetGround).
   */
  private ground: Ground | null = null;
  private stageGround: Ground | null = null;
  private setsGround: Ground | null = null;
  /** The sets' leaves for the story's cameras, made when first asked for. */
  private leaves: Occluders | null | undefined = undefined;
  /** Their trunks for the walk, made when first asked for. */
  private wood: Occluders | null | undefined = undefined;
  private sets: THREE.Group[] = [];
  /** The courtyard's far trees (COURTYARD_FAR_TREES), or null. */
  private farTrees: THREE.Object3D | null = null;
  private cut: THREE.Mesh[] = [];
  /** The courtyard's grass's materials without the offset, for its triangles across the gate's paving's edges (cutUnderPaving). */
  private plain: THREE.Material[] = [];
  /** Each laid mesh's path under its set's scene root (what's walked into goes by it). */
  private paths = new WeakMap<THREE.Object3D, string>();
  private stage38: THREE.Object3D[] = [];
  private hides = new Hides(true);
  private fxRoots: string[] = [];
  private on = false;
  private disposed = false;
  /** Whether the walk no longer wants it (the campus left, another lay asked): checked through its lay. */
  private gone: () => boolean = () => this.disposed;
  /** hides.ts hidesChanged when stage 38's part of its floor was prepared (another part's hides since: built again). */
  private stageAt = -1;
  private fxKey = `story ground ${++laid}`;
  /** Where the sets' own cherries stand (the spring gate's), grown 4 m round, for the day's trees to step aside. */
  cherries: THREE.Box3[] = [];

  private constructor(readonly courtyardId: string, readonly gateId: string | null, slot: DaySlot, private venue: LiveVenue) {
    this.key = keyOf({ courtyard: courtyardId, gate: gateId });
    this.daySky = daySkyAt(slot);
    this.group.name = `Story ground (${this.key})`;
  }

  /** The versions a month lays at an hour, as `key` has them. */
  static keyAt(season: Season, slot: DaySlot): string {
    return keyOf(versionsOf(season, slot));
  }

  /**
   * Lay the month's and hour's sets on the campus (`CampusStoryGround.Lay`), hidden until `shown`; null and logged if a set
   * didn't load (the campus stays stage 38 alone). The venue's model is in.
   */
  static async lay(loader: GLTFLoader, venue: LiveVenue, season: Season, slot: DaySlot, parent: THREE.Object3D, gone: () => boolean = () => false): Promise<CampusStoryGround | null> {
    const v = versionsOf(season, slot);
    const ground = new CampusStoryGround(v.courtyard, v.gate, slot, venue);
    ground.gone = () => ground.disposed || gone();
    try {
      // (both at once; one that loads when the other doesn't is freed with the ground)
      const loads = await Promise.allSettled([loadSet(loader, v.courtyard), v.gate ? loadSet(loader, v.gate) : Promise.resolve(null)]);
      for (const l of loads) if (l.status === "fulfilled" && l.value) ground.sets.push(l.value);
      const failed = loads.find((l) => l.status === "rejected");
      if (failed) throw (failed as PromiseRejectedResult).reason;
      const courtyard = ground.sets[0], gate = v.gate ? ground.sets[1] : null;
      parent.add(ground.group);
      ground.group.visible = false;
      const top = (set: THREE.Group, frame: (typeof FRAMES)[keyof typeof FRAMES]) => {
        // (the prefab's root at its frame; the pieces' paths start under its scene root)
        const root = set.children[0];
        root.position.set(frame.at[0], frame.at[1], frame.at[2]);
        root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(frame.yaw));
        ground.group.add(set);
        const scene = root.children[0] ?? root;
        // (none in the campus copies, which leave them out: make_campus_story_sets.py)
        for (const path of frame.hide) {
          const piece = pieceAt(scene, path);
          if (piece) piece.visible = false;
        }
        scene.traverse((o) => {
          const names: string[] = [];
          for (let p: THREE.Object3D | null = o; p && p !== scene; p = p.parent) names.unshift(p.name);
          ground.paths.set(o, names.join("/"));
        });
        return scene;
      };
      const courtyardTop = top(courtyard, FRAMES.courtyard);
      ground.farTrees = pieceAt(courtyardTop, COURTYARD_FAR_TREES);
      // (its grass over its road where the two lie level: COURTYARD_GRASS; the grass's material is its own)
      const grass = pieceAt(courtyardTop, COURTYARD_GRASS);
      if (grass) {
        for (const mesh of meshesOf(grass)) {
          for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
            m.polygonOffset = true;
            m.polygonOffsetFactor = GRASS_OFFSET.factor;
            m.polygonOffsetUnits = GRASS_OFFSET.units;
          }
        }
      } else console.warn(`[campus] story ground: ${courtyard.name} has no ${COURTYARD_GRASS}`);
      const gateTop = gate ? top(gate, FRAMES.gate) : null;
      ground.group.updateMatrixWorld(true);
      if (gateTop) await ground.cutGround(courtyardTop, gateTop);
      if (ground.gone()) throw new DOMException("the story ground's lay was given up", "AbortError");
      // the sky: the courtyard's by day or evening (scaled round the walk), never the gate's
      const courtyardSky = pieceAt(courtyardTop, "sky");
      if (courtyardSky) {
        courtyardSky.visible = ground.daySky;
        if (ground.daySky) courtyardSky.scale.multiplyScalar(SKY_SCALE);
      }
      const gateSky = gateTop ? pieceAt(gateTop, "sky") : null;
      if (gateSky) gateSky.visible = false;
      // stage 38's pieces under the sets, and the roots they put away
      const under = [...UNDER_COURTYARD, ...(gate ? UNDER_GATE : []), ...(ground.daySky ? [[FAR_SCENERY, null] as [string, null]] : [])];
      const roots = [...(gate ? GATE_DRESSING.roots : []), ...(ground.daySky ? NIGHT_SKY.roots : [])];
      ground.fxRoots = [...(gate ? GATE_DRESSING.fx : []), ...(ground.daySky ? NIGHT_SKY.fx : [])];
      const stageRoot = venue.object;
      if (!stageRoot) throw new Error("the campus went while its story ground loaded");
      for (const mesh of venue.meshes) {
        const path = scenePath(mesh, stageRoot);
        if (listed(pieceOf(path), under) || roots.includes(path[0]) || schoolShadow(path)) ground.stage38.push(mesh);
      }
      // the sets' own cherries (their sakura materials)
      const shows = (o: THREE.Object3D | null): boolean => !o || o === ground.group || (o.visible && shows(o.parent));
      ground.group.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!(o as THREE.Mesh).isMesh || !shows(o) || !(Array.isArray(m) ? m : [m]).some((x) => x && /sakura/i.test(x.name))) return;
        ground.cherries.push(new THREE.Box3().setFromObject(o).expandByVector(new THREE.Vector3(4, 0, 4)));
      });
      for (const set of ground.sets) void (set.userData.__upgradeMip0 as (() => Promise<void>) | undefined)?.().catch(notAborted);
      // (its floor, before it shows: off the page's thread)
      const t0 = performance.now();
      await ground.prepareGround();
      if (ground.gone()) throw new DOMException("the story ground's lay was given up", "AbortError");
      console.info(`[campus] story ground: ${v.courtyard} and ${v.gate ?? "stage 38's gate"} (${ground.daySky ? "their sky" : "stage 38's night"}), ` +
        `${ground.stage38.length} of stage 38's renderers under them; its floor in ${Math.round(performance.now() - t0)} ms, off the page`);
      return ground;
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") console.warn(`[campus] the story ground (${ground.key}) didn't load: stage 38 alone`, e);
      ground.dispose();
      return null;
    }
  }

  /**
   * The gate set's ground pieces drawn from copies cut off the courtyard's ground (storyGroundLook.ts cutPiece), with the
   * pieces' own materials, and the courtyard's grass cut from under the paving kept on it (cutUnderPaving: across its edges
   * without the offset); the pieces themselves hidden. The pieces are gathered a mesh at a time, the cuts made in a worker
   * (storyGroundLook.ts cutGrounds; held up the page for about 140 ms, #964).
   */
  private async cutGround(courtyardTop: THREE.Object3D, gateTop: THREE.Object3D) {
    const rest = slices();
    const pause = async () => {
      if (rest.due()) await rest.pause();
      if (this.gone()) throw new DOMException("the story ground's lay was given up", "AbortError");
    };
    const trisOf = async (paths: readonly string[]) => {
      const parts: Float64Array[] = [];
      for (const path of paths) {
        const piece = pieceAt(courtyardTop, path);
        if (!piece) continue;
        for (const mesh of meshesOf(piece)) {
          parts.push(trianglesOf(pieceOfMesh(mesh)));
          await pause();
        }
      }
      const out = new Float64Array(parts.reduce((n, a) => n + a.length, 0));
      let at = 0;
      for (const a of parts) {
        out.set(a, at);
        at += a.length;
      }
      return out;
    };
    const courtyard = await trisOf(COURTYARD_GROUND), steps = await trisOf([COURTYARD_STEPS]);
    const gate: { mesh: THREE.Mesh; path: string; piece: TypedPiece; paving: boolean }[] = [];
    for (const [path, paving] of Object.entries(GATE_GROUND)) {
      const piece = pieceAt(gateTop, path);
      if (!piece) continue;
      for (const mesh of meshesOf(piece)) {
        gate.push({ mesh, path, piece: pieceOfMesh(mesh), paving });
        await pause();
      }
    }
    // (the grass is cut only from under paving the gate keeps: none without paving pieces)
    const grassPiece = gate.some((g) => g.paving) ? pieceAt(courtyardTop, COURTYARD_GRASS) : null;
    const grassMeshes = grassPiece ? meshesOf(grassPiece) : [];
    const grass: TypedPiece[] = [];
    for (const mesh of grassMeshes) {
      grass.push(pieceOfMesh(mesh));
      await pause();
    }
    const ask = () => ({ courtyard, steps, gate: gate.map(({ piece, paving }) => ({ piece, paving })), grass });
    // (the worker failed with the arrays, which moved to it: gathered again and cut here, as before #964)
    const r = await storyCuts(ask()).catch(async (e) => {
      if (this.gone()) throw e;
      console.warn("[campus] story ground: its cuts made on the page:", e);
      return (await import("./referenceUnpack")).storyCuts({
        courtyard: await trisOf(COURTYARD_GROUND), steps: await trisOf([COURTYARD_STEPS]),
        gate: gate.map(({ mesh, paving }) => ({ piece: pieceOfMesh(mesh), paving })), grass: grassMeshes.map(pieceOfMesh),
      });
    });
    if (this.gone()) return;
    // (a piece's mesh drawn from its cut copy instead)
    const drawCut = (mesh: THREE.Mesh, c: TypedPiece, path: string, material = mesh.material) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(c.pos, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(c.nrm, 3));
      g.setAttribute("uv", new THREE.BufferAttribute(c.uv0, 2));
      g.setAttribute("uv1", new THREE.BufferAttribute(c.uv1, 2));
      if (c.col) g.setAttribute("color", new THREE.BufferAttribute(c.col, 4));
      g.setIndex(new THREE.BufferAttribute(c.ind, 1));
      const copy = new THREE.Mesh(g, material);
      copy.name = `${mesh.name} (cut)`;
      copy.renderOrder = mesh.renderOrder;
      this.paths.set(copy, path);
      this.group.add(copy); // (world space: the group is at the campus's origin)
      this.cut.push(copy);
      mesh.visible = false;
    };
    gate.forEach(({ mesh, path }, i) => drawCut(mesh, r.gate[i], path));
    r.grass.forEach(({ off, edge }, i) => {
      const mesh = grassMeshes[i];
      drawCut(mesh, off, COURTYARD_GRASS);
      if (!edge.ind.length) return;
      const plain = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => {
        const c = m.clone();
        c.polygonOffset = false;
        this.plain.push(c);
        return c;
      });
      drawCut(mesh, edge, COURTYARD_GRASS, Array.isArray(mesh.material) ? plain : plain[0]);
    });
    this.group.updateMatrixWorld(true);
    console.info(`[campus] story ground: ${this.gateId}'s ground cut off the courtyard's, ${r.kept} triangles; the courtyard's grass off its paving, ${r.grassKept}`);
  }

  /**
   * Its floor's two parts built off the page's thread (Ground.buildOffPage: 160 ms on the page before, #964), before it
   * shows: the sets as they'll show (their group hidden until then), and stage 38's renderers but the pieces under them,
   * looking past another story ground's hides (it goes when this one shows); built here after all if the worker failed.
   */
  private async prepareGround() {
    const wanted = () => !this.gone();
    const under = new Set<THREE.Object3D>(this.stage38);
    this.stageAt = hidesChanged();
    const offPage = (p: Promise<Ground | null>) => p.catch((e) => {
      if (wanted()) console.warn("[campus] story ground: its floor built on the page:", e);
      return null;
    });
    const [sets, stage] = await Promise.all([
      offPage(Ground.buildOffPage([this.group], { leaveOut: (mesh) => this.leftOut(mesh), drop: (mesh) => this.dropOf(mesh), ownVisibility: false, wanted })),
      offPage(Ground.buildOffPage(this.venue.meshes, { leaveOut: (mesh) => under.has(mesh), visible: (o) => o.visible || hiddenOnlyByStory(o), wanted })),
    ]);
    if (!wanted()) {
      sets?.dispose();
      stage?.dispose();
      return;
    }
    this.setsGround = sets;
    this.stageGround = stage;
  }

  /** A set's mesh the floor leaves out (its sky, its trees: unwalked). */
  private leftOut(mesh: THREE.Mesh): boolean {
    const path = this.paths.get(mesh) ?? this.paths.get(mesh.parent!);
    return path !== undefined && unwalked(path);
  }

  /** Which of a set's mesh's triangles the floor leaves out: the gate's low bollards. */
  private dropOf(mesh: THREE.Mesh): ((x: number, y: number, z: number) => boolean) | null {
    const path = this.paths.get(mesh) ?? this.paths.get(mesh.parent!);
    return path === BOLLARDS.piece || path?.startsWith(`${BOLLARDS.piece}/`)
      ? (x, _y, z) => z >= BOLLARDS.zFrom && z <= BOLLARDS.zTo && Math.abs(x) < BOLLARDS.x
      : null;
  }

  /**
   * The walk's ground with the sets up: stage 38's own renderers without its pieces under them (not what else hangs under
   * the venue: the day's sky and trees), the sets without their skies and leaves; the two prepared apart as it's laid
   * (prepareGround), so that stage 38's part alone is built again (buildGround, forgetGround).
   */
  get walkable(): Ground | null {
    if (!this.on) return null;
    this.ground ??= this.buildGround();
    return this.ground;
  }

  /**
   * Its ground built again when next asked (stage 38's renderers it takes changed: the reference's buildings hid what
   * they stand in for, referenceOutdoor.ts). The old one is freed: the walk asks the new one instead.
   */
  forgetGround() {
    this.stageGround?.dispose();
    this.stageGround = null;
    this.ground = null;
  }

  /** Its floor's parts joined: as prepared off the page, or built here (stage 38's again after forgetGround: small then). */
  private buildGround(): Ground {
    // (stage 38's part as prepared, unless another part's hides changed since: the reference's buildings came, or stepped
    // aside for a show)
    if (this.stageGround && this.stageAt !== hidesChanged()) {
      this.stageGround.dispose();
      this.stageGround = null;
    }
    if (!this.stageGround) {
      this.stageGround = new Ground(this.venue.meshes);
      this.stageAt = hidesChanged();
    }
    this.setsGround ??= new Ground(this.group, undefined, (mesh) => this.leftOut(mesh), (mesh) => this.dropOf(mesh));
    return Ground.join([this.stageGround, this.setsGround]);
  }

  /** The sets' trees (and the snow on them) as they're up, which the walk's ground leaves out but the story's cameras see (occluders.ts). */
  get occluders(): Occluders | null {
    if (!this.on) return null;
    if (this.leaves === undefined) {
      this.leaves = Occluders.fromMeshes([this.group], (mesh) => {
        const path = this.paths.get(mesh) ?? this.paths.get(mesh.parent!);
        // (not the sky domes round them)
        return path !== undefined && !/(^|\/)sky(\/|$)/.test(path) && unwalked(path);
      });
    }
    return this.leaves;
  }

  /** The sets' trees' trunks as they're up (their wood: trunkOf), which stop her though the walk's ground leaves them out (#1038). */
  get trunks(): Occluders | null {
    if (!this.on) return null;
    if (this.wood === undefined) {
      this.wood = Occluders.fromMeshes([this.group], (mesh) => {
        const path = this.paths.get(mesh) ?? this.paths.get(mesh.parent!);
        return path !== undefined && trunkOf(path, (mesh.material as THREE.Material)?.name ?? "");
      });
    }
    return this.wood;
  }

  /** The sets' ground as it's drawn (SET_GROUND), for the reference's grass to stand on (referenceLawn.ts); `lawn`: its grass. */
  groundPieces(): { mesh: THREE.Mesh; lawn: boolean }[] {
    const out: { mesh: THREE.Mesh; lawn: boolean }[] = [];
    const shows = (o: THREE.Object3D | null): boolean => !o || o === this.group || (o.visible && shows(o.parent));
    this.group.traverse((o) => {
      const path = this.paths.get(o) ?? (o.parent && this.paths.get(o.parent));
      if ((o as THREE.Mesh).isMesh && path && SET_GROUND.test(path) && shows(o)) out.push({ mesh: o as THREE.Mesh, lawn: path === COURTYARD_GRASS });
    });
    return out;
  }

  /** The courtyard's far trees shown, or not while the reference's campus stands (COURTYARD_FAR_TREES); the leaves made again. */
  showFarTrees(on: boolean) {
    const far = this.farTrees;
    if (!far || far.visible === on) return;
    far.visible = on;
    this.leaves?.dispose();
    this.leaves = undefined;
  }

  /** Whether the sets are up, or stage 38 as it was (its pieces and night back): a show on the campus steps them aside. */
  get shown(): boolean {
    return this.on;
  }

  set shown(on: boolean) {
    if (on !== this.on) this.apply(on);
  }

  private apply(on: boolean) {
    this.on = on;
    this.group.visible = on;
    this.hides.release();
    if (on) this.hides.hide(this.stage38);
    const fx = this.fxRoots;
    this.venue.hideVenueFx(this.fxKey, on && fx.length ? (path) => fx.some((r) => path === r || path.startsWith(`${r}/`)) : null);
  }

  dispose() {
    this.disposed = true;
    this.apply(false);
    this.group.removeFromParent();
    for (const set of this.sets) disposeRoom(set);
    for (const c of this.cut) c.geometry.dispose();
    for (const m of this.plain) m.dispose();
    this.stageGround?.dispose();
    this.setsGround?.dispose();
    this.ground = this.stageGround = this.setsGround = null;
    this.leaves?.dispose();
    this.leaves = undefined;
    this.wood?.dispose();
    this.wood = undefined;
  }
}
