/**
 * The hand of cards: QuestLiveDeckManager's fan, QuestLiveCardButton's moves and QuestLiveDeckInput's touch (client 5.1.0).
 * Places 0x42EF89C, 0x4315568; choosing 0x4311538; touch 0x4311110, 0x431165C, 0x4310FE0; the mask 0x42EF5C8; the mood's glow 0x431574C.
 */
import { cardGauge } from "../../engine/cardGauge";
import type { CardModel } from "../../engine/cards";
import type { Live } from "../../engine/live";
import { SWITCH_OUT } from "../../engine/deck";
import { mix, outQuad } from "../tween";
import type { CardPictures } from "./cards";
import { number } from "./digits";
import { gaugeNodes, showGauge, type GaugeNodes } from "./gauge";
import type { Screen, Script, UiNode } from "./screen";
import { en } from "../../english";

/** ViewPositionRadius, ViewStepAngle, twice ViewMaxAngle, ViewSelectY, ViewDrawY, MoveDuration */
const RADIUS = 1492.8203125;
const STEP = 0.122173049;
const SPREAD = 0.52359879;
const LIFT = 50;
const DRAWN_FROM = -150;
const MOVE = 0.15;
const outSine = (t: number) => Math.sin((Math.min(1, t) * Math.PI) / 2);

/** What fills a card's face, on the hand's cards and on the ones that act on the stage */
export interface Face { art: UiNode; frame: UiNode; icon: UiNode; cost: UiNode; gauge: GaugeNodes }

/** a CardView's parts by their names */
export const faceOf = (view: UiNode): Face => ({ art: view.find("ImageCardCharacter"), frame: view.find("ImageCardFrame"), icon: view.find("ImageSkillIcon"), cost: view.find("TextSkillCost"), gauge: gaugeNodes(view) });

export function showCard(face: Face, card: CardModel, pictures: CardPictures, cost = card.cost, gauge = cardGauge(card)): void {
  const c = card.def;
  const set = (n: UiNode, p: ReturnType<CardPictures["art"]>) => {
    const s = n.img ?? n.spr!;
    s.sprite = p;
    s.on = !!p;
  };
  set(face.art, pictures.art(c));
  set(face.frame, pictures.frame(c, card.live.set));
  set(face.icon, pictures.icon(card.skill?.data.icon ?? 0));
  face.cost.txt!.digits = pictures.costDigits(c);
  face.cost.txt!.text = number(cost);
  showGauge(face.gauge, card, pictures.gauge, gauge);
}

class Button {
  card: CardModel | null = null;
  draws = 0;
  angle = 0;
  /** RadiusAdd: how far a finger has pulled it up */
  pull = 0;
  private radius = RADIUS;
  private from: { x: number; y: number; turn: number; t: number } | null = null;
  private x = 0;
  private y = 0;
  private turnTo = 0;
  /** choosing a card again is allowed while it still rises */
  selecting = false;
  private cost = -1;
  /** the skill it shows: a mode's change can give the card its other one */
  private skill: CardModel["skill"] = null;
  private pulse = 0;
  readonly face: Face;
  private readonly view: UiNode;
  private readonly mask: UiNode;
  private readonly glow: UiNode[];
  private readonly blinks: UiNode[][];
  private mood = "";

  constructor(readonly node: UiNode, script: Script, view: Script, moods: Script[]) {
    this.view = view.node;
    this.face = { art: view.to("_imageCardCharacter"), frame: view.to("_imageCardFrame"), icon: view.to("_imageSkillIcon"), cost: view.to("_textSkillCost"), gauge: gaugeNodes(view.node) };
    this.mask = view.to("_imageCardMask");
    this.glow = script.list("_flashEffects");
    this.blinks = this.glow.map((g) => moods.find((m) => m.node === g)!.list("_blinkParticles"));
    this.flash = script.to("_flashEffectSortingGroup");
    node.active = false;
    for (const g of this.glow) this.stop(g);
  }
  private readonly flash: UiNode;

