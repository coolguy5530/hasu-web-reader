import * as THREE from "three";
import { AudioMixer } from "../../../AudioMixerSingleton";
import { applyLight, DEFAULT_LIGHT } from "../../../characters/lightPresets";
import { pickStoryMotionClips, type StoryMotionStart } from "../../../engine/storyMotion";
import { useLiveLighting } from "../../../live/memberToon";
import { assetUrl } from "../../../remoteAssets";
import type { CharacterItemState } from "../../../types/scenario";
import { CampusMinigame, loadStoryScene, registerMinigame } from "../frame";
import { saveBest, type MinigameKeys } from "../frameParts";
import { FishRound, rank, type FishPhase } from "../fishRules";
import { C } from "../hud/hudKit";
import { HudStore, Watched, countdown, key, number, words } from "../hud/hudStore";
import { clockSeed } from "../numbers";
import { StoryProps, attachItem } from "../storyProps";
import { LakePlace } from "../lake/lakePlace";
import { fromUnityLake, yawFromUnityLake } from "../lake/lakeParts.ts";

/**
 * Fishing from 蓮ノ湖's pier (hasu-campus M10c, #39; a port of the Unity walk's FishParty.cs): the lake (lakePlace.ts,
 * the reference's: the game has the lake only as 2D pictures) in its daylight, and the story's own fishing: the rod as
 * Tsuzuri holds it, its line out, standing (mot_00_04311, ppadv303 in her right hand at 103-ep17-part5's offsets); the
 * bite's sound (se_adv_loop_drown_0001) and Hime's snatch of the rod (05270, the rod in her left hand at 104-ep6-part4's
 * offsets); the catch's splash (se_adv_waterrise_0001), the fish on the line (ppadv613_getfish in her right hand), her
 * look at it and holding it up (05280, 05281), as that scene plays them. The rules are FishRound's (borrowed:
 * docs/data-not-from-the-dump.md). Where she stands (the pier's end) and the camera (behind her, as the walk's own) are
 * the Unity walk's (composed there). Space: a press to strike at the bite, hold and let go in the fight; Esc back to the
 * campus.
 */

export const PLACE_ID = "fishing";
const ROD_SCENE = "103-ep17-part5", CATCH_SCENE = "104-ep6-part4";
const TSUZURI = "綴理", HIME = "姫芽";
const STAND = "mot_00_04311", SNATCH = "mot_00_05270", LOOK = "mot_00_05280", SHOW = "mot_00_05281";
const BITE_SOUND = "se_adv_loop_drown_0001", CATCH_SOUND = "se_adv_waterrise_0001";
/** The catch scene's turn where Hime holds the snatched rod and the fish on its line. */
const CATCH_TURN = 42;
/** The Unity walk's (composed): the pier's end (its deck, from the mirror's lakeside), facing out over the lake. */
const PIER_END = fromUnityLake([185, -18.9, -104.5]);
const PIER_YAW = yawFromUnityLake(180);
/** The camera behind her (the walk's follow camera there: CampusMinigame.TakeCamera's pitch and distance, its head height and 45°). */
const CAMERA = { pitch: 14, distance: 3.2, head: 1.35, fov: 45 };
const BEST_KEY = "campus.fishing.best";
/** Its one-time tips' ids. */
const TIP_WAIT = "fishing.wait", TIP_LINE = "fishing.line";
/** The Unity walk's (composed): a nibble twitches the rod (°, s) and plays the bite's sound softly. */
const TWITCH_ANGLE = 5, TWITCH_TIME = 0.3, NIBBLE_VOLUME = 0.35;
/** The bite's loop (an ambience bed, as the scene's se_play loop) and the nibble's. */
const BITE_BED = "fishing-bite", NIBBLE_BED = "fishing-nibble";
/** A seed for the fish (a test's), else the clock's. */
export let fixedSeed: number | null = null;
export const setFixedSeed = (s: number | null) => (fixedSeed = s);

const se = (id: string) => assetUrl(`/assets/sound/effects/${id}.webm`);

