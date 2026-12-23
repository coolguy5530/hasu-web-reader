import * as THREE from "three";
import { ChunkStore, LEGACY_ROOT, MUSCLE_COUNT, type LiveIndex } from "../live/motion";
import { RETRY_MS } from "../live/chunkCache";
import { FaceRig, LipStore, expressionAt, switchBlink, type ExpressionTrack, type FaceJson } from "../live/face";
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
   * so switching whose part (or song) carries on with what's loaded. Let go of (releaseLive) once the stage has moved
   * on to another live or a story motion.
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
  /** null: it couldn't be fetched this time (the next performance asks again). */
  expressions: () => Promise<Record<string, ExpressionTrack> | null>;
  items: () => Promise<ItemsJson["members"] | null>;
}

/**
 * A JSON file of the live's, fetched once. A 404 is final (`missing`: the live was exported without it); any other
 * failure gives null and isn't kept, so the next performance of the live asks again.
 */
function liveJson<T>(url: string, missing: T): () => Promise<T | null> {
  let p: Promise<T | null> | null = null;
  return () =>
    (p ??= fetch(url)
      .then((r) => (r.ok ? (r.json() as Promise<T>) : r.status === 404 ? missing : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch((e: unknown) => {
        console.warn(`[viewer] ${url}:`, e);
        p = null;
        return null;
      }));
}

function liveData(live: LiveInfo): LiveData {
  if (!live.data) {
    const base = assetUrl(`/assets/live/${live.id}`);
    const items = liveJson<ItemsJson | null>(`${base}/items.json`, null);
    live.data = {
      store: new ChunkStore(base, live.index),
      starts: new ChunkStore(base, live.index),
      lips: new LipStore(base, live.index.chunkSeconds),
      subs: new SubBoneStore(base, live.index.chunkSeconds),
      expressions: liveJson<Record<string, ExpressionTrack>>(`${base}/expressions.json`, {}),
      items: () => items().then((j) => j?.members ?? null),
    };
  }
  return live.data;
}

/**
 * Let go of a live's chunks (motion, lips, helper bones; downloads under way are aborted) and its expression and prop
 * tracks, once no performance on the stage is of it. A later performance of it loads them again.
 */
export function releaseLive(live: LiveInfo) {
  const d = live.data;
  if (!d) return;
  live.data = undefined;
  d.store.clear();
  d.starts.clear();
  d.lips.clear();
  d.subs.clear();
}

/** A live's audio (video time, the motion's clock), which every performance of it plays to. */
export const liveAudioUrl = (live: LiveInfo) => assetUrl(`/assets/live/${live.id}/audio.m4a`);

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
  /**
   * The recorded costumes' avatars and faces (for the ground scale, the hand goals and the expression remap). An
   * avatar that failed is null for RETRY_MS, then asked for again.
   */
  private avatars = new Map<string, AvatarJson | null>();
  private faces = new Map<string, FaceJson | null>();
  /** The live's expression and prop tracks and the prop table still loading (pose waits for them). */
  private tracksLoading = 3;
  /** Hand prop models loaded (or failed: shown without), by prop id; the first pose waits for the ones she holds. */
  private itemsIn = new Set<number>();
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
  /**
   * The last pose() that returned false is waiting for something to load; false: what's loaded has no frame of hers
   * at that time (off stage, or not in this song or chapter), so the stage doesn't draw her and stops asking each frame.
   */
  waiting = false;
  /**
   * Where she stood on the live's stage when the song began (Unity space, the stand's frame), which pose() takes off so
   * she dances round the viewer's spot: the stage's own coordinates are the stand's plus it (the fan cam's focus area
   * and arena view are the stage's).
   */
  stageOffset: Vec3 = [0, 0, 0];
  /**
   * Danced with others (several members on the stage dancing the same song): she stands where her recording puts her
   * on the live's stage, as LiveStage.stageRoot places her (the spawn's root and rotation, the ground by the recorded
   * body), the stage's own origin on the viewer's spot, so the members keep the recording's formation (the
   * recordings' positions are about −100 m in x and the spawn root +100 m: the stage's middle is its origin). Alone
   * (false) she dances round the viewer's spot, less where the song began.
   */
  centred = false;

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
    const settled = () => {
      this.tracksLoading--;
      loads.changed();
    };
    void data.expressions().then((e) => {
      this.expressions = e ?? {};
      settled();
    });
    void data.items().then((i) => {
      this.items = i;
      settled();
    });
    void loadItemTable().then((t) => {
      this.table = t;
      settled();
    });
    // the avatars and faces of what she wore in the song now, so the first pose has her height, hand goals and expressions
    const first = this.period(song.start);
    for (const c of this.member()?.costumes ?? []) {
      if (c !== first && (c.from <= song.start || c.from >= song.end)) continue;
      this.avatarOf(c.costume);
      this.faceOf(c.costume);
    }
  }

  get duration(): number {
    return Math.max(0.01, this.song.end - this.song.start);
  }

  /** The live's audio (video time, the motion's clock). */
  get audioUrl(): string {
    return liveAudioUrl(this.live);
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

  /**
   * A recorded costume's avatar, undefined while it loads, null if it couldn't (she dances without her own height
   * and hand goals meanwhile; asked for again after RETRY_MS).
   */
  private avatarOf(costume: string): AvatarJson | null | undefined {
    const key = `av:${costume}`;
    if (!this.avatars.has(costume) && !this.loading.has(key)) {
      this.loading.add(key);
      this.loads.avatar(costume).then(
        (av) => {
          this.avatars.set(costume, av);
          this.loading.delete(key);
          this.loads.changed();
        },
        (e: unknown) => {
          console.warn(`[viewer] avatar ${costume}:`, e);
          this.avatars.set(costume, null);
          this.loading.delete(key);
          this.loads.changed();
          setTimeout(() => {
            if (this.avatars.get(costume) === null) this.avatars.delete(costume);
          }, RETRY_MS);
        },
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
   * and the props she holds. Returns false (she keeps her last frame) while anything that pose needs isn't in: the
   * motion chunk under t, the recorded costume's avatar (her height) and face (the expression remap), the live's
   * expression and prop tracks, and for the first pose the models of the props she holds then. So a performer
   * switched to mid-song comes on whole, not at the wrong height without face or props for a frame.
   */
  pose(target: PerformanceTarget, t: number, prefetch = true): boolean {
    const v = this.song.start + t;
    if (prefetch) this.prefetch(t);
    this.waiting = true;
    // where she stood when the song began, before anything (a mid-song start fetches the song's first chunk too); a
    // group's formation is the stage's, which needs none
    if (!this.origin && !this.centred) {
      const o: Vec3 = [0, 0, 0];
      if (this.starts.samplePosition(this.performer, this.song.start, o)) this.origin = o;
      else if (!this.starts.isReady(this.song.start)) {
        this.starts.prefetch(this.song.start);
        return false;
      } else if (this.store.samplePosition(this.performer, v, o)) {
        this.origin = o; // not there when the song began (she comes on later): round where she is now
      } else {
        this.waiting = !this.store.isReady(v); // her chunk is in and she isn't in it: not on stage now
        return false;
      }
    }
    if (this.tracksLoading > 0) return false;
    const s = this.store.sample(this.performer, v);
    if (!s) {
      this.waiting = !this.store.isReady(v);
      return false;
    }
    const c = this.period(v);
    const recorded = c?.costume ?? null;
    const recordedAv = recorded ? this.avatarOf(recorded) : null;
    if (recordedAv === undefined) return false;
    if (recorded && target.faceJson && characterOf(recorded) !== characterOf(target.faceCostume) && this.faceOf(recorded) === undefined) return false;
    if (!this.everPosed && !this.heldItemsIn(target, v)) return false;
    const { rootT, rootQ, ownT, offset } = this.placement(s, c, target.av.scale, recordedAv?.scale ?? target.av.scale);
    this.stageOffset = offset;
    const pose = target.solver.solve(s.muscles, rootT, rootQ);
    // another character's body (a grafted head doesn't change whose body dances)
    const otherBody = !recorded || characterOf(recorded) !== characterOf(outfitOf(target.outfit));
    if (otherBody && recordedAv) {
      // her own body stands at her own height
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

  /**
   * Where a sample puts her (Unity space, the stand's frame), as LiveStage.stageRoot places members: the spawn's root
   * and rotation, the height by the shown body (`height`, its humanScale) and the ground by the recorded one's. Alone,
   * round where the song began; with others (`centred`), where the stage puts her, the spawn's root and all (the
   * stage's own origin on the viewer's spot). `ownT`: her own body's (at the recorded height), `offset`: the stage's
   * coordinates less the stand's (stageOffset).
   */
  private placement(s: { pos: Vec3; rot: Quat }, c: ReturnType<Performance["period"]>, height: number, ground: number) {
    const rot = c?.rootRotation ?? LEGACY_ROTATION;
    const root = c?.root ?? LEGACY_ROOT;
    const [ox, , oz] = this.centred ? [0, 0, 0] : this.origin!;
    const shift: Vec3 = this.centred ? [root[0], 0, root[2]] : [0, 0, 0];
    // the spawn's root plus the song's start (LiveStage.stageRoot)
    const start = qrot(rot, [ox * ground, 0, oz * ground]);
    const offset: Vec3 = this.centred ? [0, root[1], 0] : [root[0] + start[0], root[1] + start[1], root[2] + start[2]];
    const rootT = add(shift, qrot(rot, [(s.pos[0] - ox) * ground, s.pos[1] * height, (s.pos[2] - oz) * ground]));
    const ownT = add(shift, qrot(rot, [(s.pos[0] - ox) * ground, s.pos[1] * ground, (s.pos[2] - oz) * ground]));
    return { rootT, rootQ: qmul(rot, s.rot), ownT, offset };
  }

  /**
   * A bone of hers (a HumanBodyBones name) at video time v on the target's body (Unity space, the stand's frame), as
   * pose() puts it without the hand IK; null where her motion there isn't loaded, she isn't on stage then, or what
   * placing her needs hasn't come yet. The song cameras' base points and the aimed lights read members' bones away
   * from the playhead (LiveStage.boneWorldAt).
   */
  boneAt(target: PerformanceTarget & { solver: HumanoidSolver }, v: number, human: string): Vec3 | null {
    const node = target.av.bones[human];
    if (node === undefined || (!this.origin && !this.centred)) return null;
    const s = this.store.sample(this.performer, v, this.boneMuscles);
    if (!s) return null;
    const c = this.period(v);
    const recordedAv = c ? this.avatars.get(c.costume) : null;
    if (recordedAv === undefined) return null;
    const { rootT, rootQ } = this.placement(s, c, target.av.scale, recordedAv?.scale ?? target.av.scale);
    return target.solver.globalPositions(target.solver.solve(s.muscles, rootT, rootQ))[node] ?? null;
  }
  private boneMuscles = new Float32Array(MUSCLE_COUNT);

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
      if (target.subBones) target.subBones();
      else {
        // neither: back to rest (as LiveStage), not the last stream offsets
        target.sub.move.forEach((n, i) => n && target.subRest.move[i] && n.position.copy(target.subRest.move[i]!));
        target.sub.rotate.forEach((n, i) => n && target.subRest.rotate[i] && n.quaternion.copy(target.subRest.rotate[i]!));
      }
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

  /**
   * The recording's expression (remapped onto another character's face), lip sync and blinks: the stream's own, as the
   * choreo viewer plays them (faceTiming.ts expressionAt, switchBlink).
   */
  private faceAt(target: PerformanceTarget, v: number, recorded: string | null) {
    const face = target.face;
    if (!face || !target.faceJson) return;
    const tr = this.expressions[String(this.performer)];
    const e = expressionAt(tr, v);
    let map = (i: number) => i;
    if (recorded && characterOf(recorded) !== characterOf(target.faceCostume)) {
      const key = `${recorded}>${target.faceCostume}`;
      if (!this.remaps.has(key)) {
        const src = this.faceOf(recorded);
        if (src !== undefined) this.remaps.set(key, src ? expressionRemap(src, target.faceJson) : null);
      }
      const table = this.remaps.get(key);
      if (table) map = (i) => table[i] ?? 0;
    }
    const blink = switchBlink(tr, v, (next, last) => face.ableBlink(map(next)) && face.ableBlink(map(last)));
    face.apply({ next: map(e.next), last: map(e.last), w: e.w }, this.lips.sample(this.performer, v), blink);
  }

  /**
   * The props she holds at video time v on their bones, as ItemSyncTransform does: the holder takes the bone's world
   * position and rotation (not its scale), the prefab keeps its root's grip offset.
   */
  private placeItems(target: PerformanceTarget, v: number) {
    const held = this.heldOnBones(target, v);
    const shown = new Set<number>();
    if (held.length) target.model.updateWorldMatrix(true, true);
    for (const { item, bone } of held) {
      const holder = this.holder(item);
      bone.matrixWorld.decompose(_pos, _quat, _scale);
      holder.parent?.updateWorldMatrix(true, false);
      holder.matrix.copy(_inv.copy(holder.parent?.matrixWorld ?? _identity).invert()).multiply(_mat.compose(_pos, _quat, _one));
      holder.matrixWorldNeedsUpdate = true;
      holder.visible = true;
      shown.add(item);
    }
    for (const [item, h] of this.holders) if (!shown.has(item)) h.visible = false;
  }

  /** The props she holds at video time v that have a bone on the target to hang from. */
  private heldOnBones(target: PerformanceTarget, v: number): { item: number; bone: THREE.Object3D }[] {
    const out: { item: number; bone: THREE.Object3D }[] = [];
    for (const entry of this.table ? itemsAt(this.items?.[String(this.performer)], v) : []) {
      const info = this.table?.[String(entry.item)];
      const human = info ? humanBoneName(info.bone) : null;
      const i = human ? target.av.bones[human] : undefined;
      const bone = i !== undefined ? target.nodes[i] : null;
      if (bone) out.push({ item: entry.item, bone });
    }
    return out;
  }

  /** The models of the props she holds at video time v are in (asked for if not), or failed and go without. */
  private heldItemsIn(target: PerformanceTarget, v: number): boolean {
    let all = true;
    for (const { item } of this.heldOnBones(target, v)) {
      this.holder(item, false);
      if (!this.itemsIn.has(item)) all = false;
    }
    return all;
  }

  /** The holder of a prop, its model added once loaded; `show` false: made hidden (heldItemsIn, before her first pose). */
  private holder(item: number, show = true): THREE.Object3D {
    let h = this.holders.get(item);
    if (!h) {
      const holder = new THREE.Group();
      holder.matrixAutoUpdate = false;
      holder.name = `item_${item}`;
      holder.visible = show;
      this.loads.stage.add(holder);
      this.holders.set(item, holder);
      h = holder;
      loadItemModel(this.loads.loader, item)
        .then((model) => {
          if (this.disposed) return;
          holder.add(cloneSkinned(model));
        })
        .catch((e) => console.warn(`[viewer] item ${itemAssetId(item)}:`, e))
        .finally(() => {
          this.itemsIn.add(item);
          this.loads.changed();
        });
    }
    return h;
  }
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const _mat = new THREE.Matrix4();
const _inv = new THREE.Matrix4();
const _identity = new THREE.Matrix4();
