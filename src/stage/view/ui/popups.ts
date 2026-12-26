/**
 * The game's popups over a live, from their prefabs: its menu with how the live stands (TPopupQuestLiveMenu.Setup 0x3FA2E78), every card
 * by where it is (TPopupQuestLiveMenuDeck.Initialize 0x3FA433C), at how many hearts they're collected (TPopupQuestLiveSettings
 * 0x3FA9C64..) and the special appeals when skills have added some (TPopupQuestLiveExSpecialAppeal 0x436F2A0). The live holds
 * while one's open. Client 5.1.0.
 */
import { Board } from "../../engine/actions";
import type { CardModel } from "../../engine/cards";
import type { Appeal, Live } from "../../engine/live";
import { mix, outQuad } from "../tween";
import type { CardPictures } from "./cards";
import { digits, number } from "./digits";
import { moodGraph } from "./graph";
import { faceOf as face, showCard } from "./hand";
import type { MenuPage } from "./liveScreen";
import { Report } from "./report";
import { Screen, type UiNode } from "./screen";
import { en } from "../../english";

/** PopupScaleAnimation (0x45128E8, 0x4512AA4), as the prefabs set it: fades in 0.1 s, grows from a fifth in 0.2; out in 0.15 */
const FADE_IN = 0.1;
const GROW = 0.2;
const OUT = 0.15;
const SMALL = 0.2;
const outQuart = (t: number) => 1 - (1 - Math.min(1, t)) ** 4;
const inQuart = (t: number) => Math.min(1, t) ** 4;
/** PopupBackground.BackgroundImageColor */
const DIM = 0.666667;
/** Selectable's pressed colour and fade */
const PRESSED = 0.784314;
const TINT = 0.1;
/** a finger this far from where it went down is dragging, not pressing (EventSystem.pixelDragThreshold, 10 of a 1080-wide screen's) */
const DRAG = 10;
/** ScrollRect: how it slows after a flick, and settles back inside */
const SLOWS = 0.135;
const ELASTIC = 0.1;

interface Button { node: UiNode; press: () => void; cue?: string; on?: () => boolean }

/** What one of the prefabs' lists does under a finger (UnityEngine.UI.ScrollRect, elastic, with inertia) */
class Scroll {
  at = 0;
  private speed = 0;
  private from: { at: number; pointer: number } | null = null;
  private last = 0;
  constructor(readonly window: UiNode, private readonly content: UiNode, private readonly along: "x" | "y", public long = 0) {}
  get view(): number {
    return this.along === "x" ? this.window.width : this.window.height;
  }
  get end(): number {
    return Math.max(0, this.long - this.view);
  }
  to(at: number): void {
    this.at = Math.min(at, this.end);
    this.speed = 0;
  }
  by(d: number): void {
    this.at = Math.min(this.end, Math.max(0, this.at + d));
    this.speed = 0;
  }
  down(pointer: number): void {
    this.from = { at: this.at, pointer };
    this.last = this.at;
    this.speed = 0;
  }
  move(pointer: number): void {
    if (!this.from) return;
    const at = this.from.at + (this.along === "x" ? this.from.pointer - pointer : pointer - this.from.pointer);
    // RubberDelta: past an end it follows less and less
    const over = at < 0 ? at : at > this.end ? at - this.end : 0;
    this.at = over ? at - over + (1 - 1 / ((Math.abs(over) * 0.55) / this.view + 1)) * this.view * Math.sign(over) : at;
  }
  up(): void {
    this.from = null;
  }
  update(dt: number): void {
    if (this.from) {
      if (dt > 0) this.speed = mix(this.speed, (this.at - this.last) / dt, Math.min(1, dt * 10));
      this.last = this.at;
    } else {
      const over = this.at < 0 ? this.at : this.at > this.end ? this.at - this.end : 0;
      if (over) {
        // Mathf.SmoothDamp back to the end
        const omega = 2 / ELASTIC;
        const x = omega * dt;
        const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
        const temp = (this.speed + omega * over) * dt;
        this.speed = (this.speed - omega * temp) * e;
        this.at += -over + (over + temp) * e;
        if (Math.abs(this.speed) < 1) this.speed = 0;
      } else {
        this.speed *= SLOWS ** dt;
        if (Math.abs(this.speed) < 1) this.speed = 0;
        this.at += this.speed * dt;
      }
    }
    if (this.along === "y") this.content.y = this.at;
    else this.content.x = this.end / 2 - this.at;
  }
}

