import * as THREE from "three";
import { AudioMixer } from "../../../AudioMixerSingleton";
import { applyLight, DEFAULT_LIGHT } from "../../../characters/lightPresets";
import { pickStoryMotionClips, type StoryMotionStart } from "../../../engine/storyMotion";
import { useLiveLighting } from "../../../live/memberToon";
import { assetUrl } from "../../../remoteAssets";
import type { CharacterItemState, PropState } from "../../../types/scenario";
import { CampusMinigame, loadStoryScene, registerMinigame } from "../frame";
import { saveBest, type MinigameKeys } from "../frameParts";
import { C } from "../hud/hudKit";
import { GAP, HudStore, NOTE, Watched, key, number, stopwatch, words } from "../hud/hudStore";
import { RaftRound, TIRED, rank, type RaftPhase } from "../raftRules";
import { StoryProps, attachItem } from "../storyProps";
import { LakePlace } from "../lake/lakePlace";
import { WATER_Y, fromUnityLake, yawFromUnityLake } from "../lake/lakeParts.ts";

/**
 * Rafting across 蓮ノ湖 (hasu-campus M10d, #40; a port of the Unity walk's RaftParty.cs): the lake (lakePlace.ts, as the
 * fishing's) and the story's crossing (104-ep1-part8; storyScene.ts reads it): the raft on her left foot and the wake
 * from it (ppadv328, ppadv337), the branch she paddles with (329; snapping into 331 with the wood's crack), her height
 * over the water as the scene stands her (0.465 m), the paddling loop (04320), capsizing (04321) with its splash
 * (ppadv346, its sound) into floating (04330, in the water, the raft gone) and surfacing, and the lunge at the finish
 * (04322). Each stroke plays the boat's sound. The rules are RaftRound's (borrowed: docs/data-not-from-the-dump.md). The
 * course (from just off the pier straight across, 130 m, in a lane 25 m either side) and the camera (the walk's own,
 * behind the raft) are the Unity walk's (composed there). A/D strokes, Space climbs back on, Esc back to the campus.
 */

export const PLACE_ID = "rafting";
const SLUG = "104-ep1-part8";
const KOSUZU = "小鈴", SAYAKA = "さやか";
const PADDLE = "mot_00_04320", FALL = "mot_00_04321", FLOAT = "mot_00_04330", LUNGE = "mot_00_04322";
const BOAT_SOUND = "se_adv_boat_0001", SPLASH_SOUND = "se_adv_waterfall_0001", RISE_SOUND = "se_adv_waterrise_0001", SNAP_SOUND = "se_adv_woodcrush_0001";
/** The splash as the scene shows it where Kosuzu goes in (turn 3's prop), for 3 s where she capsizes. */
const SPLASH_TURN = 3, SPLASH_ALIAS = "humansize1", SPLASH_TIME = 3;
/** The Unity walk's (composed): the start, just off the pier's end; straight across is its −z; the course and its lane (m). */
const START = fromUnityLake([185, 0, -108]);
const START_YAW_DEG = 180, COURSE = 130, HALF_WIDTH = 25;
/** The lake's surface in the walk's space. */
const WATER = fromUnityLake([0, WATER_Y, 0])[1];
/** The camera behind the raft (the walk's follow camera there: its pitch and distance, her head height, 45°), turning after her at 90°/s. */
const CAMERA = { pitch: 16, distance: 4.2, head: 1.35, fov: 45, turn: 90 };
/** The Unity walk's: how far below the water her feet are while she floats (m), her chest at the waterline. */
const FLOAT_DEPTH = -1.15;
const BEST_KEY = "campus.rafting.best";
/** Its one-time tips' ids, and the branch's wear (%) at which the second shows. */
const TIP_SIDES = "rafting.sides", TIP_BRANCH = "rafting.branch";
const BRANCH_TIP_AT = 60;
const STAMINA = { from: "#1debc7", to: "#76f0e0" }, TILT = { from: "#ffa43a", to: "#ff574c" };

const se = (id: string) => assetUrl(`/assets/sound/effects/${id}.webm`);
const phaseOf = (r: RaftRound): RaftPhase => r.phase;
const deg = THREE.MathUtils.degToRad;

/** What rafting's own HUD parts show (RaftHud.tsx): her stamina, the raft's tilt, the branch's wear; null over the result. */
export interface RaftView {
  stamina: number;
  tired: boolean;
  tilt: number;
  branch: number;
}
export { STAMINA, TILT };

