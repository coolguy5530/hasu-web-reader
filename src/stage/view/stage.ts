/** The live's picture: QuestLive.unity's 3D part (the background, the dancers and the hearts for now), driven by the song's time. */
import * as THREE from "three";
import { assetUrl } from "../../remoteAssets";
import { Background } from "./background";
import { fitCamera, liveCamera } from "./camera";
import { Dancer, type Dance } from "./dance";
import { type CardDef, type StageSet, centerCard } from "../engine/data";
import type { Live } from "../engine/live";
import { CutIns } from "./cutins";
import { SectionEffects } from "./sections";
import { HeartsView } from "./hearts";
import { CardPictures } from "./ui/cards";
import { Popups } from "./ui/popups";
import { LiveScreen } from "./ui/liveScreen";
import { ResultScreen } from "./ui/result";
import { Screen, dropPictures, type Mat } from "./ui/screen";
import { SpineMesh, loadDancer, type DancerModel } from "./spine";

export interface StageCast {
  music: number;
  /** LiveStages.BackGroundId */
  background: number;
  /** each position's model, `<chara>_<spine id>`, in the timeline's positionId order; null: nobody there */
  models: (string | null)[];
}

/** the looks a skill's cut-in can have (skill_effect_<look>_<1-3>) */
const SKILL_LOOKS = new Set([10000010, 10000020, 10000050, 10000070, 10000100, 10000130]);

/** the cards a deck can show, with the ドレスカード and extra special appeals its skills add, their skills' icons, and the special appeals' cut-ins */
function cardsOf(set: StageSet): { cards: CardDef[]; icons: number[]; looks: number[]; appeals: number[] } {
  const appeals = new Set<number>();
  const cards = new Map<number, CardDef>();
  const icons = new Set<number>();
  const effects = new Set<number>();
  const skills = new Set<string>();
  const bare = (id: number) => id && !cards.has(id) && cards.set(id, { id } as CardDef);
  const skill = (key: string | null | undefined) => {
    if (!key || skills.has(key)) return;
    skills.add(key);
    icons.add(set.skills[key].icon);
    for (const e of set.skills[key].effects) effect(e);
  };
  const every = (series: number) => {
    for (const key of Object.keys(set.skills)) if (key.startsWith(`${series}:`)) skill(key);
  };
  const effect = (id: number) => {
    const e = set.effects[id];
    if (!e || effects.has(id)) return;
    effects.add(id);
    for (const [k, [, v]] of Object.entries(e.d)) {
      if (k === "TOKEN_CARD_RESOURCE_ID") bare(v);
      else if (k.includes("SKILL_SERIES_ID")) every(v);
      else if (k === "SPECIAL_APPEAL_TOKEN_SET_ID")
        for (const t of set.appealTokens?.[v] ?? []) {
          bare(t.card);
          every(t.skill);
        }
      else if (set.effects[v]) effect(v);
    }
    for (const list of Object.values(e.p ?? {})) for (const v of list) effect(v);
  };
  for (const d of set.deck)
    for (const c of [d.main, ...d.sides]) {
      if (!c) continue;
      cards.set(c.id, c);
      for (const key of [c.sa, c.skill, c.ability]) skill(key);
    }
  // QuestLiveSkillCutIn.Initialize (0x431CDA0) readies the center's and the deck's EX ones, by card
  const center = centerCard(set)?.sa;
  if (center) appeals.add(set.skills[center].look);
  for (const d of set.deck) for (const c of [d.main, ...d.sides]) if (c?.sa && set.skills[c.sa].ex) appeals.add(set.skills[c.sa].look);
  // SkillEffect's looks; the others are special appeals', and 0 is a 特性's
  const looks = new Set([...skills].map((k) => set.skills[k].look).filter((l) => SKILL_LOOKS.has(l)));
  return { cards: [...cards.values()], icons: [...icons], looks: [...looks], appeals: [...appeals].filter(Boolean) };
}

/** the eActionTypes a deck's skills can have */
function actionsOf(set: StageSet): Set<number> {
  return new Set(Object.values(set.effects).map((e) => e.a));
}