/** One prefab: how it comes and goes, and its buttons */
class Popup {
  t = 0;
  state: "gone" | "coming" | "open" | "going" = "gone";
  readonly buttons: Button[] = [];
  private readonly tint = new Map<UiNode, number>();
  held: Button | null = null;
  constructor(readonly screen: Screen, readonly root: UiNode, private readonly grows = true) {
    root.active = false;
  }
  get up(): boolean {
    return this.state !== "gone";
  }
  show(): void {
    this.root.active = true;
    this.state = this.grows ? "coming" : "open";
    this.t = 0;
    this.pose();
  }
  hide(now = false): void {
    if (!this.up) return;
    this.held = null;
    this.state = now ? "gone" : "going";
    this.t = 0;
    if (now) this.root.active = false;
  }
  private pose(): void {
    const { root, state, t } = this;
    const k = state === "coming" ? mix(SMALL, 1, outQuart(t / GROW)) : state === "going" ? mix(1, SMALL, inQuart(t / OUT)) : 1;
    root.scale = [k, k, 1];
    root.alpha = state === "coming" ? outQuart(t / FADE_IN) : state === "going" ? 1 - inQuart(t / OUT) : 1;
  }
  /** how dark it makes what's behind it */
  get dim(): number {
    return !this.grows ? 0 : DIM * (this.state === "coming" ? outQuart(this.t / GROW) : this.state === "going" ? 1 - outQuart(this.t / OUT) : 1);
  }
  update(dt: number): void {
    if (!this.up) return;
    this.t += dt;
    if (this.state === "coming" && this.t >= GROW) this.state = "open";
    if (this.state === "going" && this.t >= OUT) {
      this.state = "gone";
      this.root.active = false;
    }
    this.pose();
    for (const { node } of this.buttons) {
      const to = this.held?.node === node ? 1 : 0;
      const was = this.tint.get(node) ?? 0;
      const v = to > was ? Math.min(to, was + dt / TINT) : Math.max(to, was - dt / TINT);
      this.tint.set(node, v);
      const c = mix(1, PRESSED, v);
      if (node.img) node.img.color = [c, c, c, node.img.color[3]];
    }
  }
  at(x: number, y: number): Button | null {
    return this.buttons.find((b) => (!b.on || b.on()) && this.screen.hit(b.node, x, y)) ?? null;
  }
}

export class Popups {
  private live!: Live;
  private readonly menu: Popup;
  private readonly settings: Popup;
  private readonly appeals: Popup;
  private readonly screens: Screen[];
  private readonly shade = Screen.blank(1_999_999);
  private readonly fill: (live: Live) => void;
  private readonly graph: (live: Live) => void;
  // the menu's two pages, one growing as the other shrinks
  private readonly top: UiNode;
  private readonly deck: UiNode;
  private page: "top" | "deck" = "top";
  private turned = 1;
  private readonly rows: { node: UiNode; y: number; h: number; cards: { view: UiNode; card: CardModel }[] }[] = [];
  private readonly list: Scroll;
  // the special appeals: which one's up, and each one's place
  private readonly strip: Scroll;
  private items: { node: UiNode; item: UiNode; up: number; text: string; use: (() => void) | null; press: Button }[] = [];
  private chosen = -1;
  // the result's play report, fetched with the result
  private report: { popup: Popup; view: Report; list: Scroll; filled: Live | null } | null = null;
  private reportLoad: Promise<Screen["object"]> | null = null;
  /** a finger down: on a button until it has moved too far */
  private finger: { x: number; y: number; dragging: boolean; card: CardModel | null; popup: Popup } | null = null;

