/**
 * One live on the page, from the countdown to the result: the engine, the picture and the sound, with the song as the clock.
 * The React page (src/stage/page) opens it on a canvas and gets told what phase it's in.
 */
import type { CardModel } from "./engine/cards";
import type { StageSet } from "./engine/data";
import { Live } from "./engine/live";
import { Wait } from "./wait";
import { MAX_RATE, type RunLog, newSeed, record, seededRng } from "./replay";
import { Voices } from "./view/voices";
import { RESULT_MUSIC, StageSound } from "./view/sound";
import { StageView, type StageCast } from "./view/stage";
import type { MenuPage } from "./view/ui/liveScreen";
import type { ResultKind } from "./view/ui/result";
import { type GrandPrixBonuses, type PointBonus, bonusRows, grandPrixPoints } from "./gp/points";
import { runContextLost, runFinished, runFrame, runSkipped, runStarted } from "./telemetry";

export type Phase = "loading" | "ready" | "countdown" | "playing" | "paused" | "clear" | "result";
const FRAME = 1 / 60;
/** OnClickSkipButtonAsync (0x4346894): how far the song goes a step when the rest is skipped */
const SKIP_STEP = 0.03333;

/** what the game keeps in SaveData: the three switches at the left, and at how many hearts they're collected */
interface Switches { skills: boolean; collect: boolean; wait: boolean; collectAt: number }
const SWITCHES = "idol-stage:switches";
export function switches(): Switches {
  try {
    return { skills: false, collect: true, wait: false, collectAt: 100, ...(JSON.parse(localStorage.getItem(SWITCHES) ?? "{}") as Partial<Switches>) };
  } catch {
    return { skills: false, collect: true, wait: false, collectAt: 100 };
  }
}

/** how many hearts are waiting when they're collected by themselves: 50 to 100, in tens (TPopupQuestLiveSettings) */
export const collectFrom = (n: number): void => localStorage.setItem(SWITCHES, JSON.stringify({ ...switches(), collectAt: Math.min(100, Math.max(50, n)) }));

export interface PlayOptions {
  set: StageSet;
  cast: StageCast;
  /** what the result names it (QuestLiveResultSceneController's stageName) and which mode's setup it follows: see page/App.tsx */
  result: {
    stage: string; kind: ResultKind; /** a Grade Challenge's: its season's stages, for their total best */ season?: number[];
    /** the deck it's played with, kept as the stage's BEST LOVE deck when the run beats its best (bestDeck) */
    deck?: BestDeck;
    /** a Live Grand Prix stage's: its Grand Prix's bonus ladders and the stage's clear-status bonus, and whether the run is a rehearsal;
     *  `submit` sends the run's record to the Grand Prix service (gp/api.ts), whose Pt. the result shows (null: it didn't answer) */
    grandPrix?: {
      bonuses: GrandPrixBonuses; clear: number[]; rehearsal: boolean;
      submit?: (log: RunLog, love: bigint) => Promise<{ rows: PointBonus[]; pt: bigint; best: bigint } | null>;
    };
  };
  /** the live's seed (a counted Grand Prix run's, from the service); a new one each time it starts otherwise */
  seed?: number;
  onPhase(p: Phase): void;
  /** back to the page, from the result's own button */
  onLeave(): void;
  /** the menu asks before it starts over or quits */
  onAsk(what: "retry" | "retire"): void;
  /** the menu's 詳細・ヒント, and a card of its list */
  onHint(): void;
  onCard(card: CardModel): void;
}

export class Play {
  private live!: Live;
  private wait!: Wait;
  private readonly voices: Voices | null;
  private skipping = false;
  /** song time, seconds */
  private t = 0;
  phase: Phase = "loading";
  /** held at a moment, for pictures */
  held: number | null = null;
  private frameId = 0;
  private closed = false;
  private readonly off: (() => void)[] = [];

