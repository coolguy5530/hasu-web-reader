import * as THREE from "three";
import { AudioMixer } from "../../../AudioMixerSingleton";
import { applyLight, DEFAULT_LIGHT } from "../../../characters/lightPresets";
import { setToonLighting, setUnityWorldMirror } from "../../../engine/gameToonMaterial";
import { pickStoryMotionClips, type StoryMotionStart } from "../../../engine/storyMotion";
import { STORY_AMBIENT_PROBE } from "../../../engine/storyPropLighting";
import { useLiveLighting } from "../../../live/memberToon";
import { assetUrl } from "../../../remoteAssets";
import type { CharacterItemState, PropState } from "../../../types/scenario";
import { CampusMember } from "../../member";
import { campusCostume } from "../../npcs";
import { CampusMinigame, loadStoryScene, registerMinigame } from "../frame";
import { saveBest, storyPosition, storyShot, storyYaw, placeAsStory, type MinigameKeys } from "../frameParts";
import { HudStore, Watched, countdown, key, words, GAP, number } from "../hud/hudStore";
import { clockSeed } from "../numbers";
import { StoryProps, attachItem } from "../storyProps";
import { TeaRound, fadesPastHalf, showsNumbers, target, ORDERS, POUR_DELAY, type TeaPhase, type TeaTier, rank } from "../teaRules";

/**
 * Tea in the club room (hasu-campus M10a, #37; a port of the Unity walk's TeaParty.cs): a place of its own, built from the
 * story's scene where Kaho brews Kozue a cup (104-ep13-part11, turn 4; storyScene.ts reads it): the club room's set and
 * its whiteboard and chairs where that turn leaves them, the teapot (ppadv740, swapped for ppadv741 with its stream while
 * the tea pours), the cup on its saucer (ppadv737) on the table, the guest's cup and saucer (ppadv014, ppadv705), the
 * motions (pour mot_00_06190, finish 06191, the saucer held 06200 and served 06201, seated 20011, drinking 22850), the
 * pour's and the cup's sounds, the story's cameras and its light (from the camera's side, as each of those lines turns
 * it), and the night sky picture behind (story_bg_image_515).
 *
 * You pour as whoever you walk as, where Kaho stands; the club sits at the table: Kozue in her seat and Ginko in hers, as
 * the scene has them, and two more on the chairs it puts across from them (whoever you aren't, in GUEST_ORDER). The rules
 * are TeaRound's (borrowed: docs/data-not-from-the-dump.md). Space pours while held, A/D picks who to serve, Space serves;
 * Esc goes back to the campus. The scene is drawn as the story reader draws it: in its z-flipped world, the toon shaders
 * lit by the story's light (its rotation and colour at each shot, the story's ambient probe).
 */

export const PLACE_ID = "tea";
const SLUG = "104-ep13-part11";
const TURN = 4;
const KAHO = "花帆", KOZUE = "梢", GINKO = "吟子";
const POUR = "mot_00_06190", FINISH = "mot_00_06191", HOLD = "mot_00_06200", SERVE = "mot_00_06201";
const SIT = "mot_00_20011", DRINK = "mot_00_22850";
/** Her standing between orders: the walk's own standing motion (CampusStage gives her it), as Unity's EndAct went back to. */
const STAND = "mot_00_00010";
const POUR_SOUND = "se_adv_pour_tea_0001", CUP_SOUND = "se_adv_teacup_put_0001";
/** The pour's sound as the scene plays it (se_play volume 0.7, fade 0.7 s; se_stop fade 1 s). */
const POUR_VOLUME = 0.7, POUR_FADE_IN = 0.7, POUR_FADE_OUT = 1;
/** Who sits at the table, first to last (Kozue and Ginko as the scene has them, then The Buds). */
const GUEST_ORDER = [1021, 1041, 1032, 1033, 1031, 1042, 1043, 1051, 1052];
const BEST_KEY = "campus.tea.best";
/** Its one-time tips' ids. */
const TIP_BAND = "tea.band", TIP_NUMBERS = "tea.numbers", TIP_FADE = "tea.fade";
/** How fast she turns to her guest (°/s; Mathf.MoveTowardsAngle's step). */
const TURN_RATE = 240;
/** A seed for the orders (a test's), else the clock's. */
export let fixedSeed: number | null = null;
export const setFixedSeed = (s: number | null) => (fixedSeed = s);