export class RaftParty extends CampusMinigame {
  round: RaftRound | null = null;
  readonly hud = new HudStore();
  readonly view = new Watched<RaftView | null>(null);
  /** (the walk's own view: drawn on the whole screen) */
  override readonly minAspect = 0;
  /** The raft, the wake and the branch on her. */
  raft: THREE.Object3D | null = null;
  wake: THREE.Object3D | null = null;
  oar: THREE.Object3D | null = null;
  private lake: LakePlace | null = null;
  private stopLoad = new AbortController();
  private props!: StoryProps;
  private items!: { raft: CharacterItemState; wake: CharacterItemState; branch: CharacterItemState; broken: CharacterItemState | null };
  private splash: PropState | null = null;
  private splashes: { model: THREE.Object3D; left: number }[] = [];
  /** Her height over the water standing on the raft, as the scene stands Kosuzu (m). */
  private standing = 0.465;
  private fallTime = 3.6;
  private lungeTime = 1.5;
  private phaseWas: RaftPhase = "Paddling";
  private strokesWas = 0;
  private snappedWas = false;
  /** The camera's turn (rad, the walk's facing), after hers. */
  private camYaw = yawFromUnityLake(START_YAW_DEG);
  private acts = 0;
  private holds = { raft: 0, wake: 0, oar: 0 };

  get running() {
    return this.round !== null;
  }

  protected async build(): Promise<boolean> {
    const scene = await loadStoryScene(SLUG);
    if (!scene) return false;
    // (in the scene only Sayaka's raft is shown as an item; Kosuzu's offsets are the same kind of thing)
    const raft = scene.itemOf(SAYAKA, "raft"), wake = scene.itemOf(SAYAKA, "watersplash_rack"), branch = scene.itemOf(KOSUZU, "woodstick");
    const spawn = scene.placeOf(KOSUZU, 0, 2.5);
    const water = scene.props(0, 99).find((p) => p.id.startsWith("ppadv339"));
    if (!raft || !wake || !branch || !spawn || !water) {
      console.warn(`[campus] ${SLUG} doesn't have the crossing's staging`);
      return false;
    }
    // (the broken branch is hers at turn 2, as she goes in)
    this.items = { raft, wake, branch, broken: scene.heldAt(KOSUZU, "woodstick_broke1", 2, 0) };
    this.splash = scene.shown(SPLASH_TURN, SPLASH_ALIAS);
    // her height over the water as the scene stands her on the raft (the Unity walk's: its water plane's own height in
    // its prefab isn't in the data; in the water her chest is at the waterline instead)
    this.standing = spawn.position[1] - water.position[1];
    this.props = new StoryProps(this.host.loader);
    const host = this.host;
    const wanted = [raft, wake, branch, ...(this.items.broken ? [this.items.broken] : []), ...(this.splash ? [this.splash] : [])];
    const [lake, models, clips] = await Promise.all([
      LakePlace.load(this.scene, host.renderer, this.camera, host.coarse ?? false, this.stopLoad.signal),
      Promise.all(wanted.map((i) => this.props.load(i))),
      // (her motions loaded and retargeted once, kept for the round: talkMotion holds them until the game's over)
      Promise.all([PADDLE, FALL, FLOAT, LUNGE].map((m) => host.player.talkMotion(m))),
    ]);
    this.lake = lake;
    if (!lake) return false;
    if (!models[0] || !models[2] || clips.some((c) => !c)) {
      console.warn("[campus] the crossing's raft, branch or motions didn't load");
      return false;
    }
    this.fallTime = pickStoryMotionClips(clips[1]!, FALL).action?.duration || 3.6;
    this.lungeTime = pickStoryMotionClips(clips[3]!, LUNGE).action?.duration || 1.5;
    for (const id of [BOAT_SOUND, SPLASH_SOUND, RISE_SOUND, SNAP_SOUND]) void fetch(se(id), { cache: "force-cache" }).catch(() => {});
    return true;
  }

  begin() {
    this.lake!.light(this.scene);
    this.camera.fov = CAMERA.fov;
    this.camera.updateProjectionMatrix();
    this.host.player.wantSpeed = 0;
    this.newRound();
  }

  /** Again (Space, Enter or the result's button, after its first second): a new round. */
  again = () => {
    const r = this.round;
    if (r?.phase === "Result" && r.phaseTime >= 1) this.newRound();
  };

  private newRound() {
    this.round = new RaftRound(COURSE, HALF_WIDTH, this.fallTime, this.lungeTime + 1);
    this.hud.hideResult();
    this.phaseWas = "Paddling";
    this.strokesWas = 0;
    this.snappedWas = false;
    this.camYaw = yawFromUnityLake(START_YAW_DEG);
    this.onBoard();
    this.place(0, true);
  }