  private constructor(readonly view: StageView, readonly sound: StageSound | null, private readonly o: PlayOptions, private readonly root: HTMLElement) {
    view.onSound = (cue) => sound?.effect(cue);
    this.voices = sound && new Voices(sound);
    view.screen.onMenu = (what) => this.pause(what);
    view.screen.onAppeals = () => {
      if (this.hold()) view.popups.openAppeals();
    };
    const { popups } = view;
    popups.onSound = (cue) => sound?.press(cue);
    popups.onClosed = () => this.resume();
    popups.onRetry = () => o.onAsk("retry");
    popups.onRetire = () => o.onAsk("retire");
    popups.onHint = () => o.onHint();
    popups.onCard = (c) => o.onCard(c);
    popups.onCollectAt = (n) => {
      if (n === this.live.auto.collectAt) return;
      collectFrom(n);
      this.switch(switches());
    };
    popups.onAppeal = (a) => this.live.specialAppeal(a);
    popups.onSwitchDeck = () => view.screen.pressSwitch();
    popups.deckFace = () => view.screen.deckFace();
    view.screen.onSkip = () => this.skip();
    view.screen.onGoOn = () => this.wait.release();
    view.screen.onSwitch = (what, on) => {
      const s = { ...switches(), [what]: on };
      // playing by itself and waiting for you rule each other out
      if (what === "skills" && on) s.wait = false;
      if (what === "wait" && on) s.skills = false;
      localStorage.setItem(SWITCHES, JSON.stringify(s));
      this.switch(s);
    };
    const fit = () => view.resize(root.clientWidth, root.clientHeight, Math.min(devicePixelRatio, 2));
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(root);
    const hidden = () => document.hidden && this.pause();
    document.addEventListener("visibilitychange", hidden);
    this.off.push(() => watch.disconnect(), () => document.removeEventListener("visibilitychange", hidden), () => view.canvas.removeEventListener("webglcontextlost", runContextLost));
    this.touch();
    this.begin();
    let last = performance.now();
    const frame = (now: number) => {
      this.frameId = requestAnimationFrame(frame);
      this.frame(Math.min((now - last) / 1000, 0.1));
      if (this.phase === "playing" && this.held === null) runFrame(this.t, now - last);
      last = now;
      root.dataset.ready = "1";
    };
    this.frameId = requestAnimationFrame(frame);
    this.go("ready");
  }

  /** Fetches everything the live needs. `signal` gives up on it (the page went back). */
  static async open(root: HTMLElement, canvas: HTMLCanvasElement, o: PlayOptions, signal: AbortSignal, silent = false): Promise<Play> {
    const view = new StageView(canvas);
    // a context lost while the live loads (its textures going up) is told too
    canvas.addEventListener("webglcontextlost", runContextLost);
    const loading = silent ? Promise.resolve(null) : StageSound.load(o.set.music.sound);
    try {
      const [sound] = await Promise.all([loading, view.load(o.cast, o.set)]);
      signal.throwIfAborted();
      void sound?.ready([...view.cues, "se_quest_icon_0001", "se_quest_icon_0002", "se_quest_missionok_0001", "se_quest_cardchange_0001", "se_quest_cancel_0001"]);
      return new Play(view, sound, o, root);
    } catch (e) {
      canvas.removeEventListener("webglcontextlost", runContextLost);
      view.dispose();
      void loading.then((s) => s?.close(), () => {}); // the picture may have failed with the sound still on its way
      throw e;
    }
  }
  close(): void {
    this.closed = true;
    cancelAnimationFrame(this.frameId);
    for (const f of this.off.splice(0)) f();
    void this.sound?.close();
    this.view.dispose();
  }

  /** the run's record (replay.ts): its seed and what was done, frame by frame */
  log!: RunLog;
  /** the Grand Prix service's answer to the run's record, asked for as the live ends */
  private sent: ReturnType<NonNullable<NonNullable<PlayOptions["result"]["grandPrix"]>["submit"]>> | null = null;
  private begin(): void {
    // (begin runs as the live opens and again at its start: a counted run, which can't start over, keeps its seed throughout)
    const seed = this.o.seed ?? newSeed();
    this.live = new Live(this.o.set, { love: 0, fanLevels: {} }, seededRng(seed));
    this.log = record(this.live, seed);
    this.wait = new Wait(this.live, false, (on) => {
      this.sound?.pause(on);
      this.view.screen.waiting = on;
    });
    this.view.bind(this.live);
    this.voices?.bind(this.live);
    this.view.screen.waiting = false;
    this.skipping = false;
    this.switch(switches());
    this.t = 0;
    this.view.seek(0);
    this.view.state("ready");
  }
  private switch(s: Switches): void {
    Object.assign(this.live.auto, { skills: s.skills, collect: s.collect, collectAt: s.collectAt });
    this.wait.set(s.wait);
    this.view.screen.waits = s.wait;
  }
  /** The skip button: the rest plays itself out unseen, and then it's the end. */
  private skip(): void {
    if (this.phase !== "playing") return;
    this.wait.set(false);
    this.wait.release();
    this.sound?.stop();
    Object.assign(this.live.auto, { skills: true, collect: true });
    this.skipping = true;
    runSkipped();
    this.view.quiet(true);
    this.sound?.pause(true); // (nothing's said either)
    while (this.live.state !== "finished") {
      this.t += SKIP_STEP;
      this.live.tick(this.t);
    }
    this.sound?.hush();
    this.sound?.pause(false);
    this.view.quiet(false);
    this.view.seek(this.t);
    this.view.advance(this.t, 0);
    this.finish();
  }
  private go(phase: Phase): void {
    this.phase = phase;
    this.view.showResult = phase === "result";
    this.o.onPhase(phase);
  }