const se = (id: string) => assetUrl(`/assets/sound/effects/${id}.webm`);
const deltaAngle = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;
/** The bearing in Unity's frame (°: Mathf.Atan2(dx, dz)), from one script position to another. */
const bearing = (from: readonly number[], to: readonly number[]) => (Math.atan2(to[0] - from[0], to[2] - from[2]) * 180) / Math.PI;
const AMBIENT = [0, 1, 2].map((c) => STORY_AMBIENT_PROBE[c * 9] - STORY_AMBIENT_PROBE[c * 9 + 6]) as [number, number, number];

/** A moment's camera and light, as the scene has them. */
interface Moment {
  position: [number, number, number];
  rotation: [number, number, number];
  fov: number;
  light: [number, number, number];
  colour: [number, number, number];
}

/** What Tea's own HUD parts show (TeaHud.tsx): the order and the cup; null over the result. */
export interface TeaView {
  cid: number;
  nameJa: string | null;
  nameEn: string;
  tier: TeaTier;
  numbers: boolean;
  patience: number;
  volume: number;
  target: number;
  fade: boolean;
}

export class TeaParty extends CampusMinigame {
  round: TeaRound | null = null;
  readonly hud = new HudStore();
  readonly view = new Watched<TeaView | null>(null);
  seatCids: number[] = [];
  private props!: StoryProps;
  private guests: CampusMember[] = [];
  private seats: { at: [number, number, number]; yaw: number }[] = [];
  private tableCup: THREE.Object3D | null = null;
  private items!: { teapot: CharacterItemState; stream: CharacterItemState; saucer: CharacterItemState; guestCup: CharacterItemState; guestSaucer: CharacterItemState };
  private pourAt!: { position: [number, number, number]; rotation: [number, number, number] };
  private serveTurn = 0;
  private streamAt = 2.5;
  private cupSoundAt = 2.5;
  private finishTime = 1.6;
  private handTime = 5.3;
  private drinkTime = 4.3;
  private overview!: Moment;
  private serveShot!: Moment;
  private resultShot!: Moment;
  private held: THREE.Object3D[] = [];
  private drinking = new Map<CampusMember, { props: THREE.Object3D[]; left: number }>();
  private phaseWas: TeaPhase = "Result";
  private orderWas = -1;
  private gradedWas = 0;
  private streaming = false;
  private pouring = false;
  private cupSounded = false;
  /** Her facing in Unity's frame (°). */
  private yaw = 0;
  /** Bumped by each act asked for: a motion that loads after a later one was asked for is dropped. */
  private acts = new Map<CampusMember, number>();
  private bg: { texture: THREE.Texture; material: THREE.Material } | null = null;

  get running() {
    return this.round !== null;
  }

