import * as THREE from "three";
import { ChunkStore, type LiveIndex } from "../live/motion";
import { FaceRig, LipStore, blinkAt, expressionAt, type ExpressionTrack, type FaceJson } from "../live/face";
import { SubBoneStore } from "../live/subbones";
import { HumanoidSolver, qmul, qrot, type AvatarJson, type Pose, type Quat, type Vec3 } from "../live/humanoid";
import { handGoals, solveHandIk } from "../live/handIk";
import { characterOf, expressionRemap, outfitOf } from "../live/wardrobe";
import { writePose, type PoseTarget } from "../live/writePose";
import { liveSongs, type LiveSong } from "../live/setlist";
import { humanBoneName, itemAssetId, itemsAt, prepareItem, type ItemTable, type ItemsJson } from "../live/items";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { assetUrl } from "../remoteAssets";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

/**
 * A Fes×LIVE or With×MEETS recording as the character viewer's motion: one performer's part in one song (or a
 * With×MEETS chapter), danced by whichever costume is on stage, as the choreo viewer's cast editor puts any recording
 * on any body (every live costume's avatar has the same humanoid bones and sub-bone order: docs/live-viewer.md,
 * "Cast editor"). It reuses the choreo viewer's pieces: the motion, lip and helper-bone chunks (ChunkStore, LipStore,
 * SubBoneStore), the humanoid solver, the expression track with expressionRemap onto another character's face, and the
 * hand props the recording spawns (items.ts).
 *
 * Placed where the choreo viewer places her (LiveStage.stageRoot: the costume spawn's root rotation, the height by the
 * shown body's humanScale and the ground by the recorded one's, so another body keeps the recorded steps), less where
 * she stood when the song began: she dances round the viewer's spot.
 *
 * On another character's body the arms take Unity's humanoid hand IK onto the performer's own hand goals (handIk.ts,
 * as the Project Sekai stand-ins do): the muscles alone put a narrower body's hands closer together than hers, and
 * hands that met on her (clasped, on the hips) part.
 */

/** The live costume a recording places members with when its index predates costumes[].root (LiveStage LEGACY_ROOT). */
const LEGACY_ROTATION: Quat = [0, 0, 0, 1];

export interface LiveInfo {
  id: string;
  index: LiveIndex;
  songs: LiveSong[];
  /**
   * The live's recording, shared by every performance of it (liveData): every member's track is in the same chunks,
   * so switching whose part (or song) carries on with what's loaded.
   */
  data?: LiveData;
}

/** A live's chunk stores, expression tracks and the hand props it spawned. */
interface LiveData {
  store: ChunkStore;
  /** The songs' first chunks, for where each performer stood when her song began (its own playhead: Performance.origin). */
  starts: ChunkStore;
  lips: LipStore;
  subs: SubBoneStore;
  expressions: Promise<Record<string, ExpressionTrack>>;
  items: Promise<ItemsJson["members"] | null>;
}

function liveData(live: LiveInfo): LiveData {
  if (!live.data) {
    const base = assetUrl(`/assets/live/${live.id}`);
    const json = <T,>(name: string, fallback: T): Promise<T> =>
      fetch(`${base}/${name}`).then((r) => (r.ok ? (r.json() as Promise<T>) : fallback)).catch(() => fallback);
    live.data = {
      store: new ChunkStore(base, live.index),
      starts: new ChunkStore(base, live.index),
      lips: new LipStore(base, live.index.chunkSeconds),
      subs: new SubBoneStore(base, live.index.chunkSeconds),
      expressions: json<Record<string, ExpressionTrack>>("expressions.json", {}),
      items: json<ItemsJson | null>("items.json", null).then((j) => j?.members ?? null),
    };
  }
  return live.data;
}

const lives = new Map<string, Promise<LiveInfo>>();
/** A live's index and setlist, loaded once. */
export function loadLive(id: string): Promise<LiveInfo> {
  let p = lives.get(id);
  if (!p) {
    p = fetch(assetUrl(`/assets/live/${id}/index.json`))
      .then((r) => {
        if (!r.ok) throw new Error(`${id}/index.json: HTTP ${r.status}`);
        return r.json() as Promise<LiveIndex>;
      })
      .then((index) => ({ id, index, songs: liveSongs(index) }));
    p.catch(() => lives.delete(id));
    lives.set(id, p);
  }
  return p;
}