  /** Her on the raft with the branch, the wake from it, paddling. */
  private onBoard() {
    const r = this.round!;
    void this.attach("raft", this.items.raft);
    void this.attach("wake", this.items.wake);
    void this.attach("oar", r.snapped && this.items.broken ? this.items.broken : this.items.branch);
    this.act(PADDLE);
  }

  private async attach(slot: "raft" | "wake" | "oar", item: CharacterItemState) {
    const ask = ++this.holds[slot];
    const model = await this.props.copy(item);
    if (!model || !this.running || ask !== this.holds[slot]) return;
    if (!attachItem(this.host.player, model, item)) return;
    this[slot]?.removeFromParent();
    this[slot] = model;
  }

  private drop(slot: "raft" | "wake" | "oar") {
    this.holds[slot]++;
    this[slot]?.removeFromParent();
    this[slot] = null;
  }

  /**
   * Her where the round has the raft: along the course from the start, off its line, turned by its heading (the Unity
   * walk's frame x mirrored: across is −z, off is +x, her facing the start's less the heading); the camera after her.
   * `snap`: set down anew (a round's start: her cloth settles from rest), else moved as she goes (it follows).
   */
  private place(dt: number, snap = false) {
    const r = this.round!;
    const up = r.phase === "Floating" ? FLOAT_DEPTH : this.standing;
    const yaw = yawFromUnityLake(START_YAW_DEG) - r.heading;
    const p = this.host.player;
    const at = new THREE.Vector3(START[0] + r.off, WATER + up, START[2] - r.across);
    if (snap) p.placeAt(at, yaw);
    else p.standAt(at, yaw);
    // (towards her facing at 90°/s, the short way round)
    const d = Math.atan2(Math.sin(yaw - this.camYaw), Math.cos(yaw - this.camYaw));
    const step = deg(CAMERA.turn) * dt;
    this.camYaw = dt > 0 && Math.abs(d) > step ? this.camYaw + Math.sign(d) * step : yaw;
    const head = new THREE.Vector3(p.position.x, p.position.y + CAMERA.head, p.position.z);
    const pitch = deg(CAMERA.pitch);
    const back = new THREE.Vector3(-Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(this.camYaw) * Math.cos(pitch));
    this.camera.position.copy(head).addScaledVector(back, CAMERA.distance);
    this.lake?.pullIn(head, this.camera.position);
    this.camera.lookAt(head);
    this.camera.updateMatrixWorld(true);
  }