  protected async build(): Promise<boolean> {
    const scene = await loadStoryScene(SLUG);
    if (!scene) return false;
    // what the scene's turn has: the set as it stands at the line's end (the table's cup is ours each order)
    const set = scene.props(TURN, 999).filter((p) => p.alias !== "saucer03");
    const cup = scene.shown(TURN, "saucer03");
    const teapot = scene.itemOf(KAHO, "teapot"), stream = scene.itemOf(KAHO, "teapot2"), saucer = scene.itemOf(KAHO, "saucer");
    const guestCup = scene.itemOf(KOZUE, "teacup"), guestSaucer = scene.itemOf(KOZUE, "saucer02");
    const pour = scene.placeOf(KAHO, TURN, 3), served = scene.placeOf(KAHO, TURN, 17);
    const kozue = scene.placeOf(KOZUE, TURN, 27), ginko = scene.placeOf(GINKO, TURN, 6);
    if (!set.length || !cup || !teapot || !stream || !saucer || !guestCup || !guestSaucer || !pour || !served || !kozue || !ginko) {
      console.warn(`[campus] ${SLUG} doesn't have the tea scene's staging`);
      return false;
    }
    this.items = { teapot, stream, saucer, guestCup, guestSaucer };
    this.pourAt = pour;
    // when the stream shows after the pour starts, and the cup's sound after the serve does (both 2.5 s in this scene)
    this.streamAt = (scene.itemAt(TURN, KAHO, "teapot2", stream.id) ?? 8) - (scene.motionAt(TURN, KAHO, POUR) ?? 5.5);
    this.cupSoundAt = (scene.soundAt(TURN, CUP_SOUND) ?? 26) - (scene.motionAt(TURN, KAHO, SERVE) ?? 23.5);
    // how far she turns past her guest to hand the saucer over (70° against Kozue's bearing of 43°)
    this.serveTurn = deltaAngle(bearing(pour.position, kozue.position), served.rotation[1]);
    // the story's cameras: every one of this scene's is a 10° two-shot or close-up, none the whole table; the widest, the
    // pour's (her at the pot, Ginko, Kozue and the seat beside her), stands for the table, and the serve's frames Kozue's
    // seat, so it's for a cup served there. The result's: the scene's first shot of its cast (Kaho and Kozue, line 1),
    // clear of the near seat, whose guest leans into the pour's frame as she drinks
    const momentAt = (turn: number, offset: number): Moment => {
      const c = scene.cameraAt(turn, offset) ?? { position: [2, 0.15, -6], rotation: [1, 320, 0], fov: 10 };
      const l = scene.lightAt(turn, offset);
      return { position: c.position, rotation: c.rotation, fov: c.fov, light: l?.rotation ?? c.rotation, colour: l?.color ?? [1, 1, 1] };
    };
    this.overview = momentAt(TURN, 6);
    this.serveShot = momentAt(TURN, 23);
    this.resultShot = momentAt(0, 4);

    this.props = new StoryProps(this.host.loader);
    const host = this.host;
    // the set and the table's cup, the hand props (loaded now, copied as they're handed), the motions' lengths, the sounds
    const placed = await Promise.all([...set, cup].map(async (p: PropState) => {
      const copy = await this.props.copy(p);
      if (copy) placeAsStory(copy, p);
      return copy;
    }));
    // (her motions loaded and retargeted once, kept for the round: talkMotion holds them until the game's over)
    const [, , , , , clips] = await Promise.all([
      ...Object.values(this.items).map((i) => this.props.load(i)),
      Promise.all([FINISH, SERVE, POUR, HOLD, STAND].map((m) => host.player.talkMotion(m))),
    ]) as [unknown, unknown, unknown, unknown, unknown, (THREE.AnimationClip[] | null)[]];
    for (const p of placed.slice(0, -1)) if (p) this.scene.add(p);
    this.tableCup = placed[placed.length - 1];
    if (!this.tableCup) {
      console.warn("[campus] the tea's cup didn't load");
      return false;
    }
    this.scene.add(this.tableCup);
    const length = (c: THREE.AnimationClip[] | null, id: string, or: number) => (c && pickStoryMotionClips(c, id).action?.duration) || or;
    this.finishTime = length(clips[0], FINISH, 1.6);
    this.handTime = length(clips[1], SERVE, 5.3);
    for (const id of [POUR_SOUND, CUP_SOUND]) void fetch(se(id), { cache: "force-cache" }).catch(() => {});
    this.background(scene.backgroundAt(0, 0));

    // the seats: Kozue's and Ginko's as the scene has them, then the two chairs across the table from them
    this.seats = [{ at: kozue.position, yaw: kozue.rotation[1] }, { at: ginko.position, yaw: ginko.rotation[1] }];
    for (const p of set.filter((p) => p.id === "ppadv061_clubroomchair" && Math.abs(p.position[0] - kozue.position[0]) > 0.5).sort((a, b) => b.position[2] - a.position[2]))
      this.seats.push({ at: p.position, yaw: p.rotation[1] });
    const cids = GUEST_ORDER.filter((c) => c !== host.player.cid);
    for (const cid of cids) {
      if (this.guests.length >= this.seats.length) break;
      const m = await CampusMember.build(host.kit, campusCostume(cid));
      if (!m) continue;
      if (!(await m.setIdle(SIT))) {
        m.dispose();
        continue;
      }
      const seat = this.seats[this.guests.length];
      m.placeAt(storyPosition(seat.at), storyYaw([0, seat.yaw, 0]));
      this.scene.add(m.stand, m.shadow);
      this.guests.push(m);
      this.seatCids.push(cid);
    }
    if (!this.guests.length) {
      console.warn("[campus] no one to sit at the table");
      return false;
    }
    // each guest's drink and her seat to go back to, loaded once
    const [drink] = await Promise.all(this.guests.flatMap((g) => [g.talkMotion(DRINK), g.talkMotion(SIT)]));
    this.drinkTime = length(drink, DRINK, 4.3);
    return true;
  }