  /** From a tap, so the browser lets it make sound. */
  async start(): Promise<void> {
    if (this.phase !== "ready" && this.phase !== "paused" && this.phase !== "result") return;
    this.sound?.stop();
    this.sound?.pause(false);
    this.begin();
    runStarted();
    this.go("countdown");
    await this.sound?.unlock();
    void this.view.loadResult();
    this.view.screen.overlays.countdown(() => {
      if (this.closed) return;
      this.sound?.start();
      this.view.state("playing");
      this.live.start();
      this.go("playing");
    });
  }
  /** the live holds; false if it isn't on */
  private hold(): boolean {
    if (this.phase !== "playing") return false;
    this.view.screen.hand.up(0, 0, false); // a finger on a card lets go of it
    this.sound?.pause(true);
    this.go("paused");
    return true;
  }
  pause(what: MenuPage = "menu"): void {
    if (this.hold()) this.view.popups.openMenu(what);
  }
  /** ends the pause: closing the popup that's open goes on */
  closeMenu(): void {
    this.view.popups.close();
  }
  escape(): void {
    if (this.phase === "paused" || this.phase === "result") this.view.popups.escape();
  }
  resume(): void {
    if (this.phase !== "paused") return;
    if (!this.wait.holding) this.sound?.pause(false); // (it may have been holding the song already)
    this.go("playing");
  }
  private finish(): void {
    const love = this.live.score.total;
    runFinished(this.t, this.o.set.stage.scores.filter((s) => love >= BigInt(s)).length);
    this.go("clear");
    this.view.state("finish");
    this.sound?.effect("se_quest_livefinish_0001");
    // fetched now, to be ready as the result comes up
    this.resultLine = this.lineForResult();
    if (this.resultLine) void this.sound?.line(this.resultLine);
    void this.sound?.line(RESULT_MUSIC);
    this.sent = this.o.result.grandPrix?.submit?.(this.log, love).catch(() => null) ?? null;
    this.view.screen.overlays.finish(() => void this.result());
  }
  private resultLine: string | null = null;
  /** QuestLiveResultSceneController.GetResultPlayVoiceName: the song's center by stars reached (a stage with one target: met or
   *  not), one of her three at random */
  private lineForResult(): string {
    const { scores } = this.o.set.stage;
    const love = this.live.score.total;
    const stars = scores.filter((s) => love >= BigInt(s)).length;
    const kind = scores.length === 3 ? ["failed", "clear1", "clear2", "clear3"][stars] : stars ? "clear3" : "failed";
    return `vo_chara_m${String(this.o.set.music.center).padStart(4, "0")}_${kind}_000${1 + Math.floor(Math.random() * 3)}`;
  }
  private async result(): Promise<void> {
    const screen = await this.view.loadResult();
    if (this.closed) return;
    const { stage } = this.o.set;
    const love = this.live.score.total;
    const before = bestLove(stage.id);
    const best = love > before ? love : before;
    localStorage.setItem(bestKey(stage.id), String(best));
    if (love > before && this.o.result.deck) localStorage.setItem(bestDeckKey(stage.id), JSON.stringify(this.o.result.deck));
    const { kind, season } = this.o.result;
    const total = season?.reduce((sum, id) => sum + bestLove(id), 0n);
    void this.view.popups.prepareReport(this.live);
    let grandPrix = this.grandPrixResult(love);
    const sent = this.sent && (await this.sent);
    if (this.closed) return;
    if (sent && grandPrix) grandPrix = { ...grandPrix, rows: sent.rows, pt: sent.pt, best: sent.best };
    screen.show({ stage: this.o.result.stage, kind, season: total === undefined ? undefined : { total, add: love > before ? love - before : 0n }, love, best, isBest: love > before, scores: stage.scores, cleared: love >= BigInt(stage.scores[0]), grandPrix });
    this.go("result");
    this.sound?.effect("se_quest_result_0001");
    // the center's line over anything still being said, then the result's music
    this.sound?.hush();
    if (this.resultLine) this.sound?.speak(this.resultLine);
    this.sound?.resultMusic();
  }