let itemTable: Promise<ItemTable["items"] | null> | null = null;
function loadItemTable() {
  itemTable ??= fetch(assetUrl("/assets/live/item/items.json"))
    .then((r) => (r.ok ? (r.json() as Promise<ItemTable>) : null))
    .then((j) => j?.items ?? null)
    .catch(() => null)
    .then((items) => {
      if (!items) itemTable = null; // asked for again by the next performance
      return items;
    });
  return itemTable;
}

const itemModels = new Map<number, Promise<THREE.Object3D>>();
/** A hand prop's model (live/item/), loaded and prepared once; each holder gets a clone sharing its GPU resources. */
function loadItemModel(loader: GLTFLoader, item: number): Promise<THREE.Object3D> {
  let p = itemModels.get(item);
  if (!p) {
    const id = itemAssetId(item);
    p = loader.loadAsync(assetUrl(`/assets/live/item/${id}/${id}.glb`)).then(prepareItem);
    p.catch(() => itemModels.delete(item));
    itemModels.set(item, p);
  }
  return p;
}

/** What a performance poses: the shown costume's rig, as CharacterStage keeps it. */
export interface PerformanceTarget extends PoseTarget {
  model: THREE.Object3D;
  av: AvatarJson;
  /** The costume whose face it shows (a grafted head's). */
  faceCostume: string;
  outfit: string;
  face: FaceRig | null;
  faceJson: FaceJson | null;
  copyFaceBones: (() => void) | null;
  /** The game's SubBoneController, for frames the stream has no helper bones for. */
  subBones: (() => void) | null;
  /** Helper bones in the stream's order, and their rest transforms. */
  sub: { move: (THREE.Object3D | null)[]; rotate: (THREE.Object3D | null)[] };
  subRest: { move: (THREE.Vector3 | null)[]; rotate: (THREE.Quaternion | null)[] };
}

export class Performance {
  readonly store: ChunkStore;
  private lips: LipStore;
  private subs: SubBoneStore;
  private expressions: Record<string, ExpressionTrack> = {};
  private items: ItemsJson["members"] | null = null;
  private table: ItemTable["items"] | null = null;
  /** The recorded costumes' avatars and faces (for the ground scale, the hand goals and the expression remap). */
  private avatars = new Map<string, AvatarJson>();
  private faces = new Map<string, FaceJson | null>();
  /** Avatars and faces asked for and not in yet. */
  private loading = new Set<string>();
  private remaps = new Map<string, Int16Array | null>();
  private solvers = new Map<AvatarJson, HumanoidSolver>();
  /** Where she stood when the song began (the recording's raw body position), once its chunk is in. */
  private origin: Vec3 | null = null;
  /**
   * The song's first chunk, for the origin: the live's store of song starts, as a ChunkCache follows one playhead
   * (asking one store for the song's start and a mid-song playhead in turn, each cancels the other).
   */
  private starts: ChunkStore;
  /** Hand props: one holder per prop id, its model added once loaded. */
  private holders = new Map<number, THREE.Object3D>();
  private disposed = false;
  /** She has been posed from the recording at least once (until then the stage keeps her hidden). */
  everPosed = false;

  constructor(
    readonly live: LiveInfo,
    readonly song: LiveSong,
    /** The recorded member whose part is danced. */
    readonly performer: number,
    private loads: {
      avatar: (costume: string) => Promise<AvatarJson>;
      faceJson: (costume: string) => Promise<FaceJson | null>;
      loader: GLTFLoader;
      /** Where held props hang (beside her model, posed each frame). */
      stage: THREE.Object3D;
      changed: () => void;
    },
  ) {
    const data = liveData(live);
    this.store = data.store;
    this.lips = data.lips;
    this.subs = data.subs;
    this.starts = data.starts;
    void data.expressions.then((e) => {
      this.expressions = e;
      loads.changed();
    });
    void data.items.then((i) => {
      this.items = i;
      loads.changed();
    });
    void loadItemTable().then((t) => {
      this.table = t;
      loads.changed();
    });
  }

  get duration(): number {
    return Math.max(0.01, this.song.end - this.song.start);
  }

  /** The live's audio (video time, the motion's clock). */
  get audioUrl(): string {
    return assetUrl(`/assets/live/${this.live.id}/audio.m4a`);
  }

