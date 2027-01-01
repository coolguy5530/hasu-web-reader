import * as THREE from "three";
import type { CostumeKit } from "../live/costumeKit";
import { FaceRig, type FaceJson, type Mouth } from "../live/face";
import type { CostumeCloth } from "../engine/cloth";
import { createSubBoneController } from "../engine/subBoneController";
import {
  MOTION_SWITCH_BLEND_SEC,
  pickStoryMotionClips,
  playStoryMotion,
  storyMotionClipList,
  updateStoryMotion,
  type MotionHost,
  type StoryMotionStart,
} from "../engine/storyMotion";
import { StoryEmotion, type EmotionData } from "../engine/storyEmotion";
import { retargetMotionClips } from "../engine/UberToonMaterial";
import { BREATHING, contactShadow, loadMotion } from "../live/costumePreview";
import { characterOf } from "../live/wardrobe";
import { lightPreset, shadeMaterials, DEFAULT_LIGHT } from "../characters/lightPresets";
import type { AvatarJson } from "../live/humanoid";
import { smoothDamp } from "../live/unityMath";
import { RUN, measureStride, perCycle, strideAt, swayAt, walkOf, type GaitSpec, type Point, type Stride } from "./gait";
import { STEP_DOWN } from "./ground";
import { receiveOnModel } from "./referenceShade";

// The choreo viewer's former blink schedule (src/live/face.ts until #460, which moved live costumes away from a stream
// to story mode's blink): the campus walk keeps it for now (docs/data-not-from-the-dump.md).
/** Deterministic auto blink: one blink every ~2.5-5.5 s, 0.1 s close + 0.1 s open. */
function blinkAt(seed: number, t: number): number {
  const hash = (n: number) => {
    let x = (Math.imul(n ^ (seed * 0x9e3779b1), 0x85ebca6b) ^ (n >>> 13)) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0xc2b2ae35) >>> 0;
    return (x ^ (x >>> 16)) / 4294967296;
  };
  const SLOT = 4; // seconds; one blink somewhere in each slot
  const i = Math.floor(t / SLOT);
  for (const j of [i, i - 1]) {
    const start = j * SLOT + hash(j) * (SLOT - 0.3);
    const d = t - start;
    if (d >= 0 && d < 0.2) return d < 0.1 ? d / 0.1 : 1 - (d - 0.1) / 0.1;
  }
  return 0;
}

const REST_MOUTH: Mouth = [0, 0, 0, 0, 0, 1];
/**
 * From one gait to another (s), linearly (CampusMember.BlendTime: an exponential blend moved 43% in the first frame).
 * Two pure gaits are √2 apart in weights, so each such change takes this long.
 */
const BLEND_S = 0.4;
/** How fast she turns to face where she's going (rad/s). */
const TURN_RATE = 10;
/** A stride is sampled this many times a second (CampusMember.Sample), and at least 32 times. */
const SAMPLE_HZ = 120;
/** A loop slower than this over the ground doesn't walk or run her (m/s): a heading from its noise would turn her. */
const MIN_GAIT_SPEED = 0.1;
/**
 * A step up or down eased in her drawn height (s: SmoothDamp's smooth time). The floor under her (Ground.floorAt) rises
 * a stair at a time, in one frame; her costume, and the camera looking at her hips, follow it over about this long, as
 * games ease a character over steps. Ours alone: the game has no walk, and the Unity walk's FollowCamera doesn't ease.
 */
const STEP_EASE_S = 0.1;
const _up = new THREE.Vector3(0, 1, 0);
const LIFT_REST = [0];

/**
 * A member's level of detail by how far she is from you (CampusLiving.UpdateLod; never the player): 0 within 18 m (12 on
 * phones), 1 to 35 m, 2 beyond, with a band of 1.5 m round each threshold so someone walking along one doesn't flip her
 * cloth on and off (each time the cloth comes back its simulation starts over).
 */
export function lodLevel(was: number, distance: number, phone: boolean): number {
  const near = nearLod(phone), mid = 35, band = 1.5;
  const toMid = near + (was === 0 ? band : -band);
  const toFar = mid + (was === 2 ? -band : band);
  return distance <= toMid ? 0 : distance <= toFar ? 1 : 2;
}
/** Where her nearest level of detail ends (m: CampusLiving.NearLodDistance); the members' chats are staged within it. */
export const nearLod = (phone: boolean) => (phone ? 12 : 18);
/** Tecotec SECONDS_TO_END_LIP_SYNC: how long a flap takes to close after its last pulse. */
const LIP_END_S = 0.2;