  onSound: (cue: string) => void = () => {};
  /** the last one's gone */
  onClosed: () => void = () => {};
  onRetry: () => void = () => {};
  onRetire: () => void = () => {};
  onHint: () => void = () => {};
  /** a card of the list is tapped */
  onCard: (card: CardModel) => void = () => {};
  onCollectAt: (n: number) => void = () => {};

  static async load(pictures: CardPictures): Promise<Popups> {
    return new Popups(await Promise.all(["menu", "settings", "appeals"].map((n) => Screen.load(n))), pictures);
  }
  private constructor(screens: Screen[], private readonly pictures: CardPictures) {
    const [menu, settings, appeals] = (this.screens = screens);
    for (const [i, s] of screens.entries()) {
      s.extra = { digits: pictures.digits, sprite: (n) => pictures.sprite(n) };
      s.batch.mesh.renderOrder = 2_000_000 + i;
      s.steady = true;
    }
    // --- the menu
    const m = menu.script("TPopupQuestLiveMenu");
    this.menu = new Popup(menu, m.node);
    [this.top, this.deck] = [m.to("_popupMenuTop"), m.to("_popupQuestLiveMenuDeck")];
    this.graph = moodGraph(menu, pictures, 716, 134); // GraphArea: the panel's 804 x 198 less its margins
    // a retry's always there; how many are left, and of the Grand Prix, aren't kept
    for (const f of ["_notRetryButton", "_notRetireButton", "_tryCountObject", "_retryCountImage"]) m.to(f).active = false;
    const tap = "se_quest_tap_0001";
    const back = "se_quest_cancel_0001";
    const onTop = () => this.page === "top" && this.turned >= 1;
    const onDeck = () => this.page === "deck" && this.turned >= 1;
    this.menu.buttons.push(
      { node: m.to("_deckButton"), cue: tap, on: onTop, press: () => this.turn("cards") },
      { node: m.to("_detailHintButton"), cue: tap, on: onTop, press: () => this.onHint() },
      { node: m.to("_settingsButton"), cue: tap, on: onTop, press: () => this.settings.show() },
      { node: m.to("_retryButton"), cue: tap, on: onTop, press: () => this.onRetry() },
      { node: m.to("_retireButton"), cue: tap, on: onTop, press: () => this.onRetire() },
      { node: m.to("_closeButton"), cue: back, on: onTop, press: () => this.close() },
      { node: menu.script("TPopupQuestLiveMenuDeck").to("_cancelButton"), cue: back, on: onDeck, press: () => this.back() },
    );
    const values = m.list("_moodValueTexts");
    const pad = (n: number) => digits(String(n).padStart(3, "0"));
    this.fill = (live) => {
      const { ap, mental, voltage, hearts, genesis, score, mood } = live;
      const text = (f: string, s: string) => (m.to(f).txt!.text = s);
      const gauge = (image: string, mark: string, words: string[], fill: number, infinite: boolean) => {
        m.to(image).img!.fill = fill;
        m.to(image).parent!.active = !genesis.active;
        m.to(mark).active = infinite;
        for (const w of words) m.to(w).active = !infinite;
      };
      text("_heartNumText", pad(hearts.count));
      text("_heartLimitNumText", pad(hearts.limit));
      text("_bonusScoreFactorText", number(Math.trunc(score.bonus.value)));
      gauge("_mentalGaugeImage", "_mentalInfinityMarkObj", ["_mentalCurrentValueText", "_mentalMaxValueText"], mental.fill, mental.infinity);
      text("_mentalCurrentValueText", number(Math.trunc(mental.value)));
      text("_mentalMaxValueText", number(mental.max));
      gauge("_voltageGaugeImage", "_voltageInfinityMarkObj", ["_voltageLevelText"], voltage.fill, voltage.infinity);
      text("_voltageLevelText", number(voltage.baseLevel));
      const full = Math.min(2, Math.max(0, (ap.fill + ap.point) / 10));
      gauge("_skillGaugeImage1", "_skillInfinityMarkObj", ["_skillCurrentValueText"], Math.min(1, full), ap.infinity);
      m.to("_skillGaugeImage2").img!.on = full >= 1;
      m.to("_skillGaugeImage2").img!.fill = full - 1;
      text("_skillCurrentValueText", number(ap.point));
      m.to("_genesisGaugeImage").active = m.to("_genesisFlowerHeartBase").active = genesis.active;
      text("_genesisCurrentValueText", number(Math.trunc(genesis.gauge)));
      values.forEach((n, i) => {
        n.active = i === (mood > 0 ? 0 : mood < 0 ? 2 : 1);
        if (n.active) n.txt!.text = number(mood);
      });
      text("_beatHeartValueText", number(hearts.beatDisplay));
    };
    // the card list: rows made from the prefabs, one under another
    const d = menu.script("TPopupQuestLiveMenuDeck");
    for (const f of ["_deckHeader0Prefab", "_deckHeaderPrefab", "_deckCardsPrefab"]) d.to(f).active = false;
    const scroll = menu.script("ScrollRect");
    this.list = new Scroll(scroll.to("m_Viewport"), scroll.to("m_Content"), "y");

    // --- the settings: in a live only at how many hearts they're collected (TabMode.AutoOnly)
    const s = settings.script("TPopupQuestLiveSettings");
    this.settings = new Popup(settings, s.node);
    s.to("_tabMv").active = s.to("_tabGraphic").active = false;
    const only = s.to("_buttonMin").parent!.parent!;
    for (const v of only.parent!.children) v.active = v === only;
    const tab = settings.nodes.find((n) => n.name === "CommonTabButton0")!;
    tab.find("ImageOff").active = false;
    const set = (n: number) => {
      const v = Math.min(100, Math.max(50, n));
      s.to("_tmpAutoHeartValue").txt!.text = String(v);
      for (const f of ["_imageMinOff", "_imageMinus10Off"]) s.to(f).active = v <= 50;
      for (const f of ["_imageMaxOff", "_imagePlus10Off"]) s.to(f).active = v >= 100;
      this.onCollectAt(v);
    };
    const now = () => this.live.auto.collectAt;
    this.showCollectAt = () => set(now());
    this.settings.buttons.push(
      { node: s.to("_buttonMin"), cue: tap, on: () => now() > 50, press: () => set(50) },
      { node: s.to("_buttonMinus10"), cue: tap, on: () => now() > 50, press: () => set(now() - 10) },
      { node: s.to("_buttonPlus10"), cue: tap, on: () => now() < 100, press: () => set(now() + 10) },
      { node: s.to("_buttonMax"), cue: tap, on: () => now() < 100, press: () => set(100) },
      { node: s.to("_buttonClose"), cue: back, press: () => this.settings.hide() },
    );

    // --- the special appeals
    const a = appeals.script("TPopupQuestLiveExSpecialAppeal");
    this.appeals = new Popup(appeals, a.node, false);
    a.to("_prefabCardButtonItem").active = a.to("_prefabSwitchDeckButtonItem").active = false;
    const side = appeals.script("ScrollRect");
    this.strip = new Scroll(side.to("m_Viewport"), side.to("m_Content"), "x");
  }
  private readonly showCollectAt: () => void;