  dispose() {
    this.disposed = true;
    for (const h of this.holders.values()) h.removeFromParent();
    this.holders.clear();
  }

  /** Load the motion, lips and helper bones around song time t (seconds from the song's start). */
  prefetch(t: number) {
    const v = this.song.start + t;
    this.store.prefetch(v);
    this.lips.prefetch(v);
    this.subs.prefetch(v);
  }

  private member() {
    return this.live.index.members.find((m) => m.characterId === this.performer) ?? null;
  }

  /** The recorded costume period at video time v. */
  private period(v: number) {
    const m = this.member();
    if (!m) return null;
    let c = m.costumes[0] ?? null;
    for (const x of m.costumes) if (x.from <= v) c = x;
    return c;
  }

  /** A recorded costume's avatar, or undefined while it loads (asked for again after a failure). */
  private avatarOf(costume: string): AvatarJson | undefined {
    const key = `av:${costume}`;
    if (!this.avatars.has(costume) && !this.loading.has(key)) {
      this.loading.add(key);
      this.loads.avatar(costume).then(
        (av) => {
          this.avatars.set(costume, av);
          this.loading.delete(key);
          this.loads.changed();
        },
        () => this.loading.delete(key),
      );
    }
    return this.avatars.get(costume);
  }

  /** A recorded costume's face (null: it has none), or undefined while it loads. */
  private faceOf(costume: string): FaceJson | null | undefined {
    const key = `face:${costume}`;
    if (!this.faces.has(costume) && !this.loading.has(key)) {
      this.loading.add(key);
      void this.loads.faceJson(costume).then((f) => {
        this.faces.set(costume, f);
        this.loading.delete(key);
        this.loads.changed();
      });
    }
    return this.faces.get(costume);
  }

  private solver(av: AvatarJson): HumanoidSolver {
    let s = this.solvers.get(av);
    if (!s) {
      // the 2023 SyncMotionData lives recorded rotations whose twist is already placed (twistDistribution false)
      s = new HumanoidSolver(av, this.live.index.twistDistribution !== false);
      this.solvers.set(av, s);
    }
    return s;
  }

  /** The target's solver (its own avatar), made once per target. */
  solverFor(av: AvatarJson): HumanoidSolver {
    return this.solver(av);
  }

  /**
   * Pose the target at song time t: body, hands (IK on another character's body), helper bones, face bones, face,
   * and the props she holds. Returns false while the motion chunk under t isn't in (she keeps her last pose).
   */
  pose(target: PerformanceTarget, t: number): boolean {
    const v = this.song.start + t;
    this.prefetch(t);
    // where she stood when the song began, before anything (a mid-song start fetches the song's first chunk too)
    if (!this.origin) {
      const o: Vec3 = [0, 0, 0];
      if (this.starts.samplePosition(this.performer, this.song.start, o)) this.origin = o;
      else {
        this.starts.prefetch(this.song.start);
        return false;
      }
    }
    const s = this.store.sample(this.performer, v);
    if (!s) return false;
    const c = this.period(v);
    const recorded = c?.costume ?? null;
    const recordedAv = recorded ? this.avatarOf(recorded) : null;
    const height = target.av.scale;
    const ground = recordedAv?.scale ?? height;
    const rot = c?.rootRotation ?? LEGACY_ROTATION;
    const [ox, , oz] = this.origin;
    const rootT = qrot(rot, [(s.pos[0] - ox) * ground, s.pos[1] * height, (s.pos[2] - oz) * ground]);
    const rootQ = qmul(rot, s.rot);
    const pose = target.solver.solve(s.muscles, rootT, rootQ);
    const otherBody = !recorded || characterOf(recorded) !== characterOf(target.faceCostume);
    if (otherBody && recordedAv) {
      // her own body stands at her own height
      const ownT = qrot(rot, [(s.pos[0] - ox) * ground, s.pos[1] * ground, (s.pos[2] - oz) * ground]);
      this.handIk(pose, target, recordedAv, s.muscles, rootT, ownT, rootQ);
    }
    writePose(target, pose);
    this.helperBones(target, v, s.blend, recorded);
    target.copyFaceBones?.();
    this.faceAt(target, v, recorded);
    this.placeItems(target, v);
    this.everPosed = true;
    return true;
  }