/**
 * A fade from a pose frozen on screen into what her mixer plays, over the story's switch blend: into a talk's first
 * story motion and back out to her gaits (storyMotion.ts blends between story motions the same way, from the pose on
 * screen).
 */
class PoseFade {
  private q: THREE.Quaternion[];
  private p: THREE.Vector3[];
  private liveQ: THREE.Quaternion[] | null = null;
  private liveP: THREE.Vector3[] | null = null;
  private t = 0;

  constructor(private nodes: THREE.Object3D[]) {
    this.q = nodes.map((n) => n.quaternion.clone());
    this.p = nodes.map((n) => n.position.clone());
  }

  /** Before the mixer's update: what it last applied, back (it writes only the values that change). */
  restore() {
    if (!this.liveQ || !this.liveP) return;
    for (let i = 0; i < this.nodes.length; i++) {
      this.nodes[i].quaternion.copy(this.liveQ[i]);
      this.nodes[i].position.copy(this.liveP[i]);
    }
  }

  /** After it: the frozen pose blended into its output. false once the fade is over (the scene holds the output). */
  apply(dt: number): boolean {
    this.t += dt;
    const k = this.t / MOTION_SWITCH_BLEND_SEC;
    if (k >= 1) {
      this.liveQ = this.liveP = null;
      return false;
    }
    this.liveQ ??= this.nodes.map(() => new THREE.Quaternion());
    this.liveP ??= this.nodes.map(() => new THREE.Vector3());
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      n.quaternion.slerpQuaternions(this.q[i], this.liveQ[i].copy(n.quaternion), k);
      n.position.lerpVectors(this.p[i], this.liveP[i].copy(n.position), k);
    }
    return true;
  }
}

/**
 * One member on the campus: her costume built by CostumeKit as the character viewer builds one (CharacterStage.model:
 * the viewer's unshaded light preset, her helper bones, face bones, face rig with its auto blink, and her cloth), on a
 * stand that moves over the ground, with her contact shadow.
 *
 * She stands in a story motion (its @l on repeat with the additive breathing layer, as a script's playType 2 leaves her
 * once its @a is over), and moves on the gaits (gait.ts): standing, walking and running are blended by how fast she's
 * asked to go, each action's time running on her own clock, all on her AnimationMixer.
 *
 * In a talk (talkStaging.ts) she plays its lines' story motions instead (act: storyMotion.ts on the same mixer, the
 * gaits' weights held at 0) and wears the story's face (startStoryFace: StoryEmotion, from the face the live rig drew).
 * Going into the first motion and back out to the gaits after the talk fade from the pose on screen over the story's
 * 0.5 s switch blend; the face goes to NORMAL_TUUJO over its transition before the live rig draws again (both composed:
 * rows in docs/data-not-from-the-dump.md).
 */
