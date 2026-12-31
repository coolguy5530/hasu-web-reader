import * as THREE from "three";
import { AudioMixer } from "../../../AudioMixerSingleton";
import { applyLight, DEFAULT_LIGHT } from "../../../characters/lightPresets";
import { setToonLighting, setUnityWorldMirror } from "../../../engine/gameToonMaterial";
import { pickStoryMotionClips, type StoryMotionStart } from "../../../engine/storyMotion";
import { STORY_AMBIENT_PROBE } from "../../../engine/storyPropLighting";
import { useLiveLighting } from "../../../live/memberToon";
import { assetUrl } from "../../../remoteAssets";
import type { CharacterItemState } from "../../../types/scenario";
import { CampusMember } from "../../member";
import { campusCostume } from "../../npcs";
import { BOXES, BoxRound, CLEAR_BONUS, rank, type BoxPhase } from "../boxRules";
import { CampusMinigame, loadStoryScene, registerMinigame } from "../frame";
import { placeAsStory, saveBest, storyPosition, storyYaw, type MinigameKeys } from "../frameParts";
import { GAP, HudStore, Watched, key, number, words } from "../hud/hudStore";
import { clockSeed } from "../numbers";
import { StoryProps, attachItem } from "../storyProps";
import { boxView, CARRY_BY, CARRY_TIME, NEXT_AT, STACK_AT, STAND_AT, STAND_YAW, bearingDeg, fits, VIEW_ASPECT, VIEW_FOV, type Vec3 } from "./boxParts";

/**
 * Carrying boxes into Kaho's room (hasu-campus M10b, #38; a port of the Unity walk's BoxParty.cs): a place of its own,
 * built from the scene where Sayaka and Rurino bring Kaho's boxes up to her room (104-ep1-part17; storyScene.ts reads
 * it): her room ppadv202_kahoroom with its desk and chair, the boxes already stacked in it and her notes, where the
 * scene shows them; Sayaka and Rurino by the door holding boxes as they come in (mot_00_04490, ppadv320 on the hand at
 * the scene's offsets).
 *
 * She lifts each box (mot_00_02160, the box in her hands where the story's load is taken up, 2.0 s in, with its sound),
 * holds it (04490) while a marker sweeps over the stack she faces, and sets it down (02161, landing where the story's
 * load is put down, 2.5 s in, with its sound): single boxes (ppadv320) on her left stack, doubles (ppadv365, as Sayaka
 * carries one in 104-ep3-part8, at the same scale) on her right. The rules are BoxRound's (borrowed:
 * docs/data-not-from-the-dump.md). Where she stands, the two stacks and the next box on the floor are the Unity walk's
 * (composed: boxParts.ts), and so are the box held in her hands and her arms on its sides, and a stack full to the
 * ceiling sliding further into the room as a fresh one starts. The camera is ours (boxParts.ts boxView; hasu-campus
 * #205: the Unity walk's, behind her, lost the marker behind her body). Space lifts and sets down, A/D picks the stack
 * on that side of the screen, Esc goes back to the dorm.
 */

export const PLACE_ID = "boxes";
const SLUG = "104-ep1-part17";
const SAYAKA = "さやか", RURINO = "瑠璃乃", KOZUE = "梢";
const ROOM = "ppadv202_kahoroom";
/** The turn Sayaka and Rurino come into her room with their boxes. */
const HELPERS_TURN = 9;
const LIFT = "mot_00_02160", PUT = "mot_00_02161", HOLD_BOX = "mot_00_04490";
/** Her standing between boxes: the walk's own standing motion (CampusStage gives her it), as Unity's EndAct went back to. */
const STAND = "mot_00_00010";
export const SINGLE = "ppadv320_cardboard", DOUBLE = "ppadv365_cardboard_doble";
const LIFT_SOUND = "se_adv_materials_lift_0001", PUT_SOUND = "se_adv_materials_put_0002";
/**
 * Where the lift takes the load up and the put lays it down (s into each), from the scenes that use them: Kozue's lift
 * in 103-ep1-part2's turn 35, and her put in 104-ep4-part1's first turn's lead-in; and the scene where Sayaka carries a
 * double box in, for its model.
 */
const LIFT_SCENE = "103-ep1-part2", PUT_SCENE = "104-ep4-part1", DOUBLE_SCENE = "104-ep3-part8";
const LIFT_TURN = 35, PUT_TURN = 0;
/**
 * Her box in her hands (holdInHands): her hands this far above its bottom (m), and her body this far in front of the
 * bones it keeps clear of (her spine to her head: her clothes and chest, with a little air).
 */
const HANDS_ABOVE_BOTTOM = 0.06, BODY_DEPTH = 0.15;
/**
 * Her hands on her box's sides (toTheSide): the innermost of her hand this far out from each side (m), and her wrist
 * this far in from its back edge (just behind it: with her arms near straight to a box held out from her chest, a wrist
 * further along the side brought her forearm in through its back corner).
 */
