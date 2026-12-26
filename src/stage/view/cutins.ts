/**
 * What a used card shows (client 5.1.0): it flies from the hand to the middle and flashes (QuestLiveCardActionView 0x43184E0), its
 * skill's window slides in at the right with its name and its own dancer (QuestLiveSkillActionView 0x431C40C), and a special appeal
 * takes the whole stage (QuestLiveSkillCutIn 0x431CDA0..0x431F470).
 */
import type { CardDef } from "../engine/data";
import type { Live } from "../engine/live";
import type { CardModel, SkillModel } from "../engine/cards";
import { Cutin } from "./cutin";
import { loadDancer, SpineMesh, type DancerModel } from "./spine";
import { jump, mix, outQuad } from "./tween";
import type { CardPictures } from "./ui/cards";
import type { RGBA } from "./ui/data";
import { cardGauge, type CardGauge } from "../engine/cardGauge";
import { gaugeNodes } from "./ui/gauge";
import { showCard, type Face } from "./ui/hand";
import type { Screen, UiNode } from "./ui/screen";
import { en } from "../english";

type V3 = [number, number, number];
/** MoveDuration of both, LayerChangeDelay, WindowMoveDuration, FadeDuration */
const MOVE = 0.25;
const BEHIND_AT = 0.1375;
const NO_DANCER = 5;
const FADE = 0.25;
/** the window's and the name's places, and the name's outline in each mood */
const WINDOW = [1.6, -1.44, -1.6];
const NAME = [-6.24, -3.04];
const OUTLINE: RGBA[] = [[0xe6, 0x2d, 0x86, 255], [0x1c, 0xe8, 0x8f, 255], [0x37, 0x46, 0x85, 255]].map((c) => c.map((v) => v / 255) as RGBA);
const JUMP = 2;
/** SetSkillActionViewPosition: a newer window pushes the older ones up */
const FIRST = 0.2;
const APART = 2.2;
const WINDOW_ORDER = -211;
/** how many cards' own dancers stay loaded besides the ones on stage */
const KEEP = 5;

const TAP_LAYER = 224605143;

class CardAction {
  private t = Infinity;
  private from: V3 = [0, 0, 0];
  private turn = 0;
  private then: ((at: V3) => void) | null = null;
  private readonly face: Face;
  private readonly body: UiNode;
  private readonly root: UiNode;
  private readonly flash: UiNode;
  private readonly length: number;

  constructor(readonly node: UiNode, private readonly pictures: CardPictures) {
    const view = node.find("SpriteCardView");
    this.body = view;
    this.root = view.find("CardRoot");
    this.flash = view.find("questlive_skill_deck_flash");
    this.length = this.flash.def.ps!.len!;
    this.face = { art: this.root.find("CardCharacter"), frame: this.root.find("CardFrame"), icon: this.root.find("SkillIcon"), cost: this.root.find("SkillCost"), gauge: gaugeNodes(this.root) };
    node.active = false;
  }
  play(card: CardModel, cost: number, at: V3, turn: number, then: (at: V3) => void, gauge?: CardGauge | null): void {
    this.end();
    showCard(this.face, card, this.pictures, cost, gauge);
    this.root.active = true;
    this.node.active = true;
    [this.from, this.turn, this.then] = [at, turn > 180 ? turn - 360 : turn, then];
    this.order(TAP_LAYER, 1);
    this.t = 0;
    this.update(0);
  }
  private order(layer: number, order: number): void {
    this.root.sort = [layer, order];
    this.flash.sort = [layer, order + 10];
  }
  update(dt: number): void {
    if (this.t === Infinity) return;
    const before = this.t;
    const t = (this.t += dt);
    const passed = (at: number) => before < at && t >= at;
    const k = outQuad(t / MOVE);
    const { node } = this;
    [node.x, node.y, node.z] = [0, 1, 2].map((i) => mix(this.from[i], 0, k)) as V3;
    node.turn = [0, 0, mix(this.turn, 0, k)];
    if (passed(BEHIND_AT)) this.order(0, -200);
    if (passed(MOVE)) for (const n of this.flash.all()) n.ps?.start();
    if (passed(MOVE + this.length / 2)) this.hand();
    if (t >= MOVE + this.length) this.end();
  }
  /** the card goes, its skill starts */
  private hand(): void {
    this.root.active = false;
    const { then } = this;
    this.then = null;
    then?.([this.node.x, this.node.y, this.node.z]);
  }
  end(): void {
    if (this.t === Infinity) return;
    this.hand();
    this.t = Infinity;
    for (const n of this.body.all()) n.ps?.clear();
    this.node.active = false;
  }
}