export class StageView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = liveCamera();
  private dancers: Dancer[] = [];
  private background: Background | null = null;
  private hearts: HeartsView | null = null;
  /** the live's own screen, over the stage (UiCamera: orthographic, 9.6 high either way) */
  ui!: Screen;
  screen!: LiveScreen;
  cutins!: CutIns;
  popups!: Popups;
  private sections!: SectionEffects;
  /** the sections' effects on the stage, behind the dancers and in front of them */
  private readonly behind = Screen.blank(50_000);
  private readonly front = Screen.blank(1_000_000);
  result: ResultScreen | null = null;
  /** the result's up, over the stage */
  showResult = false;
  /** the game's own sound effects, by cue */
  onSound: (cue: string) => void = () => {};
  private readonly uiScene = new THREE.Scene();
  private readonly uiCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 10);
  private pixels = 1;
  private canvasSize = { width: 1080, height: 1920 };

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true });
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the game renders in gamma space
    this.renderer.toneMapping = THREE.NoToneMapping;
  }

  async load(cast: StageCast, set: StageSet): Promise<void> {
    const [ui, cards, background, hearts, dance, models] = await Promise.all([
      Screen.load("live"),
      CardPictures.load(),
      Background.load(cast.background),
      HeartsView.load(),
      fetch(assetUrl(`/assets/live/idol-stage/dance/${cast.music}.json`)).then((r) => {
        if (!r.ok) throw new Error(`no dance for song ${cast.music}: ${r.status}`);
        return r.json() as Promise<Dance>;
      }),
      Promise.all(cast.models.map((k) => (k ? loadDancer(k) : null))),
    ]);
    this.background = background;
    this.cards = cards;
    this.stageBg = cast.background;
    this.hearts = hearts;
    this.ui = ui;
    this.uiScene.add(ui.object);
    cards.gauge = (n) => ui.picture(n);
    const shown = cardsOf(set);
    await cards.ready(shown.cards, shown.icons);
    this.screen = new LiveScreen(ui, cards, (cue) => !this.hush && this.onSound(cue));
    this.cutins = new CutIns(ui, cards, new Map(cast.models.flatMap((k, i): [string, DancerModel][] => (k ? [[k, models[i]!]] : []))), (cue) => !this.hush && this.onSound(cue));
    this.sections = new SectionEffects(ui, (cue) => !this.hush && this.onSound(cue));
    await Promise.all([this.cutins.prepare(shown.looks, shown.appeals), this.sections.load(set), this.screen.panels.load(actionsOf(set)), Popups.load(cards).then((p) => (this.popups = p))]);
    this.scene.add(this.behind.object, this.front.object);
    this.uiScene.add(...this.popups.objects);
    this.cues = [...shown.appeals.map((a) => `se_quest_spappeal_${a}`), ...set.sections.flatMap((s) => s.effects.map((e) => `se_quest_section_${e.a}`))];
    hearts.onSound = (cue) => !this.hush && this.onSound(cue);
    this.scene.add(background.object, hearts.object);
    background.fit(this.camera);
    models.forEach((m, i) => {
      if (!m) return;
      const d = new Dancer(new SpineMesh(m), dance.positions[i]);
      this.dancers.push(d);
      this.scene.add(d.object);
    });
  }

  /** the sounds this live's own effects make */
  cues: string[] = [];

  /** Show a live as it's played. */
  bind(live: Live): void {
    this.live = live;
    this.hearts!.bind(live);
    this.screen.bind(live);
    this.sections.bind(live);
    this.popups.bind(live);
    this.cutins.bind(live, (card) => this.screen.hand.where(card));
  }

  /** Let go of the picture's memory; the canvas can't be drawn on again. */
  dispose(): void {
    for (const d of this.dancers) d.dispose();
    this.cutins?.dispose();
    this.sections?.dispose();
    this.screen?.panels.dispose();
    dropPictures();
    this.background?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  resize(width: number, height: number, dpr: number): void {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    fitCamera(this.camera, width / height);
    this.background?.fit(this.camera);
    this.hearts?.fit(this.camera, width, height);
    // UICanvas's scaler: all of 1080 x 1920 always in view
    const unit = Math.min(width / 1080, height / 1920);
    const [w, h] = [width / unit, height / unit];
    this.result?.frame(w, h);
    this.canvasSize = { width: w, height: h };
    if (this.screen) this.screen.panels.canvas = this.canvasSize;
    Object.assign(this.uiCamera, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2 });
    this.uiCamera.updateProjectionMatrix();
    this.pixels = unit * dpr;
  }

  seek(t: number): void {
    for (const d of this.dancers) d.seek(t);
  }

  /** Move everything on by `dt`, to song time `t`. */
  advance(t: number, dt: number): void {
    this.background?.advance(dt);
    this.hearts?.update(dt);
    this.screen.update(dt);
    this.ui.update(dt);
    this.cutins.update(dt, this.canvasSize.width);
    this.sections.update(dt, this.canvasSize.width, this.canvasSize.height);
    const down = this.live!.mental.isDown;
    for (const d of this.dancers) {
      d.advance(t);
      if (down !== this.down) d.show(down ? "mentalDown" : "playing");
      d.stand(dt);
    }
    this.down = down;
  }
  private down = false;
  private live: Live | null = null;

  /** The rest of the live is going by unseen: no cut-ins and no sounds. */
  quiet(on: boolean): void {
    this.hush = on;
    this.cutins.quiet(on);
  }
  private hush = false;

  /** Every dancer waiting for the start, dancing, or done. */
  state(state: "ready" | "playing" | "finish"): void {
    this.down = false;
    for (const d of this.dancers) d.show(state);
  }

  /** The result screen's own scene and its play report, fetched while the song plays (once, however many ask meanwhile). */
  loadResult(): Promise<ResultScreen> {
    this.resultLoad ??= (async () => {
      // its background: the center's main card's full art and the stage's picture (the live's background has it already), fetched
      // with the scene; one that hasn't come in 8 s stays out rather than holding the result. Without the play report the result
      // still comes, without its button
      const center = this.live ? centerCard(this.live.set) : null;
      const art = center ? Promise.race([this.cards!.readyResult(center), new Promise((r) => setTimeout(r, 8000))]) : null;
      const [screen, report] = await Promise.all([Screen.load("result"), this.popups.loadReport().catch(() => null), art]);
      const result = new ResultScreen(screen);
      result.report.active = !!report;
      const stage = this.background?.texture(`image_quest_bg_${this.stageBg}`);
      result.backdrop(center && this.cards!.full(center), center?.focus, stage ? Screen.whole(stage, (stage.image as HTMLImageElement).width, (stage.image as HTMLImageElement).height) : null);
      result.frame(this.canvasSize.width, this.canvasSize.height);
      this.uiScene.add(result.screen.object);
      if (report) this.uiScene.add(report);
      result.screen.object.visible = false;
      return (this.result = result);
    })().catch((e: unknown) => {
      this.resultLoad = null;
      throw e;
    });
    return this.resultLoad;
  }
  private resultLoad: Promise<ResultScreen> | null = null;
  /** the card pictures and the stage's background id, for the result's background */
  private cards: CardPictures | null = null;
  private stageBg = 0;

  /** Between songs: the background and the last hearts, with the dancers still. */
  idle(dt: number): void {
    this.background?.advance(dt);
    this.hearts?.update(dt);
    this.screen.update(dt);
    this.ui.update(dt);
    this.cutins.update(dt, this.canvasSize.width);
    this.sections.update(dt, this.canvasSize.width, this.canvasSize.height);
    for (const d of this.dancers) d.stand(dt);
    if (this.showResult && this.result) {
      this.result.update(dt);
      this.result.screen.update(dt);
      this.popups.update(dt);
    }
  }

  /** a point of the page's canvas (CSS pixels from its corner) in the screen's units */
  at(x: number, y: number): [number, number] {
    const { width, height } = this.canvasSize;
    const { clientWidth, clientHeight } = this.canvas;
    return [(x / clientWidth - 0.5) * width, (0.5 - y / clientHeight) * height];
  }

  render(): void {
    this.renderer.autoClear = true;
    const appeal = this.showResult ? null : this.cutins.takesStage;
    for (const [s, where] of [[this.behind, "behind"], [this.front, "front"]] as const) s.draw(this.sections.roots(where).map((r) => ({ ...r, ...this.canvasSize })));
    if (appeal) this.renderer.clear();
    else this.renderer.render(this.scene, this.camera);
    const { width, height } = this.canvasSize;
    const result = this.showResult ? this.result : null;
    const screen = result?.screen ?? this.ui;
    screen.pixels = this.pixels;
    screen.unit = 19.2 / height;
    this.ui.object.visible = !result;
    if (this.result) this.result.screen.object.visible = !!result;
    if (result) {
      screen.draw(result.root.children.map((node) => ({ node, m: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number], width, height })));
    } else {
      const root = this.ui.nodes.find((n) => n.name === "SafeArea")!;
      const over = this.ui.nodes.find((n) => n.name === "Overlay")!;
      const [here, world]: [Mat, Mat] = [[1, 0, 0, 1, 0, 0], [1 / screen.unit, 0, 0, 1 / screen.unit, 0, 0]];
      const { panels } = this.screen;
      const all = [{ node: this.cutins.root, m: world }, { node: panels.world, m: world }, ...panels.roots().map((node) => ({ node, m: here })), { node: root, m: here }, { node: over, m: here }, ...this.sections.roots("gauges")];
      if (appeal) all.push({ node: appeal.root, m: world });
      screen.draw(all.map((a) => ({ ...a, width, height })));
    }
    this.popups?.draw(width, height, this.pixels);
    this.renderer.autoClear = false;
    this.renderer.render(this.uiScene, this.uiCamera);
  }
}