const HAND_GAP = 0.01, GRIP_IN = -0.01;
/** How long her arms take to go back to her motion's as she lets her box go (s). */
const ARM_BLEND = 0.2;
/** The bones her box keeps clear of: her body from her knees to her head (she squats to lift and set down). */
const HOLD_CLEAR_OF = ["LeftLowerLeg", "RightLowerLeg", "LeftUpperLeg", "RightUpperLeg", "Hips", "Spine", "Chest", "UpperChest", "Neck", "Head"];
/** How fast her box moves out or back from her body as her pose changes (m/s), so it doesn't jump. */
const PUSH_RATE = 1.2;
/** How fast she turns to the stack she's picked (°/s), and the camera after it (m/s). */
const TURN_RATE = 200, VIEW_RATE = 1.5;
const MARKER_COLOUR = new THREE.Color().setRGB(0.4, 1, 0.55, THREE.SRGBColorSpace);
const BEST_KEY = "campus.boxes.best";
/** Its one-time tip's id. */
const TIP_CENTRE = "boxes.centre";
/** A seed for the boxes (a test's), else the clock's. */
export let fixedSeed: number | null = null;
export const setFixedSeed = (s: number | null) => (fixedSeed = s);

const se = (id: string) => assetUrl(`/assets/sound/effects/${id}.webm`);
const AMBIENT = [0, 1, 2].map((c) => STORY_AMBIENT_PROBE[c * 9] - STORY_AMBIENT_PROBE[c * 9 + 6]) as [number, number, number];
const deltaAngle = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;
const moveTowardsAngle = (from: number, to: number, step: number) => {
  const d = deltaAngle(from, to);
  return Math.abs(d) <= step ? to : from + Math.sign(d) * step;
};
const moveTowards = (from: number, to: number, step: number) => (Math.abs(to - from) <= step ? to : from + Math.sign(to - from) * step);
/**
 * A point in a box group's own frame, from the Unity walk's: the models are exported with x mirrored, so a group
 * placed as the story places one (placeAsStory) has the story's x the other way (frameParts.ts).
 */
const local = (x: number, y: number, z: number) => new THREE.Vector3(-x, y, z);

/** A box kind at the scene's scale: its size across (x), up (y) and deep (z), its bottom below its pivot, its middle. */
interface BoxSize {
  size: THREE.Vector3;
  bottom: number;
  middle: THREE.Vector3;
}

/** What the boxes' own HUD parts show (BoxHud.tsx): the box in hand and its stack, the lives, each stack's wobble; null over the result. */
export interface BoxView {
  doubled: boolean;
  /** The stack it goes on, as the screen has it. */
  side: "Left" | "Right";
  lives: number;
  /** The wobble bars, left to right on the screen (0-1). */
  wobble: [number, number];
}

const v3 = () => new THREE.Vector3();
const tmp = { a: v3(), b: v3(), c: v3(), d: v3(), q: new THREE.Quaternion(), q2: new THREE.Quaternion() };

export class BoxParty extends CampusMinigame {
  round: BoxRound | null = null;
  readonly hud = new HudStore();
  readonly view = new Watched<BoxView | null>(null);
  /** (its camera's framed for a phone held upright: both stacks and the marker's sweep in a 3:4 picture) */
  override readonly minAspect = VIEW_ASPECT;
  /** The boxes standing on each stack, bottom first. */
  readonly stacks: THREE.Object3D[][] = [[], []];
  /** The box in her hands, or null. */
  inHand: THREE.Object3D | null = null;
  private props!: StoryProps;
  private items!: { single: CharacterItemState; double: CharacterItemState };
  private scale: Vec3 = [0.65, 0.65, 0.65];
  private sizes = new Map<string, BoxSize>();
  private stackRoots: THREE.Group[] = [];
  private marker!: THREE.Mesh;
  private nextBox: THREE.Object3D | null = null;
  private helpers: CampusMember[] = [];
  private falling: { box: THREE.Object3D; kind: string; gone: number }[] = [];
  private carrying: { group: THREE.Group; stack: number; t: number }[] = [];
  private liftAt = 2;
  private putAt = 2.5;
  private liftTime = 4.6;
  private light: { rotation: Vec3; colour: Vec3 } = { rotation: [0, 0, 0], colour: [1, 1, 1] };
  private phaseWas: BoxPhase = "Result";
  private gradedWas = 0;
  private boxWas = -1;
  private carriedWas = 0;
  private carriedKind = SINGLE;
  private lifted = false;
  /** Her facing in Unity's frame (°). */
  private yaw = STAND_YAW;
  /** Bumped by each act asked for: a motion that loads after a later one was asked for is dropped. */
  private acts = new Map<CampusMember, number>();
  /** Where the camera looks from and at (Unity's frame), eased after boxView's. */
  private eye: Vec3 | null = null;
  private aim: Vec3 = [0, 0, 0];
  /** Which screen side each stack is on, from the camera: -1 left, 1 right. */
  private screenSide: [number, number] = [-1, 1];
  /** How far in front of her hands her box is held (m; holdInHands), or null to place it at once. */
  private push: number | null = null;
  /** Her box as last held (its middle, turn and half size), for her arms on it (toTheSide). */
  private held = { centre: v3(), turn: new THREE.Quaternion(), half: v3() };
  /** How far her arms are bent onto her box (0 her motion's, 1 on it: on at once, back over ARM_BLEND s). */
  private arms = 0;
  private bones: Record<string, THREE.Object3D | null> | null = null;
  private wobbleClock = 0;