  /** The scene's background picture where it stands (a sprite there: its size in metres). */
  private background(b: { bgId: string | null; url: string | null; position: number[]; size?: [number, number] } | null) {
    if (!b?.url) return;
    const texture = new THREE.TextureLoader().load(assetUrl(b.url));
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({ map: texture, depthWrite: false });
    const [w, h] = b.size ?? [19.4, 11];
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    plane.name = b.bgId ?? "background";
    // (unturned, as the reader draws it: the plane faces the page's +z, where the story's cameras look from)
    storyPosition(b.position, plane.position);
    plane.renderOrder = -1;
    this.scene.add(plane);
    this.bg = { texture, material };
  }

  begin() {
    // the story's world: z flipped (the toon shaders' light goes through it), the story's light
    setUnityWorldMirror("z");
    this.scene.background = new THREE.Color("#000");
    const p = this.host.player;
    p.wantSpeed = 0;
    this.newRound();
  }

  /** Again (Space, Enter or the result's button): a new round. */
  again = () => {
    if (this.round?.phase === "Result") this.newRound();
  };

  private newRound() {
    this.round = new TeaRound(this.guests.length, this.finishTime, this.handTime, fixedSeed ?? clockSeed());
    this.hud.hideResult();
    this.phaseWas = "Result";
    this.orderWas = -1;
    this.gradedWas = 0;
    this.onOrder();
  }

  update(dt: number, keys: MinigameKeys | null) {
    const r = this.round;
    if (!r) return;
    this.hud.tick(dt);
    this.updateDrinkers(dt);
    for (const g of this.guests) {
      g.wantSpeed = 0;
      g.step(dt);
      g.finish(dt);
    }
    // (the round waits while a menu has the keys)
    if (!keys) return this.face(dt);
    if (r.phase === "Result") {
      if (keys.down("Space", "Enter")) this.newRound();
      return;
    }
    r.update(dt, keys.held("Space"), keys.down("Space"), keys.turn());
    this.show(dt);
  }

  /** The round, shown: what each step starts (motions, props, sounds, camera), then the HUD. */
  private show(dt: number) {
    const r = this.round!;
    if (r.graded !== this.gradedWas) {
      this.gradedWas = r.graded;
      this.onGraded();
    }
    if (r.phase === "Order" && r.orderIndex !== this.orderWas) this.onOrder();
    if (r.phase !== this.phaseWas) {
      if (r.phase === "Pouring") this.act(this.host.player, POUR, Math.max(0, this.streamAt - POUR_DELAY));
      else if (r.phase === "Finishing") this.onFinish();
      else if (r.phase === "Serving") this.onServing();
      else if (r.phase === "Handing") this.onHand();
      else if (r.phase === "Result") this.onResult();
      this.phaseWas = r.phase;
    }
    if (r.phase === "Pouring" && !this.streaming && r.phaseTime > POUR_DELAY) {
      this.streaming = true;
      this.swap(this.items.stream);
      this.startPour();
    }
    if (r.phase === "Handing" && !this.cupSounded && r.phaseTime >= this.cupSoundAt) {
      this.cupSounded = true;
      AudioMixer.playOneShotSe(CUP_SOUND, se(CUP_SOUND));
    }
    this.face(dt);
    if (r.phase !== "Result") {
      const cid = this.seatCids[r.order.seat];
      const guest = this.nameOf(cid);
      // (rounded to what the HUD can show, so it's drawn again only when that changes)
      this.view.set({
        cid, nameJa: guest.ja, nameEn: guest.en, tier: r.order.tier, numbers: showsNumbers(r.orderIndex),
        patience: Math.round((r.patience / r.patienceMax) * 200) / 200, volume: Math.round(r.volume * 2) / 2,
        target: target(r.order.tier), fade: fadesPastHalf(r.orderIndex),
      });
      if (r.phase === "Order") this.hud.hint(words("Hold"), key("Space"), words("Pour"));
      else if (r.phase === "Pouring") this.hud.hint(words("Let go to stop"));
      else if (r.phase === "Serving") this.hud.hint(key("A"), key("D"), words("Guest"), GAP, key("Space"), words(`Serve ${this.nameOf(this.seatCids[r.chosen]).en}`));
      else this.hud.hint();
    }
    this.hud.score(r.score, r.streak);
    this.hud.counter(`CUP ${Math.min(r.orderIndex + 1, ORDERS)} / ${ORDERS}`);
    this.hud.clock(countdown(r.timeLeft));
  }