  get moving(): boolean {
    return !!this.from;
  }
  setup(card: CardModel, pictures: CardPictures): void {
    this.card = card;
    this.draws = card.draws;
    this.cost = card.cost;
    this.mood = "";
    this.skill = card.skill;
    this.from = null;
    this.out = null;
    this.pull = 0;
    showCard(this.face, card, pictures);
    this.node.active = true;
  }
  reset(): void {
    this.card = null;
    this.node.active = false;
  }
  order(i: number): void {
    const o = i * 2 + 20;
    this.view.sort = [this.view.sort![0], o];
    this.flash.sort = [this.flash.sort![0], o + 1];
  }
  /** SetViewAnimation / SetViewPosition */
  place(angle: number, selected: boolean, how: "at once" | "move" | "draw", selecting = false): void {
    this.angle = angle;
    if (how === "draw") {
      this.radius = RADIUS + DRAWN_FROM;
      this.put(false);
    }
    this.radius = RADIUS + (selected ? LIFT : 0);
    this.put(how !== "at once");
    this.selecting = selecting;
  }
  put(move: boolean): void {
    const r = this.radius + this.pull;
    this.x = r * Math.sin(this.angle);
    this.y = r * Math.cos(this.angle) - RADIUS;
    this.turnTo = (this.angle * -180) / Math.PI;
    const n = this.node;
    if (move) this.from = { x: n.x, y: n.y, turn: n.turn[2], t: 0 };
    else {
      this.from = null;
      n.x = this.x;
      n.y = this.y;
      n.turn = [0, 0, this.turnTo];
    }
  }
  /** SetSwitchDeckAnimation (0x42EFD88): to the middle and upright, then straight down out of sight; `t` seconds into it */
  leave(t: number): void {
    const n = this.node;
    if (!this.out) this.out = { x: n.x, y: n.y, turn: n.turn[2] };
    this.from = null;
    const a = outQuad(Math.min(1, t / (SWITCH_OUT / 2)));
    const b = outQuad(Math.min(1, Math.max(0, t / (SWITCH_OUT / 2) - 1)));
    n.x = mix(this.out.x, 0, a);
    n.y = mix(this.out.y, 0, a) - RADIUS * b;
    n.turn = [0, 0, mix(this.out.turn, 0, a)];
  }
  private out: { x: number; y: number; turn: number } | null = null;
  /** true when it has come to show another skill */
  changed(pictures: CardPictures): boolean {
    const { card } = this;
    if (!card || card.skill === this.skill) return false;
    this.skill = card.skill;
    showCard(this.face, card, pictures);
    return true;
  }
  update(dt: number, live: Live, pictures: CardPictures): void {
    const { from, node, card } = this;
    if (from) {
      from.t += dt;
      const t = outSine(from.t / MOVE);
      node.x = mix(from.x, this.x, t);
      node.y = mix(from.y, this.y, t);
      node.turn = [0, 0, mix(from.turn, this.turnTo, t)];
      if (from.t >= MOVE) {
        this.from = null;
        this.selecting = false;
      }
    }
    if (!card) return;
    showGauge(this.face.gauge, card, pictures.gauge);
    if (card.cost !== this.cost) {
      this.cost = card.cost;
      this.face.cost.txt!.text = number(card.cost);
    }
    // the dark veil: over a card that costs too much, or all of them for the skill's cooldown; red and beating while mental is down
    const img = this.mask.img!;
    if (live.mental.isDown) {
      this.pulse += dt;
      const t = this.pulse % 2;
      const k = t < 1 ? t : 2 - t;
      const q = k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k); // InOutQuad, a second each way
      img.color = [1, 0, 0, mix(0.5, 0.375, q)];
      this.veil(true, -1);
    } else {
      this.pulse = 0;
      img.color = [0, 0, 0, 0.5];
      if (!live.ap.pays(card.cost)) this.veil(true, -1);
      else if (live.hand.cooldown > 0) this.veil(true, live.hand.cooldown / live.hand.cooldownLength);
      else this.veil(false, -1);
    }
    this.glowFor(live.mood);
  }
  private veil(on: boolean, fill: number): void {
    this.mask.active = on;
    this.mask.img!.fill = fill < 0 ? 1 : fill;
    this.mask.img!.radial = fill >= 0;
  }
  /** UpdateFlashEffect: the card shines when the mood is its own, the more the further the mood is */
  private glowFor(mood: number): void {
    const own = this.card!.def.mood;
    let v = mood;
    if (mood < 0) v = own === 1 ? 0 : -mood;
    else if (own === 3) v = 0;
    const level = v >= 50 ? 3 : v >= 25 ? 2 : 0;
    const key = `${own}:${level}`;
    if (key === this.mood) return;
    this.mood = key;
    this.glow.forEach((g, i) => {
      if (!level || i !== own - 1) return this.stop(g);
      g.ps?.play();
      const blink = this.blinks[i];
      blink.forEach((b, k) => (k < (level === 3 ? 4 : 2) ? b.ps?.play() : b.ps?.stop()));
    });
  }
  private stop(g: UiNode): void {
    for (const n of g.all()) n.ps?.stop();
  }
}