  /** A Grand Prix run's bonus rows and Pt. (gp/points.ts), from the deck, the song's singers and the targets reached */
  private grandPrixResult(love: bigint) {
    const gp = this.o.result.grandPrix;
    if (!gp) return undefined;
    const { set } = this.o;
    const stars = set.stage.scores.filter((s) => love >= BigInt(s)).length;
    const rows = bonusRows(gp.bonuses, set.deck, [set.music.center, ...set.music.singers], gp.clear, stars);
    return { rows, pt: grandPrixPoints(love, rows), rehearsal: gp.rehearsal, best: 0n };
  }

  private step(dt: number): void {
    this.t += dt;
    this.live.tick(this.t);
    this.view.advance(this.t, dt);
    this.wait.update(dt);
    this.voices?.update(dt);
    if (this.voices) for (const cue of this.voices.ready()) void this.sound!.line(cue);
  }
  /** play through to a moment, without drawing */
  reach(at: number): void {
    this.held = at;
    this.begin();
    this.view.state("playing");
    this.live.start();
    this.go("playing");
    while (this.t + FRAME <= at) this.step(FRAME);
  }
  private frame(dt: number): void {
    if (this.held === null) {
      if (this.phase === "playing" && this.wait.holding) this.view.screen.hand.update(dt);
      else if (this.phase === "playing") {
        // the song is the clock; the live moves on at most MAX_RATE times a second of it, the most a run's record may hold (replay.ts:
        // a screen faster than 240 Hz draws every frame, the live only every 1/240 s of song)
        const at = this.sound!.time;
        if (at - this.t >= 1 / MAX_RATE) this.step(at - this.t);
        if (this.live.state === "finished") this.finish();
      } else if (this.phase === "paused") this.view.popups.update(dt);
      else this.view.idle(dt);
    }
    this.view.render();
  }

  // --- a finger on the canvas
  private touch(): void {
    const { canvas } = this.view;
    let finger: number | null = null;
    const at = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return this.view.at(e.clientX - r.left, e.clientY - r.top);
    };
    const on = (type: string, f: (e: PointerEvent) => void) => {
      canvas.addEventListener(type, f as EventListener);
      this.off.push(() => canvas.removeEventListener(type, f as EventListener));
    };
    on("pointerdown", (e) => {
      if (finger !== null) return;
      finger = e.pointerId;
      canvas.setPointerCapture(e.pointerId);
      const [x, y] = at(e);
      if (this.phase === "result") {
        const { result, popups } = this.view;
        if (popups.open) popups.down(x, y);
        else if (result!.screen.hit(result!.ok, x, y)) {
          this.sound?.effect("se_quest_tap_0001");
          this.o.onLeave();
        } else if (result!.screen.hit(result!.report, x, y)) {
          this.sound?.effect("se_quest_tap_0001");
          void popups.openReport(this.live);
        }
      } else if (this.phase === "playing") this.view.screen.down(x, y);
      else if (this.phase === "paused") this.view.popups.down(x, y);
    });
    on("pointermove", (e) => {
      if (e.pointerId !== finger) return;
      if (this.phase === "playing") this.view.screen.hand.move(...at(e));
      else if (this.phase === "paused" || this.phase === "result") this.view.popups.move(...at(e));
    });
    for (const type of ["pointerup", "pointercancel"])
      on(type, (e) => {
        if (e.pointerId !== finger) return;
        finger = null;
        const ok = type === "pointerup";
        if (this.phase === "paused" || this.phase === "result") this.view.popups.up(...at(e), ok);
        this.view.screen.hand.up(...at(e), ok && this.phase === "playing");
      });
    on("wheel", (e) => (this.phase === "paused" || this.phase === "result") && this.view.popups.wheel(((e as unknown as WheelEvent).deltaY * 1920) / canvas.clientHeight));
  }
  /** for src/stage/tools */
  now() {
    return { t: this.t, sound: this.sound?.time, phase: this.phase, score: String(this.live.score.total), hearts: this.live.hearts.count };
  }
}

const bestKey = (stage: number) => `idol-stage:best:${stage}`;
/** the LIVE準備 window's BEST LOVE時 tab (QuestLiveStandbyBestLoveDeckView): the deck of the stage's best LOVE in this browser */
export interface BestDeck { term: number; slots: [number, number, number, number][]; ace: number }
const bestDeckKey = (stage: number) => `idol-stage:best-deck:${stage}`;
export function bestDeck(stage: number): BestDeck | null {
  try {
    return JSON.parse(localStorage.getItem(bestDeckKey(stage)) ?? "null") as BestDeck | null;
  } catch {
    return null;
  }
}
export function bestLove(stage: number): bigint {
  try {
    return BigInt(localStorage.getItem(bestKey(stage)) ?? 0);
  } catch {
    return 0n;
  }
}