  /** She faces the cup while pouring and turns to her guest (past her, as the story hands it over) to serve. */
  private face(dt: number) {
    const r = this.round!;
    const serving = r.phase === "Serving" || r.phase === "Handing";
    const want = serving ? bearing(this.pourAt.position, this.seats[r.chosen].at) + this.serveTurn : this.pourAt.rotation[1];
    const d = deltaAngle(this.yaw, want);
    this.yaw += Math.sign(d) * Math.min(Math.abs(d), TURN_RATE * dt);
    const p = this.host.player;
    p.yaw = p.wantYaw = storyYaw([0, this.yaw, 0]);
  }

  /** Her guest's names: the talks' (English and as the message window writes it), Kozue's ours (she isn't in them). */
  nameOf(cid: number): { en: string; ja: string | null } {
    const n = this.host.member?.(cid);
    return n ?? (cid === 1021 ? { en: "Kozue", ja: KOZUE } : { en: String(cid), ja: null });
  }

  private onOrder() {
    const r = this.round!;
    this.orderWas = r.orderIndex;
    // (a tip at the order it's wanted: the band on the first, the readout gone on the third, the tea hidden on the fifth)
    if (r.orderIndex === 0) this.hud.tip(TIP_BAND, "Let go inside the bright band");
    else if (r.orderIndex === 2) this.hud.tip(TIP_NUMBERS, "No ml readout from here");
    else if (r.orderIndex === 4) this.hud.tip(TIP_FADE, "The tea hides past half now");
    const p = this.host.player;
    this.rest(p);
    this.dropHeld();
    void this.hand(this.items.teapot);
    if (this.tableCup) this.tableCup.visible = true;
    p.placeAt(storyPosition(this.pourAt.position), storyYaw(this.pourAt.rotation));
    this.yaw = this.pourAt.rotation[1];
    this.streaming = false;
    this.shot(this.overview);
  }

  private onFinish() {
    if (this.streaming) this.swap(this.items.teapot);
    this.streaming = false;
    this.stopPour();
    this.act(this.host.player, FINISH);
  }

  private onServing() {
    this.dropHeld();
    if (this.tableCup) this.tableCup.visible = false;
    void this.hand(this.items.saucer);
    this.act(this.host.player, HOLD);
    this.shot(this.overview);
  }

  private onHand() {
    this.cupSounded = false;
    this.act(this.host.player, SERVE);
    if (this.round!.chosen === 0) this.shot(this.serveShot);
  }

  private onGraded() {
    const r = this.round!;
    const g = r.lastGrade!;
    if (g === "Perfect") this.hud.judge("perfect", r.lastPoints);
    else if (g === "Good") this.hud.judge("good", r.lastPoints);
    else this.hud.judge("miss", 0, g === "Miss" ? `${Math.ceil(Math.abs(r.lastOff))} ml ${r.lastOff > 0 ? "over" : "short"}` : g === "Spilled" ? "Spilled" : g === "Late" ? "Too slow" : "Wrong guest");
    if (this.streaming) {
      this.swap(this.items.teapot);
      this.streaming = false;
    }
    this.stopPour();
    // whoever got the cup drinks it: the guest's cup and saucer in her hands, as Kozue's are
    if (r.servedSeat < 0 || r.servedSeat >= this.guests.length) return;
    this.dropHeld();
    const guest = this.guests[r.servedSeat];
    for (const p of this.drinking.get(guest)?.props ?? []) p.removeFromParent();
    const entry = { props: [] as THREE.Object3D[], left: this.drinkTime + 1 };
    this.drinking.set(guest, entry);
    for (const item of [this.items.guestCup, this.items.guestSaucer]) {
      void this.props.copy(item).then((model) => {
        if (!model || this.drinking.get(guest) !== entry) return;
        if (attachItem(guest, model, item)) entry.props.push(model);
      });
    }
    this.act(guest, DRINK);
    this.shot(this.overview);
  }