export class CampusMember {
  readonly stand = new THREE.Group();
  readonly shadow = contactShadow();
  readonly cid: number;
  /** Facing (rad about y; 0 faces +z). */
  yaw = 0;
  /** Where she's heading and how fast, set each frame by whoever moves her (m/s; 0 stands). */
  wantYaw = 0;
  wantSpeed = 0;
  /** Her expression key (null: normal) and the clock her blink runs on. */
  expression: string | null = null;
  private clock = 0;
  private mixer: THREE.AnimationMixer;
  private face: FaceRig | null;
  private faceJson: FaceJson | null;
  private subBones: (() => void) | null;
  private copyFaceBones: (() => void) | null;
  private cloth: CostumeCloth | null;
  private idle: THREE.AnimationAction | null = null;
  private breathing: THREE.AnimationAction | null = null;
  private walk: { action: THREE.AnimationAction; stride: Stride } | null = null;
  private run: { action: THREE.AnimationAction; stride: Stride } | null = null;
  private weights = { idle: 1, walk: 0, run: 0 };
  /** Gait cycles gone by (the walk's and the run's clips are set from it each frame) and each stride's share at it. */
  private cycle = 0;
  private walkAt = 0;
  private runAt = 0;
  /** Where standing has her hips across and forward (its first frame), in her body's space. */
  private idleHips: [number, number] = [0, 0];
  /** And its hips' height over her stand, for how much lower a seated motion has them (hipsDrop). */
  private idleHipsY = 0;
  /** Where her costume sits on her stand at rest (KeepOverFeet sets it back from there). */
  private modelRest: THREE.Vector3;
  /** Her costume's height off her stand (m) while it eases onto a step (moveTo), and how fast it's going (m/s). */
  private lift = [0];
  private liftVel = [0];
  private hips: THREE.Object3D | null = null;
  private feet: [THREE.Object3D, THREE.Object3D] | null = null;
  private bones: THREE.Object3D[] = [];
  /**
   * Her level of detail (lodLevel; always 0 on the player): 0 cloth and every frame; 1 no cloth, the helper bones and
   * the live face every 2nd frame; 2 every 4th. Frames are counted from her character id (CampusMember.lodPhase), so
   * those far away don't all draw on the same one.
   */
  private lod = 0;
  private frame = 0;
  /** A talk's story motion (storyMotion.ts plays it on her mixer), or null: her gaits. */
  private acting: MotionHost | null = null;
  /**
   * A talk's first motion asked for while she's still in a stride: it starts once she's come to a stand (her gaits
   * blend to standing meanwhile), as CampusMember.UpdateAct holds it at its start: a story motion and a stride never
   * show together (the loops stand out from her, which only keepOverFeet takes back, in the gaits alone).
   */
  private pending: { clips: THREE.AnimationClip[]; id: string; start: StoryMotionStart } | null = null;
  /** The talk's motions, retargeted to her (the same clips each time a motion plays, as playStoryMotion asks). */
  private talkClips = new Map<string, Promise<THREE.AnimationClip[] | null>>();
  private fade: PoseFade | null = null;
  /** The story's face in a talk, and how long until the live rig draws again once it's going back (-1: it isn't). */
  /** (with every morph weight as the talk found them, put back when the live rig draws again) */
  private story: { face: StoryEmotion; data: EmotionData; before: [THREE.Mesh, Float32Array | number[]][] } | null = null;
  private storyLeft = -1;