  update(dt: number, keys: MinigameKeys | null) {
    const r = this.round;
    if (!r) return;
    this.hud.tick(dt);
    this.lake?.update(this.camera, this.host.renderer.domElement.height);
    this.updateSplashes(dt);
    // (the round waits while a menu has the keys)
    if (!keys) return;
    if (r.phase === "Result") {
      // (not the first second: Space may still be being pressed from climbing back on)
      if (r.phaseTime >= 1 && keys.down("Space", "Enter")) this.newRound();
      else r.update(dt, 0, false);
      return;
    }
    r.update(dt, keys.turn(), keys.down("Space"));
    const phase = phaseOf(r); // (the step moved it on)
    if (r.strokes !== this.strokesWas) {
      this.strokesWas = r.strokes;
      AudioMixer.playOneShotSe(BOAT_SOUND, se(BOAT_SOUND), 0.8);
    }
    if (r.snapped && !this.snappedWas) {
      this.snappedWas = true;
      AudioMixer.playOneShotSe(SNAP_SOUND, se(SNAP_SOUND));
      if (this.items.broken) void this.attach("oar", this.items.broken);
      this.hud.shout("BRANCH SNAPPED", C.orange, 0, "Weaker strokes now");
    }
    if (phase !== this.phaseWas) {
      if (phase === "Paddling") {
        AudioMixer.playOneShotSe(RISE_SOUND, se(RISE_SOUND));
        this.onBoard();
      } else if (phase === "Capsized") this.onCapsize();
      else if (phase === "Floating") this.onFloat();
      else if (phase === "Finished") this.onFinish();
      else if (phase === "Result") this.onResult();
      this.phaseWas = phase;
    }
    this.place(dt);
    if (phase === "Result") return;
    const q = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 200) / 200;
    this.view.set({ stamina: q(r.stamina), tired: r.stamina < TIRED, tilt: q(r.balance), branch: q(r.branch / 100) });
    this.hud.scoreText("TIME", stopwatch(r.time));
    this.hud.clock(`${Math.max(0, r.left).toFixed(0)} m`, false);
    this.hud.counter(r.capsizes > 0 ? `CAPSIZED ${r.capsizes}` : null);
    if (phase === "Floating") this.hud.hint(words("Tap"), key("Space", true), words("fast"), GAP, words("Climb on"));
    else if (phase === "Paddling") this.hud.hint(key("A"), key("D"), words("Paddle"));
    else this.hud.hint();
    if (phase === "Paddling" && r.strokes > 0) this.hud.tip(TIP_SIDES, "Switch sides each stroke");
    if (!r.snapped && r.branch < BRANCH_TIP_AT) this.hud.tip(TIP_BRANCH, "Rest or the branch wears");
  }

  private onCapsize() {
    this.act(FALL);
    AudioMixer.playOneShotSe(SPLASH_SOUND, se(SPLASH_SOUND));
    this.hud.shout("CAPSIZED", C.orange);
  }

  /** In the water: the raft and the wake gone, floating (04330), with the human-sized splash where she went in. */
  private onFloat() {
    this.drop("raft");
    this.drop("wake");
    this.drop("oar"); // (gone under with her, as the scene takes her broken branch)
    this.act(FLOAT);
    const at = this.host.player.position.clone();
    if (this.splash) {
      void this.props.copy(this.splash).then((model) => {
        if (!model || !this.running) return;
        model.position.copy(at); // (the prefab as it comes, as the Unity walk instantiated it)
        this.scene.add(model);
        this.splashes.push({ model, left: SPLASH_TIME });
      });
    }
  }

  private updateSplashes(dt: number) {
    for (let i = this.splashes.length - 1; i >= 0; i--) {
      if ((this.splashes[i].left -= dt) > 0) continue;
      this.splashes[i].model.removeFromParent();
      this.splashes.splice(i, 1);
    }
  }

  private onFinish() {
    this.act(LUNGE);
    this.hud.shout("Made it across!", C.pink);
  }

  private onResult() {
    const r = this.round!;
    // (back on the raft for the result, if time ran out while she was in the water)
    this.onBoard();
    this.view.set(null);
    this.hud.hint();
    // (the best is the quickest crossing, in hundredths of a second; one not finished isn't kept)
    let best: string | null = null, isNew = false;
    if (r.finished) {
      const kept = saveBest(BEST_KEY, Math.round(r.time * 100), true);
      best = Number.isFinite(kept.best) ? stopwatch(kept.best / 100) : null;
      isNew = kept.isNew;
      this.hud.showResult(rank(r.time, true), "TIME", stopwatch(r.time), best, isNew, [
        { label: "CAPSIZED", value: number(r.capsizes) },
        { label: "BRANCH", value: r.snapped ? "Snapped" : `${Math.ceil(r.branch)}%` },
      ]);
      return;
    }
    const kept = readBest();
    best = kept !== null ? stopwatch(kept / 100) : null;
    this.hud.showResultNote(null, "TIME", stopwatch(r.time), "TIME UP", NOTE.warning, [
      { label: "LEFT", value: `${Math.max(0, r.left).toFixed(0)} m` },
      { label: "CAPSIZED", value: number(r.capsizes) },
      ...(best !== null ? [{ label: "BEST", value: best }] : []),
    ]);
  }

  /** A motion from the story on her: its @a, then its @l (Unity's Act). */
  private act(id: string) {
    const ask = ++this.acts;
    const m = this.host.player;
    const start: StoryMotionStart = { state: "action", blend: true };
    void m.talkMotion(id).then((clips) => {
      if (clips && this.acts === ask && this.running) m.act(clips, id, start);
    });
  }

  /** Left while the lake still loads: its download and warm-up stop. */
  override abandon() {
    this.stopLoad.abort();
  }

  /** Done here (she's going back): the raft, wake and branch, her motion, the splashes, the lake, the walk's light. */
  cleanup() {
    this.round = null;
    this.stopLoad.abort();
    for (const slot of ["raft", "wake", "oar"] as const) this.drop(slot);
    for (const s of this.splashes) s.model.removeFromParent();
    this.splashes = [];
    const p = this.host.player;
    this.acts++;
    if (p.inAct) p.endAct();
    this.view.set(null);
    this.lake?.dispose();
    this.lake = null;
    // the walk's world and light again (CampusStage's: the live viewer's x flip, its preset)
    useLiveLighting();
    applyLight(DEFAULT_LIGHT);
    void this.props?.dispose();
  }
}

/** The quickest crossing kept (hundredths of a second), or null (none, or storage blocked). */
function readBest(): number | null {
  try {
    const v = globalThis.localStorage?.getItem(BEST_KEY);
    return v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
  } catch {
    return null;
  }
}

registerMinigame(PLACE_ID, () => new RaftParty());