/** What fishing's own HUD parts show (FishHud.tsx): the line in the fight, or nothing. */
export interface FishView {
  fighting: boolean;
  safeCentre: number;
  safeWidth: number;
  tension: number;
  progress: number;
  escape: number;
}

export class FishParty extends CampusMinigame {
  round: FishRound | null = null;
  readonly hud = new HudStore();
  readonly view = new Watched<FishView | null>(null);
  /** (the walk's own view, not a story's 10° shot: drawn on the whole screen, a phone held upright too) */
  override readonly minAspect = 0;
  /** The rod in her hands, and the fish on its line. */
  rod: THREE.Object3D | null = null;
  fishOnLine: THREE.Object3D | null = null;
  private lake: LakePlace | null = null;
  private stopLoad = new AbortController();
  private props!: StoryProps;
  private items!: { standing: CharacterItemState; fighting: CharacterItemState; fish: CharacterItemState };
  private landTime = 2.9;
  private phaseWas: FishPhase = "Waiting";
  private endedWas = 0;
  private nibbledWas = 0;
  private rodRest = new THREE.Quaternion();
  private twitchAt = -99;
  private clock = 0;
  private nibbling = false;
  private biting = false;
  private heldUp = false;
  /** When her look at the fish began (s on the clock), to hold it up once it's played. */
  private lookAt = 0;
  private lookTime = 1.5;
  /** Bumped by each act asked for: a motion that loads after a later one was asked for is dropped. */
  private acts = 0;
  /** Bumped by each rod, and each fish, asked for: a model that loads after a later one for its hand was asked for is dropped. */
  private holds = { rod: 0, fish: 0 };

  get running() {
    return this.round !== null;
  }

  protected async build(): Promise<boolean> {
    const [rods, catches] = await Promise.all([loadStoryScene(ROD_SCENE), loadStoryScene(CATCH_SCENE)]);
    const standing = rods?.itemOf(TSUZURI, "rod01");
    const fighting = catches?.heldAt(HIME, "rod", CATCH_TURN, 99);
    const fish = catches?.heldAt(HIME, "getfish", CATCH_TURN, 99);
    if (!standing || !fighting || !fish) {
      console.warn("[campus] the fishing scenes' rod and fish aren't there");
      return false;
    }
    this.items = { standing, fighting, fish };
    this.props = new StoryProps(this.host.loader);
    const host = this.host;
    const [lake, models, clips] = await Promise.all([
      LakePlace.load(this.scene, host.renderer, this.camera, host.coarse ?? false, this.stopLoad.signal),
      Promise.all(Object.values(this.items).map((i) => this.props.load(i))),
      // (her motions loaded and retargeted once, kept for the round: talkMotion holds them until the game's over)
      Promise.all([STAND, SNATCH, LOOK, SHOW].map((m) => host.player.talkMotion(m))),
    ]);
    this.lake = lake;
    if (!lake) return false;
    if (models.some((m) => !m) || clips.some((c) => !c)) {
      console.warn("[campus] the fishing's rod, fish or motions didn't load");
      return false;
    }
    const length = (i: number, id: string, or: number) => pickStoryMotionClips(clips[i]!, id).action?.duration || or;
    this.lookTime = length(2, LOOK, 1.5);
    this.landTime = this.lookTime + length(3, SHOW, 0.8) + 0.6;
    for (const id of [BITE_SOUND, CATCH_SOUND]) void fetch(se(id), { cache: "force-cache" }).catch(() => {});
    return true;
  }

  begin() {
    this.lake!.light(this.scene);
    this.camera.fov = CAMERA.fov;
    this.camera.updateProjectionMatrix();
    const p = this.host.player;
    p.wantSpeed = 0;
    const [x, y, z] = PIER_END;
    p.placeAt(new THREE.Vector3(x, this.lake!.floorAt(x, z, y) ?? y, z), PIER_YAW);
    this.placeCamera();
    this.newRound();
  }