  /** The play report's prefab, for the result; what it gives back is to be drawn. */
  loadReport(): Promise<Screen["object"]> {
    // (once, however many ask while it loads; a failed one may be tried again)
    this.reportLoad ??= this.makeReport().catch((e: unknown) => {
      this.reportLoad = null;
      throw e;
    });
    return this.reportLoad;
  }
  private async makeReport(): Promise<Screen["object"]> {
    const screen = await Screen.load("report");
    screen.extra = { digits: this.pictures.digits, sprite: (n) => this.pictures.sprite(n) };
    screen.batch.mesh.renderOrder = 2_000_000 + this.screens.length;
    screen.steady = true;
    this.screens.push(screen);
    const view = new Report(screen, this.pictures);
    const popup = new Popup(screen, view.root);
    popup.buttons.push({ node: view.ok, cue: "se_quest_tap_0001", press: () => popup.hide() });
    this.report = { popup, view, list: new Scroll(view.window, view.content, "y"), filled: null };
    return screen.object;
  }
  /** what the play report's rows are drawn with, fetched as the result comes up */
  prepareReport(live: Live): Promise<void> {
    return this.report?.view.prepare(live) ?? Promise.resolve();
  }
  /** TPopupPlayReport.Create, from the result's button */
  async openReport(live: Live): Promise<void> {
    const r = this.report;
    if (!r || r.popup.up) return;
    await r.view.prepare(live);
    // (while its pictures came, the result may have been left or started over)
    if (r.popup.up || this.live !== live) return;
    // the live's over, so what it shows doesn't change: filled once
    if (r.filled !== live) {
      r.view.fill(live);
      r.filled = live;
    }
    r.list.long = r.view.long;
    r.list.to(0);
    r.popup.show();
  }