export class HandView {
  readonly buttons: Button[];
  selected = -1;
  private readonly note: UiNode;
  private readonly words: UiNode;
  private live!: Live;
  private phase: "none" | "tap" | "move" = "none";
  private start: [number, number] = [0, 0];
  private pressed = -1;

  constructor(private readonly screen: Screen, private readonly pictures: CardPictures) {
    const deck = screen.script("QuestLiveDeckManager");
    const scripts = screen.scripts("QuestLiveCardButton");
    const views = screen.scripts("CardView");
    const moods = screen.scripts("QuestLiveHandCardMoodEffect");
    this.buttons = deck.list("_liveCardButtonArray").map((n) => {
      const s = scripts.find((x) => x.node === n)!;
      const v = views.find((x) => x.node === s.to("_cardView"))!;
      return new Button(n, s, v, moods);
    });
    this.note = deck.to("_skillDescription");
    this.words = deck.to("_textSkillDescription");
    this.note.active = false;
  }

  /** where a card of the hand is on the canvas */
  where(card: CardModel): { x: number; y: number; turn: number } | null {
    const b = this.buttons.find((x) => x.card === card);
    return b ? { x: b.node.m[4], y: b.node.m[5], turn: b.node.turn[2] } : null;
  }

  bind(live: Live): void {
    this.live = live;
    this.selected = -1;
    this.note.active = false;
    for (const b of this.buttons) b.reset();
    live.hand.cards.forEach((c, i) => this.buttons[i].setup(c, this.pictures));
    this.lay("at once");
  }
  private angles(): [number, number] {
    const n = this.live.hand.cards.length - 1;
    return n * STEP < SPREAD ? [-n * STEP * 0.5, STEP] : [-SPREAD / 2, SPREAD / n];
  }
  private lay(how: "at once" | "move", drawn: Set<number> = new Set()): void {
    const [a, step] = this.angles();
    const n = this.live.hand.cards.length;
    for (let i = 0; i < n; i++) this.buttons[i].place(a + step * i, i === this.selected, drawn.has(i) ? "draw" : how);
    this.sort();
  }
  private sort(): void {
    const n = this.live.hand.cards.length;
    for (let i = 0; i < n; i++) if (i !== this.selected) this.buttons[i].order(i);
    if (this.selected >= 0) this.buttons[this.selected].order(n);
  }

  /** The hand changed: cards that stayed slide to their places, new ones come up from below. */
  private follow(): void {
    const { cards } = this.live.hand;
    const { buttons } = this;
    const same = cards.length === buttons.filter((b) => b.card).length && cards.every((c, i) => buttons[i].card === c && buttons[i].draws === c.draws);
    if (same) return;
    const chosen = this.selected >= 0 ? buttons[this.selected].card : null;
    const kept = new Map<CardModel, Button>();
    for (const b of buttons) if (b.card && cards.includes(b.card) && b.draws === b.card.draws) kept.set(b.card, b);
    const free = buttons.filter((b) => !b.card || kept.get(b.card) !== b);
    for (const b of free) b.reset();
    const drawn = new Set<number>();
    cards.forEach((c, i) => {
      let b = kept.get(c);
      if (!b) {
        b = free.shift()!;
        b.setup(c, this.pictures);
        drawn.add(i);
      }
      const at = buttons.indexOf(b);
      [buttons[i], buttons[at]] = [b, buttons[i]];
    });
    this.selected = chosen && kept.has(chosen) ? cards.indexOf(chosen) : -1;
    this.note.active = this.selected >= 0;
    this.lay("move", drawn);
  }
  update(dt: number): void {
    this.follow();
    const { leaving } = this.live.hand;
    if (leaving > 0) {
      if (this.selected >= 0) this.select(-1);
      for (const b of this.buttons) if (b.card) b.leave(SWITCH_OUT - leaving);
    }
    this.buttons.forEach((b, i) => {
      if (b.changed(this.pictures) && i === this.selected) this.describe(b);
      b.update(dt, this.live, this.pictures);
    });
  }

