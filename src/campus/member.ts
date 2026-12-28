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
import { RUN, WALK, makeGait, type Gait } from "./gait";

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
/** How fast she blends between standing, walking and running (s to go most of the way). */
const BLEND_S = 0.18;
/** How fast she turns to face where she's going (rad/s). */
const TURN_RATE = 10;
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
  private walk: { action: THREE.AnimationAction; gait: Gait } | null = null;
  private run: { action: THREE.AnimationAction; gait: Gait } | null = null;
  private weights = { idle: 1, walk: 0, run: 0 };
  private hips: THREE.Object3D | null = null;
  private bones: THREE.Object3D[] = [];
  /** A talk's story motion (storyMotion.ts plays it on her mixer), or null: her gaits. */
  private acting: MotionHost | null = null;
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
    this.model.visible = false; // until her standing motion is on
    this.stand.add(model);
  }

  /** Build her (a worn key: an outfit costume id). null if the costume couldn't be built. */
  static async build(kit: CostumeKit, key: string): Promise<CampusMember | null> {
    const av = await kit.avatar(key);
    const built = await kit.buildModel(key, av, "campus", "#ffffff", await kit.bodyScale(key, av));
    if (!built) return null;
    kit.applyLook(built.looks, false);
    const faces = new Set<THREE.Material>(built.slots.filter((x) => x.category === 0).flatMap((x) => x.materials));
    shadeMaterials(built.model, lightPreset(DEFAULT_LIGHT).shading, faces);
    return new CampusMember(key, built.model, built, () => {
      built.cloth?.dispose();
      kit.freeParts([built.model], built.looks);
    });
  }

  /** Her clips of a story motion, retargeted to her body. */
  private async clips(id: string, all = false): Promise<THREE.AnimationClip[] | null> {
    const m = await loadMotion(id);
    if (!m) return null;
    return retargetMotionClips(m.scene, all ? m.clips : storyMotionClipList(m.clips, id), this.model);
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
    this.applyWeights();
    this.mixer.update(0);
    this.model.visible = true;
    this.cloth?.reset();
    return true;
  }

  /** Load her walk and run (gait.ts). */
  async loadGaits(): Promise<void> {
    const make = async (spec: typeof WALK) => {
      const clips = await this.clips(spec.motion, true);
      const gait = clips ? makeGait(clips, spec) : null;
      if (!gait) return null;
      const action = this.mixer.clipAction(gait.clip);
      action.play();
      action.setEffectiveWeight(0);
      return { action, gait };
    };
    [this.walk, this.run] = await Promise.all([make(WALK), make(RUN)]);
  }

  get walkSpeed() {
    return this.walk?.gait.speed ?? 0;
  }
  get runSpeed() {
    return this.run?.gait.speed ?? 0;
  }

  /** Where she is on the ground. */
  get position() {
    return this.stand.position;
  }

  /** Her head's height over her feet now (m), for the camera to look at. */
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

  /** Whether she's in a talk's story motion. */
  get inAct(): boolean {
    return this.acting !== null;
  }

  /**
   * Play a talk line's story motion as playStoryMotion plays a script's: the first one fades in from her stand (or
   * stride) over the story's switch blend (unless it cuts in: 即時再生), the rest blend as storyMotion.ts blends them.
   */
  act(clips: THREE.AnimationClip[], id: string, start: StoryMotionStart) {
    if (!this.acting) {
      if (start.blend) this.freeze();
      this.acting = { mixer: this.mixer };
      this.applyWeights();
      playStoryMotion(this.acting, clips, id, { ...start, blend: false }); // (under the fade)
    } else playStoryMotion(this.acting, clips, id, start);
  }

  /** The talk's over: back to her gaits (standing, or walking off) over the switch blend; its motions go. */
  endAct() {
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
   * A frame: turn towards wantYaw, blend her gaits to wantSpeed and play them at the pace that keeps her feet on the
   * ground (each gait's own speed: between walk and run both play, their times matched as a share of each stride).
   * Returns how far she moves this frame along her facing (m), for the caller to check against walls.
   */
  step(dt: number): number {
    this.clock += dt;
    let d = this.wantYaw - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, TURN_RATE * dt);
    this.stand.rotation.y = this.yaw;
    const walk = this.walkSpeed, run = this.runSpeed;
    const v = this.wantSpeed;
    // target weights: idle → walk up to the walk's speed, walk → run up to the run's
    let target = { idle: 1, walk: 0, run: 0 };
    if (v > 0.01 && walk > 0) {
      if (v <= walk || !this.run) target = { idle: Math.max(0, 1 - v / walk), walk: Math.min(1, v / walk), run: 0 };
      else {
        const f = Math.min(1, (v - walk) / (run - walk));
        target = { idle: 0, walk: 1 - f, run: f };
      }
    }
    const k = 1 - Math.exp(-dt / BLEND_S * 3);
    for (const g of ["idle", "walk", "run"] as const) this.weights[g] += (target[g] - this.weights[g]) * k;
    this.applyWeights();
    // stride pace: the blend of the two gaits' cycle rates, so walk and run stay in step
    if (this.walk && this.run) {
      const share = this.weights.walk + this.weights.run;
      const fw = share > 0 ? this.weights.walk / share : 1;
      const rate = fw / this.walk.gait.clip.duration + (1 - fw) / this.run.gait.clip.duration;
      const phase = ((this.walk.action.time / this.walk.gait.clip.duration) + rate * dt) % 1;
      this.walk.action.time = phase * this.walk.gait.clip.duration;
      this.run.action.time = phase * this.run.gait.clip.duration;
      this.walk.action.timeScale = this.run.action.timeScale = 0; // their times are set here
    }
    this.fade?.restore();
    if (this.acting) updateStoryMotion(this.acting, dt);
    else this.mixer.update(dt);
    if (this.fade && !this.fade.apply(dt)) this.fade = null;
    // the speed her feet carry her at, from the gaits' own speeds and their weights (none in a story motion)
    return this.acting ? 0 : (this.weights.walk * walk + this.weights.run * run) * dt;
  }

  /** After the bones are posed and she's been moved: helper bones, face, cloth, shadow. */
  finish(dt: number) {
    this.subBones?.();
    this.copyFaceBones?.();
    if (this.story) {
      // (the voice's flap, voiceActive, came before this: StageCanvas's order)
      this.story.face.update(dt);
      if (this.storyLeft >= 0 && (this.storyLeft -= dt) < 0) {
        // (shapes the live rig doesn't draw go back to where the talk found them)
        for (const [m, w] of this.story.before) m.morphTargetInfluences?.splice(0, w.length, ...w);
        [this.story, this.storyLeft] = [null, -1];
      }
    }
    if (!this.story) this.drawLiveFace(blinkAt(this.cid, this.clock));
    this.stand.updateMatrixWorld(true);
    this.cloth?.update(dt);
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

  /** Set her down somewhere new (her cloth settles from rest there). */
  placeAt(p: THREE.Vector3, yaw: number) {
    this.stand.position.copy(p);
    this.yaw = this.wantYaw = yaw;
    this.stand.rotation.y = yaw;
    this.stand.updateMatrixWorld(true);
    this.cloth?.reset();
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