/** QuestLiveSkillCutIn.SkillEffectStack: a look has three cut-ins, the next one only when the ones before are in use */
class Effects {
  private readonly free: Cutin[] = [];
  private made = 0;
  constructor(private readonly look: number) {
    void this.more();
  }
  private async more(): Promise<void> {
    if (this.made >= 3) return;
    this.free.push(await Cutin.load(`skill_effect_${this.look}_${++this.made}`));
  }
  take(): Cutin | null {
    const c = this.free.pop() ?? null;
    if (!this.free.length && !c) void this.more();
    return c;
  }
  give(c: Cutin): void {
    this.free.push(c);
  }
}

class SkillAction {
  t = Infinity;
  private length = NO_DANCER;
  private from: V3 = [0, 0, 0];
  private playing: { cutin: Cutin; back: () => void } | null = null;
  private readonly window: UiNode;
  private readonly moods: UiNode[];
  private readonly name: UiNode;
  readonly parent: UiNode;
  private slide: { from: number; to: number; t: number } | null = null;
  private mood = 0;

  constructor(readonly node: UiNode) {
    this.window = node.find("SkillWindow");
    this.moods = ["Happy", "Neutral", "Mellow"].map((m) => this.window.find(`SkillWindow${m}`));
    this.parent = node.find("SkillParent");
    this.name = node.find("SkillName");
    node.active = false;
  }
  get active(): boolean {
    return this.node.active;
  }
  /** SetLocalMove, or at once */
  to(y: number, order: number, move: boolean): void {
    this.parent.sort = [0, order];
    if (move) this.slide = { from: this.node.y, to: y, t: 0 };
    else {
      this.slide = null;
      this.node.y = y;
    }
  }
  /** its SkillParent in the world */
  private get place(): V3 {
    const m = this.node.parent!;
    return [m.x + this.node.x + this.parent.x, m.y + this.node.y + this.parent.y, 0];
  }
  play(name: string, mood: number, at: V3, dancer: { cutin: Cutin; mesh: SpineMesh; back: () => void } | null): void {
    this.end();
    this.node.active = true;
    this.mood = mood - 1;
    this.moods.forEach((n, i) => {
      n.active = i === mood - 1;
      n.spr!.color = [1, 1, 1, 1];
    });
    this.name.txt!.text = en(name);
    this.name.txt!.outline = OUTLINE[mood - 1];
    this.name.txt!.color = [1, 1, 1, 1];
    this.playing = dancer;
    this.length = NO_DANCER;
    if (dancer) {
      const { cutin, mesh } = dancer;
      this.length = cutin.length;
      const p = this.place;
      this.from = [(at[0] - p[0]) / this.parent.scale[0], (at[1] - p[1]) / this.parent.scale[1], at[2]];
      mesh.state.clearTracks();
      mesh.skeleton.setToSetupPose();
      mesh.update(0);
      cutin.wait();
      cutin.root.spine = { mesh, order: [0, -1] };
      cutin.root.parent = this.parent;
      this.parent.children.splice(0, Infinity, cutin.root);
    }
    this.t = 0;
    this.update(0, 0.01);
  }
  update(dt: number, unit: number): void {
    const { slide } = this;
    if (slide) {
      slide.t += dt;
      this.node.y = mix(slide.from, slide.to, outQuad(slide.t / MOVE));
      if (slide.t >= MOVE) this.slide = null;
    }
    if (this.t === Infinity) return;
    const before = this.t;
    const t = (this.t += dt);
    const k = outQuad(t / MOVE);
    this.window.x = t < MOVE ? mix(WINDOW[0], WINDOW[1], k) : mix(WINDOW[1], WINDOW[2], outQuad((t - MOVE) / this.length));
    this.name.x = mix(NAME[0], NAME[1], k);
    if (this.playing) {
      const { cutin } = this.playing;
      [cutin.root.x, cutin.root.y, cutin.root.z] = jump(this.from, [0, 0, 0], JUMP, t / MOVE);
      const [x, y] = this.place;
      const [sx, sy] = this.parent.scale;
      const at = { p: [x, y, 0] as V3, q: [0, 0, 0, 1] as [number, number, number, number], s: [sx, sy, 1] as V3, m: [sx, 0, 0, 0, sy, 0, 0, 0, 1] };
      cutin.screen.unit = unit;
      if (before < MOVE && t >= MOVE) {
        const { mesh } = cutin.root.spine!;
        // over its "mask", which has no weight (maskAlpha is never set)
        mesh.state.setAnimation(1, "mask", true).alpha = 0;
        cutin.play(mesh);
        cutin.root.spine = { mesh, order: [0, -1] };
      }
      if (t >= MOVE) cutin.update(before < MOVE ? t - MOVE : dt, at);
      else cutin.root.place(at);
      if (t >= MOVE + this.length) this.let();
    }
    const gone = outQuad((t - MOVE - this.length) / FADE);
    this.moods[this.mood].spr!.color[3] = 1 - gone;
    this.name.txt!.color[3] = 1 - gone;
    if (t >= MOVE + this.length + FADE) this.end();
  }
  private let(): void {
    this.parent.children.length = 0;
    this.playing?.back();
    this.playing = null;
  }
  end(): void {
    if (this.t === Infinity) return;
    this.let();
    this.t = Infinity;
    this.node.active = false;
  }
}