  /** A guest who's drunk her tea puts it down and sits as she did. */
  private updateDrinkers(dt: number) {
    for (const [g, d] of this.drinking) {
      if ((d.left -= dt) > 0) continue;
      for (const p of d.props) p.removeFromParent();
      this.rest(g);
      this.drinking.delete(g);
    }
  }

  private onResult() {
    const r = this.round!;
    this.rest(this.host.player);
    this.dropHeld();
    if (this.tableCup) this.tableCup.visible = false;
    this.stopPour();
    this.view.set(null);
    const { best, isNew } = saveBest(BEST_KEY, r.score);
    this.hud.showResult(rank(r.score), "SCORE", number(r.score), number(best), isNew, [
      { hantei: "perfect", value: number(r.perfects) },
      { hantei: "good", value: number(r.goods) },
      { hantei: "miss", value: number(r.orderIndex - r.perfects - r.goods) },
    ]);
    this.hud.hint();
    this.shot(this.resultShot);
  }

  /** A motion from the story on one of the cast: its @a, then its @l (Unity's Act), `from` s in. */
  private act(m: CampusMember, id: string, from = 0) {
    const ask = (this.acts.get(m) ?? 0) + 1;
    this.acts.set(m, ask);
    const start: StoryMotionStart = { state: "action", blend: true, ...(from > 0 ? { elapsedSec: from } : {}) };
    void m.talkMotion(id).then((clips) => {
      if (clips && this.acts.get(m) === ask && this.running) m.act(clips, id, start);
    });
  }

  /**
   * Back to standing (her) or sitting (a guest), as Unity's EndAct went back to her idle: played as a story motion's loop,
   * so the round's motions stay loaded (CampusMember.endAct lets them go).
   */
  private rest(m: CampusMember) {
    if (!m.inAct) return;
    const id = m === this.host.player ? STAND : SIT;
    const ask = (this.acts.get(m) ?? 0) + 1;
    this.acts.set(m, ask);
    void m.talkMotion(id).then((clips) => {
      if (clips && this.acts.get(m) === ask && this.running) m.act(clips, id, { state: "loop", blend: true });
    });
  }

  /** Out of the story's motions altogether, back to her own (the game's over). */
  private endAct(m: CampusMember) {
    this.acts.set(m, (this.acts.get(m) ?? 0) + 1);
    if (m.inAct) m.endAct();
  }

  private startPour() {
    if (this.pouring) return;
    this.pouring = true;
    AudioMixer.startAmbience({ id: POUR_SOUND, url: se(POUR_SOUND), volume: POUR_VOLUME }, POUR_FADE_IN);
  }

  private stopPour(fade = POUR_FADE_OUT) {
    if (!this.pouring) return;
    this.pouring = false;
    AudioMixer.stopAmbience(POUR_SOUND, fade);
  }

  private shot(m: Moment) {
    storyShot(this.camera, m);
    setToonLighting({ lightEulerUnity: m.light, color: m.colour, ambientSH: AMBIENT });
  }

  private async hand(item: CharacterItemState) {
    const model = await this.props.copy(item);
    if (!model || !this.running) return;
    if (attachItem(this.host.player, model, item)) this.held.push(model);
  }

  private swap(item: CharacterItemState) {
    this.dropHeld();
    void this.hand(item);
  }

  private dropHeld() {
    for (const m of this.held) m.removeFromParent();
    this.held = [];
  }

  /** Done here (she's going back): her hand props, her motion, the pour's sound, the cast, the walk's light. */
  cleanup() {
    this.round = null;
    this.dropHeld();
    const p = this.host.player;
    this.endAct(p);
    this.stopPour(0);
    for (const d of this.drinking.values()) for (const m of d.props) m.removeFromParent();
    this.drinking.clear();
    for (const g of this.guests) g.dispose();
    this.guests = [];
    this.view.set(null);
    // the walk's world and light again (CampusStage's: the live viewer's x flip, its preset)
    useLiveLighting();
    applyLight(DEFAULT_LIGHT);
    this.bg?.texture.dispose();
    this.bg?.material.dispose();
    this.bg = null;
    void this.props?.dispose();
  }
}

registerMinigame(PLACE_ID, () => new TeaParty());