  bind(live: Live): void {
    this.live = live;
    this.graph(live);
    for (const p of this.all) p.hide(true);
    this.finger = null;
  }
  private get all(): Popup[] {
    return [this.menu, this.settings, this.appeals, ...(this.report ? [this.report.popup] : [])];
  }
  /** the one a finger is for */
  private get front(): Popup | null {
    return [this.settings, this.menu, this.appeals, this.report?.popup].find((p) => p?.up) ?? null;
  }
  get open(): boolean {
    return this.all.some((p) => p.up);
  }

  openMenu(what: MenuPage): void {
    this.fill(this.live);
    this.showCollectAt();
    this.page = "top";
    this.turned = 1;
    this.lay();
    this.menu.show();
    if (what !== "menu") {
      this.top.active = false;
      this.turn(what);
    }
  }
  close(): void {
    // CloseMenuPopupImmediate
    for (const p of this.all) p.hide(true);
    this.onClosed();
  }
  /** the Escape key: what the front one's own closing button does */
  escape(): void {
    if (this.settings.up) this.settings.hide();
    else if (this.report?.popup.up) this.report.popup.hide();
    else if (this.menu.up && this.page === "deck") this.back();
    else if (this.open) this.close();
  }

  // --- the menu's pages (MenuDeckButton 0x3FA4100, CloseMenuDeckPopup 0x3FA4C78)
  private turn(what: MenuPage): void {
    this.fillList(what);
    this.page = "deck";
    this.turned = 0;
  }
  private back(): void {
    this.page = "top";
    this.turned = 0;
    this.top.active = true;
  }
  private lay(): void {
    const k = outQuad(this.turned);
    const [top, deck] = this.page === "top" ? [k, 1 - k] : [1 - k, k];
    this.top.scale = [top, top, 1];
    this.deck.scale = [deck, deck, 1];
    if (this.turned >= 1) this.top.active = this.page === "top";
    this.deck.active = this.page === "deck" || this.turned < 1;
  }
  /** the hand, the discards, the deck, on stage, out of the game: the headings are the game's own (TextManager) */
  private fillList(what: MenuPage): void {
    const { live } = this;
    const { screen } = this.menu;
    const d = screen.script("TPopupQuestLiveMenuDeck");
    const content = screen.script("ScrollRect").to("m_Content");
    content.children.length = 0;
    this.rows.length = 0;
    let y = 0;
    const row = (prefab: string): UiNode => {
      const p = d.to(prefab);
      const [, , , , , , w, h] = p.def.r!;
      const n = screen.copy(p, [0.5, 1, 0.5, 1, 0, -y, w, h, 0.5, 1]);
      n.active = true;
      n.parent = content;
      content.children.push(n);
      this.rows.push({ node: n, y, h, cards: [] });
      y += h;
      return n;
    };
    const all = live.allCards;
    const center = live.appeal?.card ?? null;
    const heads: [string, number][] = [["手札確認", Board.Hand], ["捨札確認", Board.Graveyard], ["山札確認", Board.Deck], ["ステージ上", Board.Proxy], ["除外", Board.Exclusion]];
    let discards = 0;
    heads.forEach(([title, board], i) => {
      if (i === 1) discards = y;
      row(i ? "_deckHeaderPrefab" : "_deckHeader0Prefab").find("TextTitle").txt!.text = en(title);
      const cards = all.filter((c) => c.board === board);
      for (let k = 0; k < cards.length; k += 4) {
        const n = row("_deckCardsPrefab");
        for (let j = 0; j < 4; j++) {
          const card = cards[k + j];
          const view = n.find(`CardView${j}`);
          view.active = !!card;
          n.find(`CenterMark${j}`).active = !!card && card === center;
          if (!card) continue;
          showCard(face(view), card, this.pictures);
          view.find("ImageCardMask").active = false;
          this.rows[this.rows.length - 1].cards.push({ view, card });
        }
      }
    });
    this.list.long = content.h = y;
    this.list.to(what === "discards" ? discards : 0);
  }