  get running() {
    return this.round !== null;
  }

  protected async build(): Promise<boolean> {
    const [scene, liftScene, putScene, doubleScene] = await Promise.all([SLUG, LIFT_SCENE, PUT_SCENE, DOUBLE_SCENE].map(loadStoryScene));
    if (!scene) return false;
    const set = scene.props(0, 999);
    const carried = scene.itemOf(SAYAKA, "cardboard_sa");
    const double = doubleScene?.itemOf(SAYAKA, "cardboard_sa");
    if (!set.length || !carried || carried.id !== SINGLE || double?.id !== DOUBLE) {
      console.warn(`[campus] ${SLUG} doesn't have the boxes' staging`);
      return false;
    }
    this.items = { single: carried, double };
    this.scale = carried.scale;
    // where each motion takes up and lays down its load, from the story's own cues (2.0 s and 2.5 s; both cues or neither)
    const gap = (sound: number | null | undefined, motion: number | null | undefined, or: number) => (sound != null && motion != null ? sound - motion : or);
    this.liftAt = gap(liftScene?.soundAt(LIFT_TURN, LIFT_SOUND), liftScene?.motionAt(LIFT_TURN, KOZUE, LIFT), 2);
    this.putAt = gap(putScene?.soundAt(PUT_TURN, PUT_SOUND, true), putScene?.motionAt(PUT_TURN, KOZUE, PUT, true), 2.5);
    // (Sayaka and Rurino come in at turn 9, where the scene shows her room again a little further forward: their places
    // taken into turn 0's room, which is the one built)
    const roomAt = (turn: number) => scene.props(turn, 999).find((p) => p.id === ROOM)?.position ?? [0, 0, 0];
    const [r0, r9] = [roomAt(0), roomAt(HELPERS_TURN)];
    const shift = [r0[0] - r9[0], r0[1] - r9[1], r0[2] - r9[2]];
    const helperAt = ([[SAYAKA, 1032, "cardboard_sa"], [RURINO, 1033, "cardboard_ru"]] as const)
      .map(([name, cid, item]) => ({ cid, at: scene.placeOf(name, HELPERS_TURN, 99), item: scene.itemOf(name, item) }));

    this.props = new StoryProps(this.host.loader);
    const host = this.host;
    const [placed, boxes, clips] = await Promise.all([
      Promise.all(set.map(async (p) => {
        const copy = await this.props.copy(p);
        if (copy) placeAsStory(copy, p);
        return copy;
      })),
      Promise.all([this.props.load(this.items.single), this.props.load(this.items.double)]),
      // (her motions loaded and retargeted once, kept for the round: talkMotion holds them until the game's over)
      Promise.all([LIFT, PUT, HOLD_BOX, STAND].map((m) => host.player.talkMotion(m))),
    ]);
    for (const p of placed) if (p) this.scene.add(p);
    if (boxes.some((b) => !b)) {
      console.warn("[campus] the boxes didn't load");
      return false;
    }
    if (clips.some((c) => !c)) {
      console.warn("[campus] the boxes' motions didn't load");
      return false;
    }
    this.liftTime = pickStoryMotionClips(clips[0]!, LIFT).action?.duration || 4.6;
    for (const id of [LIFT_SOUND, PUT_SOUND]) void fetch(se(id), { cache: "force-cache" }).catch(() => {});
    const l = scene.lightAt(0, 999);
    this.light = { rotation: l?.rotation ?? [20, 0, 0], colour: l?.color ?? [1, 1, 1] };
    for (const kind of [SINGLE, DOUBLE]) this.sizes.set(kind, await this.measure(kind));
    for (let i = 0; i < 2; i++) {
      const root = new THREE.Group();
      root.name = `Stack ${i}`;
      placeAsStory(root, { position: STACK_AT[i], rotation: [0, 0, 0], scale: [1, 1, 1] });
      this.scene.add(root);
      this.stackRoots.push(root);
    }
    this.marker = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: MARKER_COLOUR }));
    this.marker.name = "Marker";
    this.marker.visible = false;
    this.scene.add(this.marker);

    // Sayaka and Rurino by the door with boxes, as they come in (whoever you aren't)
    for (const { cid, at, item } of helperAt) {
      if (cid === host.player.cid || !at || !item) continue;
      const m = await CampusMember.build(host.kit, campusCostume(cid));
      if (!m) continue;
      if (!(await m.setIdle(HOLD_BOX))) {
        m.dispose();
        continue;
      }
      m.placeAt(storyPosition([at.position[0] + shift[0], at.position[1] + shift[1], at.position[2] + shift[2]]), storyYaw(at.rotation));
      const box = await this.props.copy(item);
      if (box) attachItem(m, box, item);
      this.scene.add(m.stand, m.shadow);
      this.helpers.push(m);
    }
    return true;
  }

  /**
   * A box kind at the scene's scale, in its own frame: its size, its bottom below its pivot and its middle, from its
   * meshes' bounds (the scene's first box stands 0.2 m up: the pivot isn't the bottom).
   */
  private async measure(kind: string): Promise<BoxSize> {
    const box = (await this.props.copy(this.item(kind)))!;
    box.scale.set(...this.scale);
    box.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(box, true);
    if (b.isEmpty()) return { size: new THREE.Vector3(0.4, 0.3, 0.4), bottom: 0, middle: new THREE.Vector3(0, 0.15, 0) };
    const size = b.getSize(v3());
    console.info(`[campus] ${kind}: ${size.toArray().map((n) => n.toFixed(2)).join(" × ")} m, bottom ${(-b.min.y).toFixed(2)} m below its pivot`);
    return { size, bottom: -b.min.y, middle: b.getCenter(v3()) };
  }

  private item(kind: string) {
    return kind === DOUBLE ? this.items.double : this.items.single;
  }

  /** A box of a kind, at the scene's scale (in its own frame till it's placed). */
  private async newBox(kind: string): Promise<THREE.Object3D | null> {
    const box = await this.props.copy(this.item(kind));
    if (!box) return null;
    box.name = kind;
    box.scale.set(...this.scale);
    return box;
  }

  /** A box kind's size at the scene's scale (across, up, deep). */
  boxSize(kind: string) {
    return this.sizes.get(kind)!.size;
  }

  begin() {
    // the story's world: z flipped (the toon shaders' light goes through it), the story's light
    setUnityWorldMirror("z");
    this.scene.background = new THREE.Color("#000");
    this.camera.fov = VIEW_FOV;
    this.camera.updateProjectionMatrix();
    const p = this.host.player;
    p.wantSpeed = 0;
    p.placeAt(storyPosition(STAND_AT), storyYaw([0, STAND_YAW, 0]));
    this.yaw = STAND_YAW;
    this.bones = this.findBones();
    this.newRound();
  }

  /** Her humanoid bones the hold needs, from her costume's avatar (as CampusMember finds her feet). */
  private findBones(): Record<string, THREE.Object3D | null> {
    const p = this.host.player;
    const out: Record<string, THREE.Object3D | null> = {};
    const names = [...HOLD_CLEAR_OF, "LeftUpperArm", "LeftLowerArm", "LeftHand", "RightUpperArm", "RightLowerArm", "RightHand"];
    for (const n of names) out[n] = p.humanBone(n);
    return out;
  }

  /** Again (Space, Enter or the result's button): a new round. */
  again = () => {
    if (this.round?.phase === "Result") this.newRound();
  };

  private newRound() {
    for (const s of this.stacks) {
      for (const b of s) b.removeFromParent();
      s.length = 0;
    }
    for (const c of this.carrying) c.group.removeFromParent();
    this.carrying = [];
    this.round = new BoxRound(Math.min(this.liftAt + 0.4, this.liftTime), this.putAt, fixedSeed ?? clockSeed(),
      fits(this.boxSize(SINGLE).y), fits(this.boxSize(DOUBLE).y));
    this.carriedWas = 0;
    this.hud.hideResult();
    this.phaseWas = "Result";
    this.gradedWas = 0;
    this.boxWas = -1;
    this.onReady();
  }

  update(dt: number, keys: MinigameKeys | null) {
    const r = this.round;
    if (!r) return;
    this.hud.tick(dt);
    for (const h of this.helpers) {
      h.wantSpeed = 0;
      h.step(dt);
      h.finish(dt);
    }
    this.updateFalling(dt);
    this.updateCarrying(dt);
    this.updateWobble(dt);
    this.holdBox(dt);
    this.placeCamera(dt);
    // (the round waits while a menu has the keys)
    if (!keys) return;
    if (r.phase === "Result") {
      if (keys.down("Space", "Enter")) this.newRound();
      return;
    }
    // A/D: the stack on that side of the screen
    const t = keys.turn();
    const turn = t === 0 ? 0 : this.screenSide[1] === t ? 1 : -1;
    r.update(dt, keys.down("Space"), turn);
    this.show(dt);
  }

  private show(dt: number) {
    const r = this.round!;
    if (r.graded !== this.gradedWas) {
      this.gradedWas = r.graded;
      this.onGraded();
    }
    if (r.phase === "Ready" && r.boxIndex !== this.boxWas) this.onReady();
    if (r.phase !== this.phaseWas) {
      if (r.phase === "Lifting") this.act(this.host.player, LIFT);
      else if (r.phase === "Aiming") this.onAim();
      else if (r.phase === "Placing") this.act(this.host.player, PUT);
      else if (r.phase === "Result") this.onResult();
      this.phaseWas = r.phase;
    }
    if (!this.lifted && (r.phase === "Lifting" ? r.phaseTime >= this.liftAt : r.phase === "Aiming" || r.phase === "Placing")) this.takeUp();
    // she faces the stack she's picked (straight ahead between them while she lifts)
    const aiming = r.phase === "Aiming" || r.phase === "Placing";
    this.yaw = moveTowardsAngle(this.yaw, aiming ? bearingDeg(STAND_AT, STACK_AT[r.stack]) : STAND_YAW, TURN_RATE * dt);
    const p = this.host.player;
    p.yaw = p.wantYaw = storyYaw([0, this.yaw, 0]);
    if (r.phase === "Aiming") this.placeMarker(r.stack, r.marker);
    else this.marker.visible = false;
    if (r.phase === "Result") return;
    const side = (s: number) => (this.screenSide[s] < 0 ? "Left" : "Right");
    const left = this.screenSide[0] < 0 ? 0 : 1;
    const w = (s: number) => Math.round(Math.min(1, r.wobble[s] / 100) * 100) / 100;
    this.view.set({ doubled: r.doubled, side: side(r.doubled ? 1 : 0), lives: r.lives, wobble: [w(left), w(1 - left)] });
    if (r.phase === "Ready") this.hud.hint(key("Space"), words("Lift"));
    else if (r.phase === "Aiming") this.hud.hint(key("A"), key("D"), words("Stack"), GAP, key("Space"), words("Set down"));
    else this.hud.hint();
    this.hud.score(r.score, r.perfectRun);
    this.hud.counter(`BOX ${Math.min(r.boxIndex + 1, BOXES)} / ${BOXES}`);
  }

  private get kind() {
    return this.round!.doubled ? DOUBLE : SINGLE;
  }

  /**
   * Where on a stack a box of a kind goes, `offset` of its width off the middle, in the stack's own frame (it sways): on
   * its top, as many boxes up as stand on it, its pivot its bottom's height above that.
   */
  private onStack(s: number, kind: string, offset: number) {
    const k = this.sizes.get(kind)!;
    return local(offset * k.size.x, this.stacks[s].length * this.boxSize(s === 0 ? SINGLE : DOUBLE).y + k.bottom, 0);
  }

  /** The top of a stack: how high its next box's bottom is over the floor (m). */
  private topOf(s: number) {
    return this.stacks[s].length * this.boxSize(s === 0 ? SINGLE : DOUBLE).y;
  }

  private placeMarker(s: number, offset: number) {
    const k = this.sizes.get(this.kind)!;
    const m = this.marker;
    if (m.parent !== this.stackRoots[s]) this.stackRoots[s].add(m);
    m.visible = true;
    m.position.copy(this.onStack(s, this.kind, offset)).y -= k.bottom - 0.01;
    m.scale.set(k.size.x, 0.02, k.size.z);
  }

  private onReady() {
    const r = this.round!;
    this.boxWas = r.boxIndex;
    this.lifted = false;
    this.rest();
    this.inHand?.removeFromParent();
    this.inHand = null;
    this.nextBox?.removeFromParent();
    this.nextBox = null;
    const kind = this.kind, index = r.boxIndex;
    void this.newBox(kind).then((box) => {
      if (!box || !this.running || this.round!.boxIndex !== index || this.lifted) return;
      const k = this.sizes.get(kind)!;
      placeAsStory(box, { position: [NEXT_AT[0], NEXT_AT[1] + k.bottom, NEXT_AT[2]], rotation: [0, 0, 0], scale: this.scale });
      box.name = "Next box";
      this.scene.add(box);
      this.nextBox = box;
    });
  }

  /** The box off the floor and into her hands (where the lift takes its load up, or late if a frame skipped it). */
  private takeUp() {
    this.lifted = true;
    if (this.nextBox) this.nextBox.visible = false;
    this.carriedKind = this.kind;
    const index = this.round!.boxIndex;
    void this.newBox(this.carriedKind).then((box) => {
      if (!box || !this.running || this.round!.boxIndex !== index || this.inHand) return;
      this.scene.add(box);
      this.inHand = box;
      this.push = null; // (where it starts, at once; holdBox holds it from her next pose)
    });
    AudioMixer.playOneShotSe(LIFT_SOUND, se(LIFT_SOUND));
  }

  private onAim() {
    this.act(this.host.player, HOLD_BOX);
    this.hud.tip(TIP_CENTRE, "Set it down on the centre");
  }

  private onGraded() {
    const r = this.round!;
    const g = r.lastGrade!;
    const s = r.lastStack;
    const kind = this.carriedKind;
    this.inHand?.removeFromParent();
    this.inHand = null;
    AudioMixer.playOneShotSe(PUT_SOUND, se(PUT_SOUND));
    const kept = g === "Perfect" || g === "Good";
    // where it lands: on the stack it was set down on, as far off its middle as the marker was (a box set on the wrong
    // stack lands there before it falls); a carry-in after it takes the stack it completed
    const at = this.onStack(s, kind, r.placedAt);
    const root = this.stackRoots[s];
    const slot: { box: THREE.Object3D | null } = { box: null };
    if (kept) this.stacks[s].push(this.placeholder(root, at, slot));
    if (r.carried !== this.carriedWas) {
      this.carriedWas = r.carried;
      this.carryIn(s);
    }
    void this.newBox(kind).then((box) => {
      if (!box || !this.running) return;
      if (kept) {
        const holder = slot.box!;
        box.position.set(0, 0, 0);
        holder.add(box);
        return;
      }
      box.position.copy(at);
      root.add(box);
      root.updateMatrixWorld(true);
      this.scene.attach(box);
      this.falling.push({ box, kind, gone: -1 });
    });
    if (g === "Perfect") this.hud.judge("perfect", r.lastPoints);
    else if (g === "Good") this.hud.judge("good", r.lastPoints);
    else this.hud.judge("miss", 0, g === "WrongStack" ? "Wrong stack" : g === "Collapse" ? "Stack toppled" : "Fell off");
  }

  /** A box's place on a stack, there at once (its model goes in when it's copied), so the stack's count is right. */
  private placeholder(root: THREE.Group, at: THREE.Vector3, slot: { box: THREE.Object3D | null }) {
    const g = new THREE.Group();
    g.name = "Box";
    g.position.copy(at);
    root.add(g);
    slot.box = g;
    return g;
  }

  /** A box that missed or toppled tips over the side and drops to the floor, then goes. */
  private updateFalling(dt: number) {
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const f = this.falling[i];
      const floor = STAND_AT[1] + this.sizes.get(f.kind)!.bottom;
      const b = f.box;
      if (f.gone < 0 && b.position.y > floor + 0.01) {
        const right = tmp.a.set(1, 0, 0).applyQuaternion(b.quaternion);
        b.position.y = Math.max(floor, b.position.y - 3 * dt);
        b.position.addScaledVector(right, 0.6 * dt);
        b.rotateZ(THREE.MathUtils.degToRad(-160 * dt));
      } else if (f.gone < 0) f.gone = 1.5;
      else if ((f.gone -= dt) <= 0) {
        b.removeFromParent();
        this.falling.splice(i, 1);
      }
    }
  }

  /** A stack full to the ceiling goes further into the room (composed): its boxes slide in together (CARRY_BY) and go. */
  private carryIn(s: number) {
    const group = new THREE.Group();
    group.name = `Carried in (${s})`;
    placeAsStory(group, { position: STACK_AT[s], rotation: [0, 0, 0], scale: [1, 1, 1] });
    this.scene.add(group);
    for (const b of this.stacks[s]) group.attach(b);
    this.stacks[s].length = 0;
    this.carrying.push({ group, stack: s, t: 0 });
  }

  private updateCarrying(dt: number) {
    for (let i = this.carrying.length - 1; i >= 0; i--) {
      const c = this.carrying[i];
      c.t += dt;
      const by = CARRY_BY[c.stack];
      c.group.position.add(storyPosition(by, tmp.a).multiplyScalar(dt / CARRY_TIME));
      if (c.t >= CARRY_TIME) {
        c.group.removeFromParent();
        this.carrying.splice(i, 1);
      }
    }
  }

  /** Each stack sways about its foot by its wobble: up to 4° at 100%. */
  private updateWobble(dt: number) {
    const r = this.round!;
    this.wobbleClock += dt;
    for (let i = 0; i < 2; i++) {
      const a = (r.wobble[i] / 100) * 4 * Math.sin(this.wobbleClock * 2 * Math.PI * 0.7 + i * 1.3);
      this.stackRoots[i].rotation.set(0, Math.PI, THREE.MathUtils.degToRad(-a), "YXZ");
    }
  }

  /**
   * The camera (boxView): in front of her, over the stacks, eased towards the stack she's picked and up with its top.
   * The story's light turns with it, as the scene's cameras carry theirs (the light's rotation is from the camera's side):
   * the Unity walk turned it with its camera behind her, so any camera keeps her face lit.
   */
  private placeCamera(dt: number) {
    const r = this.round!;
    const s = r.phase === "Aiming" || r.phase === "Placing" ? r.stack : r.doubled ? 1 : 0;
    const want = boxView(s, [this.topOf(0), this.topOf(1)]);
    if (!this.eye) {
      this.eye = [...want.eye];
      this.aim = [...want.at];
    } else {
      const step = VIEW_RATE * dt;
      for (let i = 0; i < 3; i++) {
        this.eye[i] = moveTowards(this.eye[i], want.eye[i], step);
        this.aim[i] = moveTowards(this.aim[i], want.at[i], step);
      }
    }
    storyPosition(this.eye, this.camera.position);
    this.camera.lookAt(storyPosition(this.aim, tmp.a));
    this.camera.updateMatrixWorld(true);
    // which side of the screen each stack is on
    for (let i = 0; i < 2; i++) {
      const p = storyPosition(STACK_AT[i], tmp.b).project(this.camera);
      this.screenSide[i] = p.x < 0 ? -1 : 1;
    }
    if (this.screenSide[0] === this.screenSide[1]) this.screenSide = [-1, 1];
    // the camera's bearing in Unity's frame: the story's light from its side
    const yaw = bearingDeg(this.eye, this.aim);
    const [lx, ly, lz] = this.light.rotation;
    setToonLighting({ lightEulerUnity: [lx, ly + yaw, lz], color: this.light.colour, ambientSH: AMBIENT });
  }

  // ---------------------------------------------------------------- her box in her hands

  /** Her box where her hands hold it, then her hands on its sides (the Unity walk's AfterPose: her pose is done). */
  private holdBox(dt: number) {
    const p = this.host.player;
    p.stand.updateMatrixWorld(true);
    if (this.inHand) this.holdInHands(dt);
    // her arms onto it as it comes into her hands (it comes off the floor at once, and her motion's hands, nearer
    // together than a double is wide, would come out through its sides), and back to her motion's as she lets it go
    // (from where it was)
    this.arms = this.inHand ? 1 : moveTowards(this.arms, 0, dt / ARM_BLEND);
    if (this.arms <= 0 || !this.bones) return;
    const b = this.bones;
    const [ls, rs] = [b.LeftUpperArm, b.RightUpperArm];
    if (!ls || !rs) return;
    // which way along the box's across is her left (the models are mirrored: her left is found, not assumed)
    const across = tmp.a.set(1, 0, 0).applyQuaternion(this.held.turn);
    const left = ls.getWorldPosition(tmp.b).sub(rs.getWorldPosition(tmp.c)).dot(across) < 0 ? -1 : 1;
    this.toTheSide(b.LeftUpperArm, b.LeftLowerArm, b.LeftHand, left);
    this.toTheSide(b.RightUpperArm, b.RightLowerArm, b.RightHand, -left);
  }

  /**
   * The box in her hands, held between them each frame as her motion has them (composed, the Unity walk's: the scene's
   * carry is Sayaka's, on her right hand at a single's offsets, which put a double through her chest and swung a single
   * into her as she set it down): upright and square to her, between her hands a little above its bottom, and pushed out
   * until its near face is in front of her body where it's as high as the box (easing out and back, PUSH_RATE).
   */
  private holdInHands(dt: number) {
    const b = this.bones;
    const box = this.inHand!;
    const [lh, rh] = [b?.LeftHand, b?.RightHand];
    if (!lh || !rh) return;
    const p = this.host.player;
    const forward = tmp.d.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
    const mid = lh.getWorldPosition(tmp.a).add(rh.getWorldPosition(tmp.b)).multiplyScalar(0.5).clone();
    const { size, middle } = this.sizes.get(this.carriedKind)!;
    const bottom = mid.y - HANDS_ABOVE_BOTTOM, top = bottom + size.y;
    // her front where it's as high as the box (bent over it, her chest above its top doesn't push it on)
    let front: number | null = null;
    for (const n of HOLD_CLEAR_OF) {
      const t = b?.[n];
      if (!t) continue;
      const at = t.getWorldPosition(tmp.c);
      if (at.y > bottom - BODY_DEPTH && at.y < top + BODY_DEPTH) front = Math.max(front ?? -Infinity, at.sub(mid).dot(forward) + BODY_DEPTH);
    }
    const want = front !== null ? Math.max(0, front + size.z / 2) : 0;
    this.push = this.push !== null ? moveTowards(this.push, want, PUSH_RATE * dt) : want;
    // (its own z along her facing, upright)
    const turn = tmp.q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
      tmp.b.crossVectors(THREE.Object3D.DEFAULT_UP, forward).normalize(), THREE.Object3D.DEFAULT_UP, forward));
    const centre = mid.addScaledVector(forward, this.push).add(tmp.c.set(0, size.y / 2 - HANDS_ABOVE_BOTTOM, 0));
    box.quaternion.copy(turn);
    box.position.copy(centre).sub(tmp.c.copy(middle).applyQuaternion(turn)); // (its middle measured at its scale)
    box.updateMatrixWorld(true);
    this.held.centre.copy(centre);
    this.held.turn.copy(turn);
    this.held.half.copy(size).multiplyScalar(0.5);
  }

  /**
   * One arm bent (two-bone, its elbow out to the box's side) so her wrist is at the box's side (`side` -1 or 1 along its
   * across; composed, the Unity walk's: her carry motion is for a single, and a double is wider than her hands are apart,
   * so her hands and forearms went into its sides): just outside the side, at its back edge, at the height her motion has
   * it within the box; her hand keeps the turn her motion gives it. (The Unity walk also opened her fingers along the
   * side; her costumes' avatars map no finger bones, none of the 467 served, so in Unity that found nothing to turn.)
   */
  private toTheSide(upper: THREE.Object3D | null, lower: THREE.Object3D | null, hand: THREE.Object3D | null, side: number) {
    if (!upper || !lower || !hand) return;
    const { centre, turn, half } = this.held;
    const across = new THREE.Vector3(1, 0, 0).applyQuaternion(turn);
    const handAt = hand.getWorldPosition(v3());
    const shape = hand.getWorldQuaternion(new THREE.Quaternion());
    // how far in past her wrist (towards the box) her hand reaches, so it stays outside the side
    let inward = 0;
    hand.traverse((t) => {
      inward = Math.max(inward, -side * t.getWorldPosition(tmp.a).sub(handAt).dot(across));
    });
    // the wrist in the box's frame (metres, its middle at 0): out from its side by her hand and a gap, at its back edge,
    // within its height
    const inv = turn.clone().invert();
    const lp = handAt.clone().sub(centre).applyQuaternion(inv);
    lp.x = side * (half.x + inward + HAND_GAP);
    lp.z = -half.z + GRIP_IN;
    lp.y = THREE.MathUtils.clamp(lp.y, -half.y + 0.03, half.y - 0.03);
    const s = upper.getWorldPosition(v3()), e = lower.getWorldPosition(v3());
    const upperLength = e.distanceTo(s), lowerLength = handAt.distanceTo(e);
    // out of her reach (bent over it as she sets it down, it's held further out): slid back along that side towards her
    // shoulder until she reaches it, so her hand stays outside it rather than falling short inside
    let onSide = lp.applyQuaternion(turn).add(centre);
    const most = (upperLength + lowerLength) * 0.98;
    if (onSide.distanceToSquared(s) > most * most) {
      const foot = s.clone().addScaledVector(across, onSide.clone().sub(s).dot(across)); // her shoulder's foot on that side's plane
      const off = s.distanceTo(foot);
      if (off < most) onSide = foot.clone().add(onSide.clone().sub(foot).normalize().multiplyScalar(Math.sqrt(most * most - off * off)));
    }
    const target = handAt.clone().lerp(onSide, this.arms);
    const toTarget = target.clone().sub(s);
    const reach = THREE.MathUtils.clamp(toTarget.length(), Math.abs(upperLength - lowerLength) + 0.001, upperLength + lowerLength - 0.001);
    const along = toTarget.normalize();
    // the elbow out to the box's side and a little down (her motion's elbows, in front of her, were inside a double's
    // width, so her forearms came through its back corners)
    let pole = across.clone().multiplyScalar(side).addScaledVector(THREE.Object3D.DEFAULT_UP, -0.5).projectOnPlane(along);
    if (pole.lengthSq() < 1e-6) pole = e.clone().sub(s).projectOnPlane(along);
    const a0 = (upperLength * upperLength - lowerLength * lowerLength + reach * reach) / (2 * reach);
    const elbow = s.clone().addScaledVector(along, a0).addScaledVector(pole.normalize(), Math.sqrt(Math.max(0, upperLength * upperLength - a0 * a0)));
    turnWorld(upper, tmp.q2.setFromUnitVectors(e.clone().sub(s).normalize(), e.clone().lerp(elbow, this.arms).sub(s).normalize()));
    const lowerAt = lower.getWorldPosition(v3());
    turnWorld(lower, tmp.q2.setFromUnitVectors(hand.getWorldPosition(v3()).sub(lowerAt).normalize(), target.clone().sub(lowerAt).normalize()));
    setWorldQuaternion(hand, shape);
  }

  // ---------------------------------------------------------------- motions

  /** A motion from the story on her: its @a, then its @l (Unity's Act). */
  private act(m: CampusMember, id: string) {
    const ask = (this.acts.get(m) ?? 0) + 1;
    this.acts.set(m, ask);
    const start: StoryMotionStart = { state: "action", blend: true };
    void m.talkMotion(id).then((clips) => {
      if (clips && this.acts.get(m) === ask && this.running) m.act(clips, id, start);
    });
  }

  /**
   * Back to standing, as Unity's EndAct went back to her idle: played as a story motion's loop, so the round's motions
   * stay loaded (CampusMember.endAct lets them go).
   */
  private rest() {
    const m = this.host.player;
    if (!m.inAct) return;
    const ask = (this.acts.get(m) ?? 0) + 1;
    this.acts.set(m, ask);
    void m.talkMotion(STAND).then((clips) => {
      if (clips && this.acts.get(m) === ask && this.running) m.act(clips, STAND, { state: "loop", blend: true });
    });
  }

  private onResult() {
    const r = this.round!;
    this.rest();
    this.inHand?.removeFromParent();
    this.inHand = null;
    if (this.nextBox) this.nextBox.visible = false;
    this.marker.visible = false;
    this.view.set(null);
    const { best, isNew } = saveBest(BEST_KEY, r.score);
    const misses = r.boxIndex - r.perfects - r.goods;
    this.hud.showResult(rank(r.score), "SCORE", number(r.score), number(best), isNew, [
      { hantei: "perfect", value: number(r.perfects) },
      { hantei: "good", value: number(r.goods) },
      { hantei: "miss", value: number(misses) },
      ...(r.cleared ? [{ label: "ALL IN", value: `+${number(CLEAR_BONUS)}` }] : []),
    ]);
    this.hud.hint();
  }

  /** Done here (she's going back): her box, her motion, the helpers, the walk's light. */
  cleanup() {
    this.round = null;
    this.inHand?.removeFromParent();
    this.inHand = null;
    const p = this.host.player;
    this.acts.set(p, (this.acts.get(p) ?? 0) + 1);
    p.endAct(); // (her motions let go too, also after a build that never began)
    for (const h of this.helpers) h.dispose();
    this.helpers = [];
    this.view.set(null);
    (this.marker?.material as THREE.Material | undefined)?.dispose();
    this.marker?.geometry.dispose();
    // the walk's world and light again (CampusStage's: the live viewer's x flip, its preset)
    useLiveLighting();
    applyLight(DEFAULT_LIGHT);
    void this.props?.dispose();
  }
}

/** Turn a bone by a rotation in the world (Unity's `t.rotation = q * t.rotation`), its children with it. */
function turnWorld(bone: THREE.Object3D, q: THREE.Quaternion) {
  setWorldQuaternion(bone, q.clone().multiply(bone.getWorldQuaternion(new THREE.Quaternion())));
}

/** A bone's rotation in the world set (Unity's `t.rotation = q`), its children with it. */
function setWorldQuaternion(bone: THREE.Object3D, q: THREE.Quaternion) {
  const parent = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
  bone.quaternion.copy(parent.invert().multiply(q));
  bone.updateMatrixWorld(true);
}

registerMinigame(PLACE_ID, () => new BoxParty());