  /** The walk's follow camera behind her (Unity's FollowCamera: her head, its pitch and distance, her facing). */
  private placeCamera() {
    const at = this.host.player.position;
    const head = new THREE.Vector3(at.x, at.y + CAMERA.head, at.z);
    const pitch = THREE.MathUtils.degToRad(CAMERA.pitch);
    const back = new THREE.Vector3(-Math.sin(PIER_YAW) * Math.cos(pitch), Math.sin(pitch), -Math.cos(PIER_YAW) * Math.cos(pitch));
    this.camera.position.copy(head).addScaledVector(back, CAMERA.distance);
    this.lake?.pullIn(head, this.camera.position);
    this.camera.lookAt(head);
    this.camera.updateMatrixWorld(true);
  }

  /** Again (Space, Enter or the result's button): a new round. */
  again = () => {
    if (this.round?.phase === "Result") this.newRound();
  };

  private newRound() {
    this.round = new FishRound(this.landTime, fixedSeed ?? clockSeed());
    this.hud.hideResult();
    this.phaseWas = "Waiting"; // (onWait now: not again on the first frame)
    this.endedWas = 0;
    this.nibbledWas = 0;
    this.onWait();
  }

  update(dt: number, keys: MinigameKeys | null) {
    const r = this.round;
    if (!r) return;
    this.clock += dt;
    this.hud.tick(dt);
    this.lake?.update(this.camera, this.host.renderer.domElement.height);
    this.twitch(dt);
    // (the round waits while a menu has the keys)
    if (!keys) return;
    if (r.phase === "Result") {
      if (keys.down("Space", "Enter")) this.newRound();
      return;
    }
    r.update(dt, keys.held("Space"), keys.down("Space"));
    const phase = r.phase as FishPhase; // (the step moved it on)
    if (phase === "Waiting" && r.nibbled > this.nibbledWas) this.onNibble();
    this.nibbledWas = phase === "Waiting" ? r.nibbled : 0;
    if (r.ended !== this.endedWas) {
      this.endedWas = r.ended;
      this.onEnded();
    }
    if (phase !== this.phaseWas) {
      if (phase === "Waiting") this.onWait();
      else if (phase === "Bite") this.onBite();
      else if (phase === "Fight") this.onFight();
      else if (phase === "Result") this.onResult();
      this.phaseWas = phase;
    }
    // (her look at the fish over, she holds it up: once)
    if (phase === "Landing" && !this.heldUp && this.fishOnLine && this.clock - this.lookAt >= this.lookTime && r.phaseTime > 1) {
      this.heldUp = true;
      this.act(SHOW);
    }
    if (phase === "Result") return;
    const fighting = phase === "Fight";
    const q = (x: number) => Math.round(x * 200) / 200;
    this.view.set(fighting
      ? { fighting, safeCentre: q(r.safeCentre), safeWidth: q(r.safeWidth), tension: q(r.tension), progress: q(r.progress), escape: q(r.escape) }
      : null);
    this.hud.score(r.score, r.combo);
    this.hud.counter(`CAUGHT ${r.caught}   Lv.${r.level}`);
    this.hud.clock(countdown(r.timeLeft));
    // (no prompt while she waits: pressing then only scares the fish)
    if (phase === "Bite") this.hud.hint(key("Space"), words("Hook"));
    else if (fighting) this.hud.hint(words("Hold"), key("Space"), words("Reel in"));
    else this.hud.hint();
  }

  /** The rod (or the fish) in her hand as the story holds it, the one before it gone. */
  private async hold(item: CharacterItemState, what: "rod" | "fish") {
    const ask = ++this.holds[what];
    const model = await this.props.copy(item);
    if (!model || !this.running || ask !== this.holds[what]) return;
    if (!attachItem(this.host.player, model, item)) return;
    if (what === "rod") {
      this.rod?.removeFromParent();
      this.rod = model;
      this.rodRest.copy(model.quaternion);
    } else {
      this.fishOnLine?.removeFromParent();
      this.fishOnLine = model;
    }
  }

  /** A nibble: the rod twitches and the bite's sound plays softly, for a moment. */
  private onNibble() {
    this.twitchAt = this.clock;
    AudioMixer.stopAmbience(NIBBLE_BED, 0);
    AudioMixer.startAmbience({ id: NIBBLE_BED, url: se(BITE_SOUND), volume: NIBBLE_VOLUME });
    this.nibbling = true;
  }