  /** The performer's hand goals, from her pose on her own avatar, reached by the target's arms (handIk.ts). */
  private handIk(pose: Pose, target: PerformanceTarget, own: AvatarJson, muscles: Float32Array, rootT: Vec3, ownT: Vec3, rootQ: Quat) {
    const performer = this.solver(own);
    const ownPose = performer.solve(muscles, ownT, rootQ);
    solveHandIk(target.solver, pose, rootT, rootQ, handGoals(performer, ownPose, ownT, rootQ));
  }

  /** The stream's helper bones where it has them (the performer's own offsets only on her own character), else the game's SubBoneController. */
  private helperBones(target: PerformanceTarget, v: number, blend: boolean, recorded: string | null) {
    const sb = this.subs.sample(this.performer, v, blend);
    if (!sb) {
      target.subBones?.();
      return;
    }
    const ownBody = !!recorded && characterOf(outfitOf(target.outfit)) === characterOf(recorded);
    target.sub.move.forEach((n, i) => {
      if (!n) return;
      if (ownBody) n.position.set(-sb.pos[i * 3], sb.pos[i * 3 + 1], sb.pos[i * 3 + 2]);
      else if (target.subRest.move[i]) n.position.copy(target.subRest.move[i]!);
    });
    target.sub.rotate.forEach((n, i) => {
      if (n) n.quaternion.set(sb.rot[i * 4], -sb.rot[i * 4 + 1], -sb.rot[i * 4 + 2], sb.rot[i * 4 + 3]);
    });
  }

  /** The recording's expression (remapped onto another character's face), lip sync and the game's auto blink. */
  private faceAt(target: PerformanceTarget, v: number, recorded: string | null) {
    if (!target.face || !target.faceJson) return;
    let e = expressionAt(this.expressions[String(this.performer)], v);
    if (recorded && characterOf(recorded) !== characterOf(target.faceCostume)) {
      const key = `${recorded}>${target.faceCostume}`;
      if (!this.remaps.has(key)) {
        const src = this.faceOf(recorded);
        if (src !== undefined) this.remaps.set(key, src ? expressionRemap(src, target.faceJson) : null);
      }
      const table = this.remaps.get(key);
      if (table) e = { next: table[e.next] ?? 0, last: table[e.last] ?? 0, w: e.w };
    }
    target.face.apply(e, this.lips.sample(this.performer, v), blinkAt(this.performer, v));
  }

  /**
   * The props she holds at video time v on their bones, as ItemSyncTransform does: the holder takes the bone's world
   * position and rotation (not its scale), the prefab keeps its root's grip offset.
   */
  private placeItems(target: PerformanceTarget, v: number) {
    const held = this.table ? itemsAt(this.items?.[String(this.performer)], v) : [];
    const shown = new Set<number>();
    if (held.length) target.model.updateWorldMatrix(true, true);
    for (const entry of held) {
      const info = this.table?.[String(entry.item)];
      const human = info ? humanBoneName(info.bone) : null;
      const i = human ? target.av.bones[human] : undefined;
      const bone = i !== undefined ? target.nodes[i] : null;
      if (!bone) continue;
      const holder = this.holder(entry.item);
      bone.matrixWorld.decompose(_pos, _quat, _scale);
      holder.parent?.updateWorldMatrix(true, false);
      holder.matrix.copy(_inv.copy(holder.parent?.matrixWorld ?? _identity).invert()).multiply(_mat.compose(_pos, _quat, _one));
      holder.visible = true;
      shown.add(entry.item);
    }
    for (const [item, h] of this.holders) if (!shown.has(item)) h.visible = false;
  }

  private holder(item: number): THREE.Object3D {
    let h = this.holders.get(item);
    if (!h) {
      const holder = new THREE.Group();
      holder.matrixAutoUpdate = false;
      holder.name = `item_${item}`;
      this.loads.stage.add(holder);
      this.holders.set(item, holder);
      h = holder;
      loadItemModel(this.loads.loader, item)
        .then((model) => {
          if (this.disposed) return;
          holder.add(cloneSkinned(model));
          this.loads.changed();
        })
        .catch((e) => console.warn(`[viewer] item ${itemAssetId(item)}:`, e));
    }
    return h;
  }
}

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const _mat = new THREE.Matrix4();
const _inv = new THREE.Matrix4();
const _identity = new THREE.Matrix4();