  private describe(b: Button): void {
    this.words.txt!.text = en(b.card!.skill?.data.text ?? "").replaceAll("$", "");
  }
  /** SelectHandCard */
  select(i: number): void {
    const [a, step] = this.angles();
    if (this.selected >= 0) {
      const b = this.buttons[this.selected];
      b.pull = 0;
      b.place(a + step * this.selected, false, "move");
    }
    this.selected = i;
    this.note.active = i >= 0;
    if (i >= 0) {
      this.buttons[i].place(a + step * i, true, "move", true);
      this.describe(this.buttons[i]);
    }
    this.sort();
  }
  private at(x: number, y: number): number {
    if (this.selected >= 0 && this.screen.hit(this.buttons[this.selected].node, x, y)) return this.selected;
    for (let i = this.buttons.length - 1; i >= 0; i--) if (this.buttons[i].card && this.screen.hit(this.buttons[i].node, x, y)) return i;
    return -1;
  }
  /** a finger down at a point of the canvas; true when it's the hand's */
  down(x: number, y: number): boolean {
    const i = this.at(x, y);
    this.start = [x, y];
    this.pressed = -1;
    if (this.selected >= 0 && this.selected === i) {
      this.phase = "tap";
      return true;
    }
    if (i < 0) {
      if (this.selected < 0) return false;
      this.phase = "move";
      this.select(-1);
      return true;
    }
    this.phase = "move";
    if (this.buttons[i].moving) {
      this.pressed = i;
      if (this.selected >= 0) this.select(-1);
    } else this.select(i);
    return true;
  }
  move(x: number, y: number): void {
    if (this.phase === "none") return;
    const { height } = this.buttons[0].node;
    if (this.phase === "tap") {
      if (Math.hypot(x - this.start[0], y - this.start[1]) / height < 0.05) return;
      this.phase = "move";
    }
    const i = this.at(x, y);
    if (this.selected >= 0 && (this.selected === i || i < 0)) {
      // how far along the card's own up it has gone: nothing under a fifth of its height, two fifths at most
      const b = this.buttons[this.selected];
      let up = (y - this.start[1]) * Math.cos(b.angle) - (x - this.start[0]) * -Math.sin(b.angle);
      if (up < 0) {
        this.start = [x, y];
        up = 0;
      }
      b.pull = Math.min(up / height > 0.2 ? up : 0, height * 0.4);
      b.put(false);
    }
    if (i < 0 || this.selected === i || this.buttons[i].moving) return;
    this.select(i);
    this.pressed = -1;
    this.start = [x, y];
  }
  /** EndInput: a tap on the chosen card, or one pulled up far enough, uses it */
  up(x: number, y: number, let_go: boolean): void {
    const { phase } = this;
    this.phase = "none";
    if (phase === "none") return;
    if (this.selected < 0) {
      const i = this.at(x, y);
      if (let_go && i >= 0 && i === this.pressed && !this.buttons[i].moving) this.select(i);
      return;
    }
    if (phase === "tap") {
      if (let_go) this.use();
      return;
    }
    const b = this.buttons[this.selected];
    if (!b.pull) return;
    if (let_go && b.pull / b.node.height > 0.38 && this.use()) return;
    b.pull = 0;
    b.put(false);
  }
  private use(): boolean {
    const b = this.buttons[this.selected];
    if (b.moving && !b.selecting) return false;
    return this.live.use(this.selected);
  }
}