  private constructor(
    readonly key: string,
    readonly model: THREE.Object3D,
    private av: AvatarJson,
    built: { face: FaceJson | null; copyFaceBones: (() => void) | null; cloth: CostumeCloth | null },
    private free: () => void,
  ) {
    this.cid = characterOf(key);
    this.mixer = new THREE.AnimationMixer(model);
    this.faceJson = built.face;
    this.face = built.face ? new FaceRig(built.face, model) : null;
    this.copyFaceBones = built.copyFaceBones;
    this.cloth = built.cloth;
    this.subBones = createSubBoneController(model); // at rest, before any motion (it records the rest pose)
    model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.frustumCulled = false; // skinned bounds don't follow the motion
      if (!this.hips && o.name.endsWith("_Hips")) this.hips = o;
      if ((o as THREE.Bone).isBone) this.bones.push(o);
    });
    // her humanoid feet (the avatar's map), for her strides' steps
    const [lf, rf] = [this.humanBone("LeftFoot"), this.humanBone("RightFoot")];
    this.feet = lf && rf ? [lf, rf] : null;
    this.modelRest = model.position.clone();
    this.frame = this.cid % 4;
    this.model.visible = false; // until her standing motion is on
    this.stand.add(model);
  }

  /** One of her humanoid bones by its Unity name (LeftHand), from her costume's avatar's map; null where it has none. */
  humanBone(human: string): THREE.Object3D | null {
    const i = this.av.bones[human];
    return i === undefined ? null : this.model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(this.av.nodes[i].name)) ?? null;
  }

  /** Build her (a worn key: an outfit costume id). null if the costume couldn't be built. */
  static async build(kit: CostumeKit, key: string): Promise<CampusMember | null> {
    const av = await kit.avatar(key);
    const built = await kit.buildModel(key, av, "campus", "#ffffff", await kit.bodyScale(key, av));
    if (!built) return null;
    kit.applyLook(built.looks, false);
    const faces = new Set<THREE.Material>(built.slots.filter((x) => x.category === 0).flatMap((x) => x.materials));
    shadeMaterials(built.model, lightPreset(DEFAULT_LIGHT).shading, faces);
    receiveOnModel(built.model); // (the reference's buildings' shadows by day: referenceShade.ts)
    return new CampusMember(key, built.model, av, built, () => {
      built.cloth?.dispose();
      kit.freeParts([built.model], built.looks);
    });
  }

  /** Her clips of a story motion, retargeted to her body. */
  private async clips(id: string): Promise<THREE.AnimationClip[] | null> {
    const m = await loadMotion(id);
    if (!m) return null;
    return retargetMotionClips(m.scene, storyMotionClipList(m.clips, id), this.model);
  }

  /** Stand in a story motion's @l (with the breathing layer); shown once it's on. */
  async setIdle(id: string): Promise<boolean> {
    const clips = await this.clips(id);
    if (!clips) return false;
    const c = pickStoryMotionClips(clips, id);
    if (!c.loop) return false;
    this.idle?.stop();
    this.breathing?.stop();
    this.idle = this.mixer.clipAction(c.loop);
    this.idle.play();
    if (c.breathing) {
      const add = THREE.AnimationUtils.makeClipAdditive(c.breathing.clone());
      this.breathing = this.mixer.clipAction(add);
      this.breathing.blendMode = THREE.AdditiveAnimationBlendMode;
      this.breathing.play();
      this.breathing.setEffectiveWeight(BREATHING);
    }
    // where standing has her hips (its first frame, alone: KeepOverFeet's zero)
    this.idle.time = 0;
    this.sample(this.idle, () => {
      const h = this.inBody(this.hips);
      if (h) [this.idleHips, this.idleHipsY] = [[h[0], h[2]], h[1]];
    });
    this.idle.time = 0;
    this.applyWeights();
    this.mixer.update(0);
    this.model.visible = true;
    this.cloth?.reset();
    return true;
  }

  /**
   * Load her gaits (gait.ts), each stride sampled on her body: the walk, and the run unless `run` is false (members you
   * meet only walk: CampusBootstrap gives them no run).
   */
  async loadGaits(run = true): Promise<void> {
    const start = (clip: THREE.AnimationClip) => {
      const action = this.mixer.clipAction(clip);
      action.play();
      action.timeScale = 0; // (its time is set each frame from the gait cycles: setStrides)
      return action;
    };
    const make = (spec: GaitSpec, clips: THREE.AnimationClip[] | null) => {
      const clip = clips?.find((c) => c.name === spec.clip);
      if (!clip || !this.hips || !this.feet) return null;
      let action = start(clip);
      let stride = this.measure(action);
      if (stride.speed <= MIN_GAIT_SPEED) return (action.stop(), null);
      if (stride.heading !== 0) {
        // (a loop that walks turned from her, as it was placed in its scene, turned onto the way she faces: its stride
        // is measured along its heading, so turned it measures the same)
        action.stop();
        this.mixer.uncacheAction(clip);
        action = start(this.turned(clip, -stride.heading));
        stride = { ...stride, heading: 0 };
      }
      action.setEffectiveWeight(0);
      return { action, stride };
    };
    // (fetched together, then sampled one after the other on her one mixer)
    const own = walkOf(this.cid);
    const [walk, running] = await Promise.all([this.clips(own.motion), run ? this.clips(RUN.motion) : null]);
    this.walk = make(own, walk);
    this.run = run ? make(RUN, running) : null;
    if (this.walk) this.setStrides();
    this.applyWeights();
    this.mixer.update(0);
  }

  /**
   * A clip of hers turned about up by `angle` (rad, in her stand's space): its hips' rotation and position turned in
   * their parent's space, in new tracks (a retargeted clip shares the motion's arrays).
   */
  private turned(clip: THREE.AnimationClip, angle: number): THREE.AnimationClip {
    const hips = this.hips!;
    const parent = this.stand.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(hips.parent!.getWorldQuaternion(new THREE.Quaternion()));
    const turn = parent.clone().invert().multiply(new THREE.Quaternion().setFromAxisAngle(_up, angle)).multiply(parent);
    const q = new THREE.Quaternion(), v = new THREE.Vector3();
    const tracks = clip.tracks.map((t) => {
      const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(t.name);
      if (nodeName !== hips.name || (propertyName !== "quaternion" && propertyName !== "position")) return t;
      const values = Float32Array.from(t.values);
      if (propertyName === "quaternion") for (let i = 0; i < values.length; i += 4) q.fromArray(values, i).premultiply(turn).toArray(values, i);
      else for (let i = 0; i < values.length; i += 3) v.fromArray(values, i).applyQuaternion(turn).toArray(values, i);
      const Track = t.constructor as new (name: string, times: ArrayLike<number>, values: ArrayLike<number>) => THREE.KeyframeTrack;
      return new Track(t.name, t.times, values);
    });
    return new THREE.AnimationClip(clip.name, clip.duration, tracks);
  }

  /** The pose of one action alone (weight 1, no breathing), as `read` sees it; her weights back after. */
  private sample(action: THREE.AnimationAction, read: () => void) {
    const all = [this.idle, this.breathing, this.walk?.action, this.run?.action];
    for (const a of all) a?.setEffectiveWeight(a === action ? 1 : 0);
    if (!all.includes(action)) action.setEffectiveWeight(1);
    this.mixer.update(0);
    this.model.position.copy(this.modelRest); // (her costume where it rests on her stand, not set back by KeepOverFeet)
    read();
    this.applyWeights();
  }

  /** A bone's position in her body's space (her stand's: x across, z the way she faces), or null. */
  private inBody(bone: THREE.Object3D | null): Point | null {
    if (!bone) return null;
    bone.updateWorldMatrix(true, false);
    const p = this.stand.worldToLocal(bone.getWorldPosition(new THREE.Vector3()));
    return [p.x, p.y, p.z];
  }

  /** A stride sampled on her body (CampusMember.Sample): its clip alone, SAMPLE_HZ times a second along it. */
  private measure(action: THREE.AnimationAction): Stride {
    const length = action.getClip().duration;
    const n = Math.max(32, Math.round(length * SAMPLE_HZ));
    const hips: Point[] = [], left: Point[] = [], right: Point[] = [];
    for (let k = 0; k <= n; k++) {
      action.time = (length * k) / n;
      this.sample(action, () => {
        hips.push(this.inBody(this.hips)!);
        left.push(this.inBody(this.feet![0])!);
        right.push(this.inBody(this.feet![1])!);
      });
    }
    const s = measureStride(hips, left, right, length);
    console.info(`[campus] ${this.key} ${action.getClip().name}: ${length.toFixed(2)} s, ${s.speed.toFixed(2)} m/s, ` +
      `${s.cycles} cycles from ${s.first.toFixed(2)}, heading ${Math.round((s.heading * 180) / Math.PI)}°`);
    return s;
  }

  get walkSpeed() {
    return this.walk?.stride.speed ?? 0;
  }
  /** How far her walk carries her on once she's asked to stand (its gait blending down over BLEND_S, m). */
  get stopDistance() {
    return (this.walkSpeed * BLEND_S) / 2;
  }
  /** Whether she stands: no stride left in her pose. */
  get standing() {
    return this.weights.idle >= 0.999;
  }
  get runSpeed() {
    return this.run?.stride.speed ?? 0;
  }

  /** Where she is on the ground. */
  get position() {
    return this.stand.position;
  }

  /**
   * How much lower her hips are in a story motion's loop (its first frame) than standing's (m): what a seated motion takes
   * off her head's height (a quest scene placed where the story has a 2D picture lifts the story's shot by it, she
   * standing). 0 where it doesn't load or she's acting: call it before the scene's motions play (it poses her with that
   * clip alone, then gives standing back).
   */
  async hipsDrop(id: string): Promise<number> {
    const clips = await this.talkMotion(id);
    const clip = clips && pickStoryMotionClips(clips, id).loop;
    if (!clip || !this.hips || this.inAct) return 0;
    const action = this.mixer.clipAction(clip);
    action.play();
    action.time = 0;
    let y = this.idleHipsY;
    this.sample(action, () => void (y = this.inBody(this.hips)?.[1] ?? y));
    action.stop();
    this.mixer.uncacheAction(clip);
    this.mixer.update(0);
    return Math.max(0, this.idleHipsY - y);
  }

  /** Her head's height over her stand now (m), for the camera to look at: as drawn, so it eases over a step with her. */
  headHeight(): number {
    return this.hips ? this.hips.getWorldPosition(new THREE.Vector3()).y - this.stand.position.y + 0.65 : 1.4;
  }

  private applyWeights() {
    // (in a talk's story motion the gaits are held at 0: it alone is on her mixer)
    const on = this.acting ? 0 : 1;
    const w = this.weights;
    this.idle?.setEffectiveWeight(w.idle * on);
    this.breathing?.setEffectiveWeight(BREATHING * w.idle * on);
    this.walk?.action.setEffectiveWeight(w.walk * on);
    this.run?.action.setEffectiveWeight(w.run * on);
  }

  /** A talk's story motion, retargeted to her: loaded once a talk, the same clips each time (null: it didn't load). */
  talkMotion(id: string): Promise<THREE.AnimationClip[] | null> {
    let p = this.talkClips.get(id);
    if (!p) {
      p = this.clips(id);
      this.talkClips.set(id, p);
    }
    return p;
  }

  /** Whether she's in a talk's story motion (or one waits for her to come to a stand). */
  get inAct(): boolean {
    return this.acting !== null || this.pending !== null;
  }

  /**
   * Play a talk line's story motion as playStoryMotion plays a script's: the first one fades in from her stand (or
   * stride) over the story's switch blend (unless it cuts in: 即時再生), the rest blend as storyMotion.ts blends them.
   */
  act(clips: THREE.AnimationClip[], id: string, start: StoryMotionStart) {
    if (!this.acting && this.weights.idle < 0.999) {
      this.pending = { clips, id, start };
      return;
    }
    this.pending = null;
    if (!this.acting) {
      if (start.blend) this.freeze();
      this.acting = { mixer: this.mixer };
      this.applyWeights();
      playStoryMotion(this.acting, clips, id, { ...start, blend: false }); // (under the fade)
    } else playStoryMotion(this.acting, clips, id, start);
  }

  /** The talk's over: back to her gaits (standing, or walking off) over the switch blend; its motions go. */
  endAct() {
    this.pending = null;
    const host = this.acting;
    if (host) {
      this.freeze();
      const s = host.storyMotion;
      for (const a of s?.steps ?? []) a.stop();
      if (s?.breathing) {
        s.breathing.stop();
        this.mixer.uncacheClip(s.breathing.getClip());
      }
      this.acting = null;
      this.applyWeights();
    }
    // (a later talk retargets its own copies)
    for (const p of this.talkClips.values()) void p.then((clips) => clips?.forEach((c) => this.mixer.uncacheClip(c)));
    this.talkClips.clear();
  }

  /** Start a fade from the pose on screen (a fade under way stops where it had got to). */
  private freeze() {
    const old = this.fade;
    this.fade = new PoseFade(this.bones);
    old?.restore(); // (the mixer's own output back in the scene under the new fade)
  }

  /** Her face the story's in a talk (null: none). */
  get storyFace(): StoryEmotion | null {
    return this.story && this.storyLeft < 0 ? this.story.face : null;
  }

  /**
   * Her face the story's (a talk), driven by her EmotionData, from what the live rig drew (one going back carries on
   * from where it got to). null, and the live face stays, where her costume lacks the data's shapes.
   */
  startStoryFace(data: EmotionData): StoryEmotion | null {
    if (this.story) {
      this.storyLeft = -1;
      return this.story.face;
    }
    const shapes = new Set<string>();
    const before: [THREE.Mesh, number[]][] = [];
    this.model.traverse((o) => {
      const m = o as THREE.Mesh;
      for (const name of Object.keys(m.morphTargetDictionary ?? {})) shapes.add(name);
      if (m.morphTargetInfluences) before.push([m, [...m.morphTargetInfluences]]);
    });
    const first = data.Emotions[0];
    if (!first || !first.Keys.every((k) => shapes.has(k.Name))) {
      console.warn(`[campus] ${this.key}: her costume lacks ${data.AvatarName}'s shapes; her live face stays for the talk`);
      return null;
    }
    // from the live face as drawn, its eyes open (a frame mid-blink would leave them half shut: the story's blink
    // opens back to where it closed from)
    if (this.face) {
      this.drawLiveFace(0);
      for (const entry of before) entry[1] = [...entry[0].morphTargetInfluences!];
    }
    this.story = { face: new StoryEmotion(this.model, data), data, before };
    return this.story.face;
  }

  /** Back to her live face: the story's goes to its first emotion (NORMAL_TUUJO) over its transition, its flap closes. */
  endStoryFace() {
    if (!this.story || this.storyLeft >= 0) return;
    const { face, data } = this.story;
    face.play(data.Emotions[0].Name);
    this.storyLeft = Math.max(data.TransitionTime, LIP_END_S);
  }

  /**
   * A frame (CampusMember.Update): turn towards wantYaw, blend her gaits towards wantSpeed (linearly, BLEND_S from one
   * gait to another), and keep the walk and the run in step on one count of gait cycles, at the rate of each gait's
   * cycles by its share of the two. Returns how far her feet carry her this frame along her facing (m: each stride's
   * distance per cycle at that rate, by its weight), for the caller to check against walls.
   */
  step(dt: number): number {
    this.clock += dt;
    let d = this.wantYaw - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, TURN_RATE * dt);
    // (the whole turn, not rotation.y alone: her stand rebuilt from a matrix holds a turn past 90° as (π, π − yaw, π))
    this.stand.rotation.set(0, this.yaw, 0);
    const walk = this.walkSpeed, run = this.runSpeed;
    const v = this.wantSpeed;
    // target weights: idle → walk up to the walk's speed, walk → run up to the run's; standing while a talk's motion is
    // on, waits to come on, or fades out (she walks on after it: CampusMember's StoryPose)
    let target = { idle: 1, walk: 0, run: 0 };
    if (v > 0.01 && walk > 0 && !this.acting && !this.pending && !this.fade) {
      if (v <= walk || !this.run || run <= walk) target = { idle: Math.max(0, 1 - v / walk), walk: Math.min(1, v / walk), run: 0 };
      else {
        const f = Math.min(1, (v - walk) / (run - walk));
        target = { idle: 0, walk: 1 - f, run: f };
      }
    }
    // (towards the target along a straight line in weights, at √2 per BLEND_S)
    const w = this.weights;
    const gap = Math.hypot(target.idle - w.idle, target.walk - w.walk, target.run - w.run);
    const k = gap > 0 ? Math.min(1, (Math.SQRT2 * dt) / BLEND_S / gap) : 1;
    for (const g of ["idle", "walk", "run"] as const) w[g] += (target[g] - w[g]) * k;
    this.applyWeights();
    let speed = 0;
    if (this.walk) {
      const share = w.walk + w.run;
      const fw = this.run && share > 1e-4 ? w.walk / share : 1;
      const ws = this.walk.stride, rs = this.run?.stride;
      const rate = (fw * ws.cycles) / ws.length + (rs ? ((1 - fw) * rs.cycles) / rs.length : 0);
      this.cycle += rate * dt;
      this.setStrides();
      speed = rate * (w.walk * perCycle(ws) + (rs ? w.run * perCycle(rs) : 0));
    }
    this.fade?.restore();
    if (this.acting) updateStoryMotion(this.acting, dt);
    else this.mixer.update(dt);
    this.keepOverFeet();
    // (the motion waiting for her to stand starts from the standing pose this frame drew, her costume back at rest)
    if (this.pending && w.idle >= 0.999) {
      const { clips, id, start } = this.pending;
      this.act(clips, id, start);
    }
    if (this.fade && !this.fade.apply(dt)) this.fade = null;
    // (none in a story motion: its travel, if any, is in its pose as the story has it)
    return this.acting ? 0 : speed * dt;
  }

  /** Each stride's clip at the count of gait cycles (CampusMember.SetStrides). */
  private setStrides() {
    if (!this.walk) return;
    this.walkAt = strideAt(this.walk.stride, this.cycle);
    this.walk.action.time = this.walkAt * this.walk.stride.length;
    if (!this.run) return;
    this.runAt = strideAt(this.run.stride, this.cycle);
    this.run.action.time = this.runAt * this.run.stride.length;
  }

  /**
   * Her hips over her as the poses sway them (CampusMember.KeepOverFeet): her costume set back on her stand by where the
   * blended pose put her hips, less standing's hips and the strides' sway at their times, by their weights. The loops
   * walk and run in place but stand out from her; standing alone, or a talk's motion, is left as it is.
   */
  private keepOverFeet() {
    this.model.position.copy(this.modelRest);
    this.model.position.y += this.lift[0];
    const w = this.weights;
    if (this.acting || !this.walk || w.idle >= 0.999) return;
    const h = this.inBody(this.hips);
    if (!h) return;
    let x = h[0] - w.idle * this.idleHips[0], z = h[2] - w.idle * this.idleHips[1];
    const sway: [number, number] = [0, 0];
    if (w.walk > 0) {
      swayAt(this.walk.stride, this.walkAt, sway);
      x -= w.walk * sway[0];
      z -= w.walk * sway[1];
    }
    if (this.run && w.run > 0) {
      swayAt(this.run.stride, this.runAt, sway);
      x -= w.run * sway[0];
      z -= w.run * sway[1];
    }
    // (her costume is a child of her stand: its position is in her body's space)
    this.model.position.set(this.modelRest.x - x, this.modelRest.y + this.lift[0], this.modelRest.z - z);
  }

  /** Her level of detail (lodLevel; the members you meet, never the player): her cloth off past the first, her rig thinned out. */
  setLod(level: number) {
    if (level === this.lod) return;
    // (cloth coming back starts over from her pose: it was left where it was when it stopped)
    if (level === 0) this.cloth?.reset();
    this.lod = level;
  }

  get lodLevel() {
    return this.lod;
  }

  /**
   * After the bones are posed and she's been moved: helper bones, face, cloth, shadow. The face rig's copy of her body
   * every frame (or her face stays behind as she walks), the story's face too (its own clock); far off (setLod) the helper
   * bones and the live face only every 2nd or 4th frame, and no cloth (CampusMember.LateUpdate).
   */
  finish(dt: number) {
    this.frame++;
    const stride = this.lod === 0 ? 1 : this.lod === 1 ? 2 : 4;
    const rigNow = stride === 1 || this.frame % stride === 0;
    if (rigNow) this.subBones?.();
    this.copyFaceBones?.();
    let faceNow = rigNow;
    if (this.story) {
      // (the voice's flap, voiceActive, came before this: StageCanvas's order)
      this.story.face.update(dt);
      if (this.storyLeft >= 0 && (this.storyLeft -= dt) < 0) {
        // (shapes the live rig doesn't draw go back to where the talk found them)
        for (const [m, w] of this.story.before) m.morphTargetInfluences?.splice(0, w.length, ...w);
        [this.story, this.storyLeft] = [null, -1];
        faceNow = true; // (the live face back at once)
      }
    }
    if (faceNow && !this.story) this.drawLiveFace(blinkAt(this.cid, this.clock));
    if (this.lift[0] !== 0) {
      smoothDamp(this.lift, this.liftVel, LIFT_REST, STEP_EASE_S, dt);
      if (Math.abs(this.lift[0]) < 1e-4) this.lift[0] = this.liftVel[0] = 0;
    }
    this.model.position.y = this.modelRest.y + this.lift[0];
    this.stand.updateMatrixWorld(true);
    if (this.lod === 0) this.cloth?.update(dt);
    if (this.hips) {
      const p = this.hips.getWorldPosition(new THREE.Vector3());
      this.shadow.position.set(p.x, this.stand.position.y + 0.02, p.z);
    }
  }

  /** The live rig's face: her expression, the mouth at rest, the blink's weight. */
  private drawLiveFace(blink: number) {
    if (!this.face) return;
    const e = this.faceJson?.expressions.find((x) => x.key === (this.expression ?? "expression_normal") && x.enable);
    const index = e?.index ?? 0;
    this.face.apply({ next: index, last: index, w: 1 }, REST_MOUTH, blink);
  }

  /** Walk her to (x, y, z): a step up or down to `y` eases in her drawn height (STEP_EASE_S) instead of jumping. */
  moveTo(x: number, y: number, z: number) {
    this.lift[0] = THREE.MathUtils.clamp(this.lift[0] + this.stand.position.y - y, -STEP_DOWN, STEP_DOWN);
    this.stand.position.set(x, y, z);
    this.model.position.y = this.modelRest.y + this.lift[0]; // (drawn where she was till finish eases it)
  }

  /** Set her down somewhere new (her cloth settles from rest there; no step to ease). */
  placeAt(p: THREE.Vector3, yaw: number) {
    this.lift[0] = this.liftVel[0] = 0;
    this.model.position.y = this.modelRest.y;
    this.stand.position.copy(p);
    this.yaw = this.wantYaw = yaw;
    this.stand.rotation.set(0, yaw, 0);
    this.stand.updateMatrixWorld(true);
    this.cloth?.reset();
  }
  /**
   * Carried with the world through a rigid move of it (`turn` rad about the vertical, as rotation.y turns, then `move`):
   * a seamless doorway's change of space, which puts the room she walks into at the origin. Everything about her goes on
   * as it was: her cloth (CostumeCloth.rebase), the turn she's making, a step's ease.
   */
  rebase(turn: number, move: THREE.Vector3) {
    const rot = new THREE.Quaternion().setFromAxisAngle(_up, turn);
    this.stand.position.applyQuaternion(rot).add(move);
    this.yaw += turn;
    this.wantYaw += turn;
    this.stand.rotation.set(0, this.yaw, 0);
    this.stand.updateMatrixWorld(true);
    this.cloth?.rebase(rot, move);
  }
  /** Moved a little and turned at once (a talk's story camera stepping her to her place): her cloth follows as it would a step. */
  standAt(p: THREE.Vector3, yaw: number) {
    this.stand.position.copy(p);
    this.yaw = this.wantYaw = yaw;
    this.stand.rotation.set(0, yaw, 0);
  }


  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
    this.stand.removeFromParent();
    this.shadow.removeFromParent();
    this.shadow.geometry.dispose();
    (this.shadow.material as THREE.MeshBasicMaterial).map?.dispose();
    (this.shadow.material as THREE.Material).dispose();
    this.free();
  }
}