export class CutIns {
  /** what's drawn, in the UI camera's world */
  readonly root: UiNode;
  private readonly cards: CardAction[];
  private readonly skills: SkillAction[];
  private readonly manager: UiNode;
  private nextCard = 0;
  private nextSkill = 0;
  private enabled = true;
  private readonly effects = new Map<number, Effects>();
  private readonly appeals = new Map<string, Cutin>();
  private appeal: Cutin | null = null;
  /** the cards' own dancers, the last used last */
  private readonly models = new Map<string, Promise<DancerModel>>();
  private readonly ready = new Map<string, DancerModel>();
  private readonly idle = new Map<string, SpineMesh[]>();
  private live: Live | null = null;

  constructor(private readonly screen: Screen, pictures: CardPictures, private readonly stage: Map<string, DancerModel>, private readonly onSound: (cue: string) => void) {
    this.root = screen.nodes.find((n) => n.name === "SkillCutIn")!;
    this.cards = this.root.find("CardActionManager").children.map((n) => new CardAction(n, pictures));
    this.manager = this.root.find("SkillActionManager");
    this.skills = this.manager.children.map((n) => new SkillAction(n));
  }

  /** The looks a deck's skills have, and its special appeals'. */
  async prepare(looks: number[], appeals: number[]): Promise<void> {
    for (const look of looks) if (!this.effects.has(look)) this.effects.set(look, new Effects(look));
    await Promise.all(appeals.map(async (look) => {
      const name = `special_appeal_effect_${look}`;
      if (!this.appeals.has(name)) this.appeals.set(name, await Cutin.load(name));
    }));
  }

  bind(live: Live, place: (card: CardModel) => { x: number; y: number; turn: number } | null): void {
    this.live = live;
    this.enable(false);
    this.enabled = true;
    this.appeal = null;
    // it flies with the gauge it was played with (GetGaugeTmpValue)
    let gauge: CardGauge | null = null;
    live.on.cardUse.subscribe((card) => (gauge = cardGauge(card)));
    live.on.cardUsed.subscribe(({ card, cost }) => {
      const at = place(card);
      if (!at || !this.enabled) return;
      const { unit } = this.screen;
      const view = this.cards[this.nextCard];
      this.nextCard = (this.nextCard + 1) % this.cards.length;
      const { skill } = card; // now: using it may turn the card's mode, and its skill with it
      view.play(card, cost, [at.x * unit, at.y * unit, 0], at.turn, (p) => this.skill(card, skill, p), gauge);
    });
    live.on.appealUsed.subscribe((skill) => this.special(skill));
  }