  private twitch(dt: number) {
    const t = this.clock - this.twitchAt;
    if (this.nibbling && t >= TWITCH_TIME) {
      AudioMixer.stopAmbience(NIBBLE_BED, 0.15);
      this.nibbling = false;
    }
    if (!this.rod || t > TWITCH_TIME + dt) return;
    const a = t < TWITCH_TIME ? THREE.MathUtils.degToRad(TWITCH_ANGLE * Math.sin((t / TWITCH_TIME) * Math.PI * 2)) : 0;
    this.rod.quaternion.copy(this.rodRest).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), a));
  }

  /** Rod out, line in the water: the story's standing pose with the rod (04311). */
  private onWait() {
    this.fishOnLine?.removeFromParent();
    this.fishOnLine = null;
    this.stopBite();
    void this.hold(this.items.standing, "rod");
    this.act(STAND);
    this.hud.tip(TIP_WAIT, "Wait for the bite");
  }

  private onBite() {
    AudioMixer.stopAmbience(NIBBLE_BED, 0);
    this.nibbling = false;
    AudioMixer.startAmbience({ id: BITE_BED, url: se(BITE_SOUND), volume: 1 });
    this.biting = true;
    this.hud.callout("BITE!", this.round!.biteWindow);
  }

  /** Struck: she snatches the rod up (05270), into her left hand as Hime's. */
  private onFight() {
    void this.hold(this.items.fighting, "rod");
    this.act(SNATCH);
    this.hud.hideCallout();
    this.hud.tip(TIP_LINE, "Keep the marker in the bright band");
  }

  private onEnded() {
    const r = this.round!;
    this.stopBite();
    if (r.lastLoss === "None") {
      AudioMixer.playOneShotSe(CATCH_SOUND, se(CATCH_SOUND));
      this.heldUp = false;
      void this.hold(this.items.fish, "fish");
      this.act(LOOK);
      this.lookAt = this.clock;
      this.hud.shout("CAUGHT", C.pink, r.lastPoints, r.fish.name);
    } else {
      this.hud.hideCallout();
      const [word, cause] = r.lastLoss === "Scared" ? ["TOO SOON", "It swam off"] : r.lastLoss === "Late" ? ["TOO LATE", "It let go"]
        : r.lastLoss === "Snapped" ? ["SNAPPED", "Line too tight"] : ["GOT AWAY", "Line too slack"];
      this.hud.shout(word, C.orange, 0, cause);
    }
  }

  private stopBite() {
    if (!this.biting) return;
    this.biting = false;
    AudioMixer.stopAmbience(BITE_BED, 0.3);
  }

  private onResult() {
    const r = this.round!;
    this.stopBite();
    this.fishOnLine?.removeFromParent();
    this.fishOnLine = null;
    void this.hold(this.items.standing, "rod");
    this.act(STAND);
    this.view.set(null);
    const { best, isNew } = saveBest(BEST_KEY, r.score);
    this.hud.showResult(rank(r.score), "SCORE", number(r.score), number(best), isNew, [
      { label: "CAUGHT", value: number(r.caught) },
      { label: "LEVEL", value: `Lv.${r.level}` },
    ]);
    this.hud.hint();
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

  /** Done here (she's going back): her rod and fish, her motion, the sounds, the lake, the walk's light. */
  cleanup() {
    this.round = null;
    this.stopLoad.abort();
    this.stopBite();
    AudioMixer.stopAmbience(NIBBLE_BED, 0);
    this.rod?.removeFromParent();
    this.fishOnLine?.removeFromParent();
    this.rod = this.fishOnLine = null;
    const p = this.host.player;
    this.acts++;
    p.endAct(); // (her motions let go too, also after a build that never began)
    this.view.set(null);
    this.lake?.dispose();
    this.lake = null;
    // the walk's world and light again (CampusStage's: the live viewer's x flip, its preset)
    useLiveLighting();
    applyLight(DEFAULT_LIGHT);
    void this.props?.dispose();
  }
}

registerMinigame(PLACE_ID, () => new FishParty());