  // --- the special appeals
  openAppeals(): void {
    const { live } = this;
    const { screen } = this.appeals;
    const a = screen.script("TPopupQuestLiveExSpecialAppeal");
    const content = a.to("_rtContent");
    content.children.length = 0;
    this.items = [];
    this.chosen = -1;
    a.to("_goSkillDescription").active = false;
    const add = (prefab: string, item: string, text: string, use: (() => void) | null): UiNode => {
      const n = screen.copy(a.to(prefab));
      n.active = true;
      n.parent = content;
      content.children.push(n);
      const i = this.items.length;
      const it = n.find(item);
      // SelectItem: the first tap brings it up and says what it does, the next one uses it
      const press = { node: it, press: () => {
        if (this.chosen !== i) return this.choose(i);
        if (!use) return;
        this.close();
        use();
      } };
      this.items.push({ node: n, item: it, up: 0, text, use, press });
      return n;
    };
    if (live.deck.isSplit) {
      const n = add("_prefabSwitchDeckButtonItem", "Button", en("デッキを切り替える。"), live.hand.canSwitch ? () => this.onSwitchDeck() : null);
      const face = this.deckFace();
      if (face) n.find("Button").img!.sprite = face;
    }
    const card = (p: Appeal) => {
      const { data, cost } = p.skill;
      const can = live.canAppeal(p);
      const n = add("_prefabCardButtonItem", "CardView", en(data.text).replaceAll("$", ""), can ? () => this.onAppeal(p) : null);
      const f = face(n.find("CardView"));
      showCard(f, p.card, this.pictures, cost, null); // (a special appeal's cards have none)
      const icon = this.pictures.icon(data.icon);
      f.icon.img!.sprite = icon;
      f.icon.img!.on = !!icon;
      // still waiting: the veil goes round as it does; used: a darker one; and one over all of them while mental's down
      const waits = p.token && p.token.left > 0;
      const veil = n.find("CardView/ImageCardMask");
      veil.active = !!waits;
      veil.img!.color = [0, 0, 0, 0.5];
      if (waits) {
        veil.img!.radial = true;
        veil.img!.fill = Math.min(1, p.token!.left / (live.appealWait(p) || 1));
      }
      const over = n.find("CardView/ImageButtonMask");
      over.active = !can && !waits;
      over.img!.color = !p.token && p.used ? [0, 0, 0, 0.75] : live.mental.isDown ? [1, 0, 0, 0.5] : [0, 0, 0, 0.5];
    };
    // the center's own, those skills added after it by card
    for (const p of live.appeals) card(p);
    const { m_Left, m_Right } = content.def.lay!.Padding;
    this.strip.long = this.items.reduce((s, i) => s + i.node.w, 0) + (content.def.lay!.Spacing as number) * (this.items.length - 1) + m_Left + m_Right;
    this.strip.to(0);
    this.appeals.buttons.splice(0, Infinity, ...this.items.map((i) => i.press));
    this.appeals.show();
  }
  onAppeal: (a: Appeal) => void = () => {};
  onSwitchDeck: () => void = () => {};
  deckFace: () => ReturnType<Screen["picture"]> | null = () => null;
  private choose(i: number): void {
    this.chosen = i;
    const a = this.appeals.screen.script("TPopupQuestLiveExSpecialAppeal");
    a.to("_goSkillDescription").active = true;
    a.to("_tmpSkillDescription").txt!.text = this.items[i].text;
    this.onSound("se_quest_tap_0001");
  }