  // --- the used cards' dancers
  private key(c: CardDef): string | null {
    return c.spine ? `${String(c.chara).padStart(4, "0")}_${String(c.spine).padStart(3, "0")}` : null;
  }
  private follow(): void {
    for (const c of this.live!.hand.cards) {
      const key = this.key(c.def);
      if (!key || this.stage.has(key) || this.models.has(key)) continue;
      const load = loadDancer(key);
      this.models.set(key, load);
      load.then((m) => this.models.get(key) === load && this.ready.set(key, m), () => this.models.delete(key));
    }
    // the ones not in the hand or on the screen go, the oldest first
    const held = new Set(this.live!.hand.cards.map((c) => this.key(c.def)));
    for (const key of this.models.keys()) {
      if (this.models.size <= Math.max(KEEP, held.size + 2)) break;
      if (held.has(key) || !this.ready.has(key) || this.busy.has(key)) continue;
      for (const s of this.idle.get(key) ?? []) s.dispose();
      for (const map of this.ready.get(key)!.maps) {
        this.screen.batch.forget(map);
        map.dispose();
      }
      this.models.delete(key);
      this.ready.delete(key);
      this.idle.delete(key);
    }
  }
  private readonly busy = new Set<string>();

  private skill(card: CardModel, skill: SkillModel | null, at: V3): void {
    if (!this.enabled || !skill) return;
    const n = this.skills.length;
    const i = this.nextSkill;
    this.nextSkill = (i + 1) % n;
    this.skills[i].to(FIRST, WINDOW_ORDER, false);
    for (let k = 1; k < n; k++) {
      const s = this.skills[(i - k + n) % n];
      if (!s.active) break;
      s.to(k * APART + FIRST, WINDOW_ORDER - k, true);
    }
    const key = this.key(card.def);
    const model = key ? this.stage.get(key) ?? this.ready.get(key) : undefined;
    const effects = this.effects.get(skill.data.look);
    const cutin = model && effects ? effects.take() : null;
    let dancer: Parameters<SkillAction["play"]>[3] = null;
    if (cutin && key && model) {
      const spare = this.idle.get(key) ?? [];
      this.idle.set(key, spare);
      const mesh = spare.pop() ?? new SpineMesh(model, "default");
      this.busy.add(key);
      dancer = { cutin, mesh, back: () => {
        spare.push(mesh);
        this.busy.delete(key);
        effects!.give(cutin);
      } };
    }
    this.skills[i].play(skill.data.name, card.def.mood, at, dancer);
  }

  /** PlaySpecialSkill: the live's own camera goes off, the cards' actions stop, and only the special appeal shows till it's over */
  private special(skill: SkillModel): void {
    // (one a skill added has none: PlaySpecialSkill 0x431EDE0 finds no cut-in readied for its card, and returns)
    if (!this.enabled || this.appeal) return;
    const cutin = this.appeals.get(`special_appeal_effect_${skill.data.look}`);
    if (!cutin) return;
    this.enable(false);
    this.appeal = cutin;
    cutin.play();
    this.onSound(`se_quest_spappeal_${skill.data.look}`);
  }
  /** nothing of the kind while the rest of a live is skipped */
  quiet(on: boolean): void {
    if (on) this.appeal = null;
    this.enable(!on);
  }
  private enable(on: boolean): void {
    this.enabled = on;
    if (on) return;
    for (const c of this.cards) c.end();
    for (const s of this.skills) s.end();
  }
  /** a special appeal has the stage */
  get takesStage(): Cutin | null {
    return this.appeal;
  }

  update(dt: number, width: number): void {
    if (!this.live) return;
    this.follow();
    const { unit } = this.screen;
    this.manager.x = (width / 2) * unit; // Initialize: to the screen's right edge
    for (const c of this.cards) c.update(dt);
    for (const s of this.skills) s.update(dt, unit);
    const { appeal } = this;
    if (!appeal) return;
    appeal.screen.unit = unit;
    appeal.update(dt);
    if (appeal.over) {
      this.appeal = null;
      this.enable(true);
    }
  }
  dispose(): void {
    for (const c of this.appeals.values()) c.dispose();
    for (const list of this.idle.values()) for (const s of list) s.dispose();
  }
}