  // --- a finger
  down(x: number, y: number): void {
    const p = this.front;
    if (!p || p.state === "going") return;
    const list = this.scrolls(p);
    p.held = p.at(x, y);
    const inside = !!list && p.screen.hit(list.window, x, y);
    const card = p === this.menu && inside && this.page === "deck" ? this.rows.flatMap((r) => r.cards).find((c) => p.screen.hit(c.view, x, y))?.card ?? null : null;
    this.finger = { x, y, dragging: false, card, popup: p };
    if (inside) list!.down(list === this.strip ? x : y);
  }
  private scrolls(p: Popup): Scroll | null {
    return p === this.menu && this.page === "deck" ? this.list : p === this.appeals ? this.strip : p === this.report?.popup ? this.report.list : null;
  }
  move(x: number, y: number): void {
    const f = this.finger;
    if (!f) return;
    if (!f.dragging && Math.hypot(x - f.x, y - f.y) > DRAG) {
      f.dragging = true;
      f.card = null;
      if (this.scrolls(f.popup)) f.popup.held = null;
    }
    if (f.dragging) this.scrolls(f.popup)?.move(f.popup === this.appeals ? x : y);
  }
  up(x: number, y: number, ok: boolean): void {
    const f = this.finger;
    this.finger = null;
    if (!f) return;
    this.list.up();
    this.strip.up();
    this.report?.list.up();
    const { popup } = f;
    const b = popup.held;
    popup.held = null;
    if (!ok) return;
    if (b) {
      if (popup.at(x, y) !== b) return;
      if (b.cue) this.onSound(b.cue);
      b.press();
    } else if (f.card) {
      this.onSound("se_quest_tap_0001");
      this.onCard(f.card);
    } else if (!f.dragging && !popup.screen.hit(popup === this.menu ? (this.page === "deck" ? this.deck : this.top) : popup.root, x, y)) {
      // outside it: the list goes back to the menu, and the special appeals' closes
      if (popup === this.menu && this.page === "deck") this.back();
      else if (popup === this.appeals) this.close();
    }
  }
  /** a mouse's wheel, in the canvas's units */
  wheel(d: number): void {
    const p = this.front;
    if (p) this.scrolls(p)?.by(d);
  }

  update(dt: number): void {
    if (!this.open) return;
    for (const p of this.all) p.update(dt);
    if (this.menu.up) {
      if (this.turned < 1) {
        this.turned = Math.min(1, this.turned + dt / 0.2);
        this.lay();
      }
      this.list.update(dt);
      const { at, view } = this.list;
      for (const r of this.rows) r.node.active = r.y + r.h > at && r.y < at + view;
    }
    if (this.report?.popup.up) this.report.list.update(dt);
    if (this.appeals.up) {
      this.strip.update(dt);
      this.items.forEach((it, i) => {
        // SelectAnimationDuration, to the top of its place
        it.up = Math.min(1, Math.max(0, it.up + (i === this.chosen ? dt : -dt) / 0.1));
        it.item.y = 43 * outQuad(it.up);
      });
    }
  }
  get objects() {
    return [this.shade.object, ...this.screens.map((s) => s.object)];
  }
  draw(width: number, height: number, pixels: number): void {
    const m: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
    for (const o of this.objects) o.visible = this.open;
    if (!this.open) return;
    const up = this.all.filter((p) => p.up);
    this.dimmer.img!.color = [0, 0, 0, up.length > 1 ? DIM : this.front!.dim];
    this.shade.draw([{ node: this.dimmer, m, width, height }]);
    // right behind the one in front, over any under it (PopupDirector.ShowBackgroundForFrontPopupOnly)
    this.shade.batch.mesh.renderOrder = this.front!.screen.batch.mesh.renderOrder - 0.5;
    for (const p of this.all) {
      p.screen.object.visible = p.up;
      p.screen.pixels = pixels;
      if (p.up) p.screen.draw([{ node: p.root, m, width, height }]);
    }
  }
  private readonly dimmer = this.shade.sheetOf([0, 0, 0, 0]);
}
