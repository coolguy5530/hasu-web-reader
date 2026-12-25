/**
 * The live's own screen, from QuestLive.unity's components (client 5.1.0): the score board (QuestLiveScoreGauge 0x43290EC..,
 * LightGaugeController 0x4339908.., QuestLiveScoreGaugeEffect 0x432A4E8..), the AP, mental and voltage speakers (SetGauge 0x432C894,
 * SetFillAmount 0x4326268, 0x432EC68), the hearts' count (0x433572C), the mood graph (MoodGraphView 0x433BA8C.., QuestLiveAnalyzer
 * 0x4337B30..), the auto buttons (0x433E3C0..) and the special appeal's (0x436C9F4..).
 */
import type * as THREE from "three";
import type { Live } from "../../engine/live";
import { inOutFlash, mix, outBack, outQuad } from "../tween";
import type { Batch } from "./batch";
import type { CardPictures } from "./cards";
import { digits, grouped, number } from "./digits";
import { HandView } from "./hand";
import { Panels } from "../panels";
import { Overlays } from "./overlay";
import { simple } from "./pictures";
import type { Screen, UiNode } from "./screen";

/** GameDefine's line colours */
const MOOD_LINE = [0.949, 0.949, 0.949, 1];
const SECTION_LINE = [0.8706, 0.2392, 0.9137, 1];
const SLIDER_LINE = [0.5098, 0.7843, 0.9529, 1];
const LINE = 5;
const CHART_MOOD = 10;

type Tick = (dt: number) => void;

export class LiveScreen {
  readonly hand: HandView;
  private live!: Live;
  private readonly ticks: Tick[] = [];
  private readonly root: ReturnType<Screen["script"]>;
  private readonly buttons: { node: UiNode; press: () => void }[] = [];
  /** the pause button */
  onPause: () => void = () => {};
  onSkip: () => void = () => {};
  onAppeals: () => void = () => {};
  /** on with the song it's holding */
  onGoOn: () => void = () => {};
  onSwitch: (what: "skills" | "collect" | "wait", on: boolean) => void = () => {};
  /** the wait switch, and whether it's holding the song now */
  waits = false;
  set waiting(on: boolean) {
    this.root.to("_cancelWaitButton").active = this.root.to("_cancelWaitObject").active = on;
  }
  private readonly begin: ((live: Live) => void)[] = [];
  readonly overlays: Overlays;
  readonly panels: Panels;

  constructor(readonly screen: Screen, private readonly pictures: CardPictures, private readonly onSound: (cue: string) => void) {
    this.root = screen.script("QuestLiveController");
    screen.extra = { digits: pictures.digits, sprite: (n) => pictures.sprite(n) };
    this.hand = new HandView(screen, pictures);
    this.hide();
    this.overlays = new Overlays(screen, onSound);
    this.scoreBoard();
    this.speakers();
    this.hearts();
    this.analyzer();
    this.autoButtons();
    this.specialAppeal();
    this.deckCounts();
    this.panels = new Panels(screen, pictures, (cue) => this.onSound(cue));
    this.buttons.push(...this.panels.buttons);
    this.switchDeck();
    this.buttons.push({ node: this.root.to("_cancelWaitButton"), press: () => this.onGoOn() });
    this.buttons.push({ node: this.root.to("_skipButton"), press: () => this.onSkip() });
    this.buttons.push({ node: this.root.to("_pauseButton"), press: () => this.onPause() });
  }

  bind(live: Live): void {
    this.live = live;
    this.hand.bind(live);
    for (const f of this.begin) f(live);
    this.panels.bind(live);
  }
  update(dt: number): void {
    this.overlays.update(dt);
    if (!this.live) return;
    this.hand.update(dt);
    for (const t of this.ticks) t(dt);
    this.panels.update(dt);
  }

  /** QuestLiveSwitchDeckButton (0x436B4B4..0x436B808): between a deck and the ドレスカード it was split into */
  private switchDeck(): void {
    const s = this.screen.script("QuestLiveSwitchDeckButton");
    const button = s.to("_buttonSwitchDeck");
    const faces = s.pictures("_switchDeckButtonSprites");
    this.ticks.push(() => {
      const { deck, appeals } = this.live;
      // with added special appeals, it's in their list instead
      s.node.active = deck.isSplit && appeals.length <= 1;
      button.img!.sprite = faces[deck.side] ?? faces[0];
    });
    this.buttons.push({ node: button, press: () => {
      this.onSound("se_quest_cardchange_0001");
      this.live.hand.switchDeck();
    } });
  }

  // --- touch, in the canvas's units from its middle
  down(x: number, y: number): void {
    for (const b of this.buttons) if (this.screen.hit(b.node, x, y)) return b.press();
    if (this.hand.down(x, y)) return;
    if (this.screen.hit(this.root.to("_heartCollectionButton"), x, y)) this.live?.collect();
  }

  /** What the game's Initialize methods switch off for every live; the panels switch on what this one has. */
  private hide(): void {
    const { screen, root } = this;
    for (const n of [
      root.to("_cancelWaitButton"), root.to("_cancelWaitObject"), root.to("_switchDeckButton"), root.to("_countDown"), root.to("_ingameMissionUI"),
      root.to("_comboInduceUI"), root.to("_liveCanvas"), screen.script("SectionNoticeComponent").to("_canvas"),
    ]) n.active = false;
  }

  private scoreBoard(): void {
    const s = this.screen.script("QuestLiveScoreGauge");
    const text = s.to("_scoreText").txt!;
    const rows = ["_bRankLights", "_aRankLights", "_sRankLights"].map((f) => s.list(f));
    const sprites = ["_blueLight", "_greenLight", "_yellowLight"].map((f) => s.picture(f));
    const lit = [0, 0, 0];
    const glow = s.to("_backgroundEffect");
    let shown = 0n;
    let waiting: { amount: bigint; in: number }[] = [];

    const show = () => {
      text.text = digits(grouped(shown, 12), true);
      const { scores } = this.live.set.stage;
      const [b, a, top] = scores;
      const v = Number(shown);
      // one target runs the whole arc (TurnOnLightOnSingleTarget 0x432AFC8), three a stretch each (TurnOnLight 0x432AEF0)
      const all = rows.reduce((n, r) => n + r.length, 0);
      const on = scores.length === 1 ? Math.floor(Math.min(v / b, 1) * all) : 0;
      let before = 0;
      const rates = scores.length === 1 ? rows.map((r) => {
        const rate = Math.min(1, (on - before) / r.length);
        before += r.length;
        return rate;
      }) : [v / b, (v - b) / (a - b), (v - a) / (top - a)];
      rates.forEach((rate, i) => {
        if (rate < 0) return;
        const n = Math.floor(Math.min(rate, 1) * rows[i].length);
        for (; lit[i] < n; lit[i]++) {
          rows[i][lit[i]].img!.on = true;
          rows[i][lit[i]].children[0]?.ps?.start();
        }
      });
      if (glow.ps) glow.ps.play();
    };
    this.begin.push((live) => {
      shown = 0n;
      waiting = [];
      lit.fill(0);
      const one = live.set.stage.scores.length === 1;
      s.list("_iconStars").forEach((n, i) => (n.active = !one || i === 2));
      rows.forEach((r, i) => r.forEach((n) => {
        n.img!.sprite = sprites[one ? 0 : i];
        n.img!.on = false;
      }));
      show();
      live.on.love.subscribe((l) => {
        if (l.delay) waiting.push({ amount: l.amount, in: l.delay });
        else {
          shown += l.amount;
          show();
        }
        if (!l.lapsed) this.popUp(l.amount, l.hearts, l.rank);
      });
    });
    this.ticks.push((dt) => {
      let changed = false;
      for (const w of waiting) if ((w.in -= dt) <= 0) {
        shown += w.amount;
        changed = true;
      }
      if (!changed) return;
      waiting = waiting.filter((w) => w.in > 0);
      show();
    });
    this.scorePopUp();
  }

  private popUp!: (amount: bigint, hearts: number, rank: number) => void;
  /** PlayDeltaScoreEffect: the word, the hearts and the LOVE of a collect */
  private scorePopUp(): void {
    const s = this.screen.script("QuestLiveScoreGaugeEffect");
    const text = s.to("_deltaScoreText");
    const count = s.to("_deltaHeartCount").txt!;
    const word = s.to("_deltaScoreEval");
    const words = s.pictures("_deltaScoreEvalSprites");
    const board = s.to("_scoreBoardParticle");
    const all = s.node;
    let t = Infinity;
    let n = 0;
    let burst = false;
    text.txt!.each = (i) => {
      const u = t - 0.5 - (0.36 / Math.max(1, n - 1)) * i;
      const gone = outQuad((t - 0.5 - 1.66) / 0.24);
      const up = u < 0.12 ? outQuad(u / 0.12) : outQuad((0.24 - u) / 0.12);
      return { dy: u > 0 && u < 0.24 ? 30 * up : 0, scale: u < 0 ? 0.5 : mix(0.5, 1, outBack(u / 0.24)), alpha: u < 0 ? 0 : outQuad(u / 0.12) * (1 - Math.max(0, gone)) };
    };
    this.popUp = (amount, hearts, rank) => {
      text.txt!.text = digits(`.${grouped(amount)}`);
      text.txt!.color = [1, 1, 1, 1];
      n = grouped(amount).length + 1;
      count.text = number(hearts);
      word.img!.sprite = words[Math.min(rank, words.length - 1)];
      t = 0;
      burst = false;
      all.alpha = 0;
    };
    this.begin.push(() => {
      t = Infinity;
      all.alpha = 0;
    });
    this.ticks.push((dt) => {
      if (t > 4) return;
      t += dt;
      const u = t - 0.5;
      word.scale = [1, 1, 1].map((k) => k * 1.5 * (u < 0.12 ? 0 : outBack((u - 0.12) / 0.6))) as [number, number, number];
      all.alpha = u < 0.12 ? 0 : outQuad((u - 0.12) / 0.6) * (1 - outQuad((u - 2.16) / 0.24));
      if (!burst && u >= 0.5) {
        burst = true;
        for (const p of board.all()) p.ps?.start();
      }
    });
  }

  private speakers(): void {
    const { screen } = this;
    const ap = screen.script("QuestLiveSkillGauge");
    const mental = screen.script("QuestLiveMentalGauge");
    const voltage = screen.script("QuestLiveVoltageGauge");
    this.ticks.push(() => {
      const { live } = this;
      ap.to("_currentValueText").txt!.text = number(live.ap.point);
      const full = Math.min(2, Math.max(0, (live.ap.fill + live.ap.point) / 10));
      ap.to("_gaugeImage1").img!.fill = Math.min(1, full);
      ap.to("_gaugeImage2").img!.on = full > 1;
      ap.to("_gaugeImage2").img!.fill = full - 1;
      mental.to("_currentValueText").txt!.text = number(Math.trunc(live.mental.value));
      mental.to("_maxValueText").txt!.text = number(live.mental.max);
      mental.to("_gaugeImage").img!.fill = live.mental.fill;
      voltage.to("_levelText").txt!.text = number(live.voltage.baseLevel);
      voltage.to("_gaugeImage").img!.fill = live.voltage.fill;
    });
  }

  private hearts(): void {
    const s = this.screen.script("QuestLiveHeartInfo");
    const pad = (n: number) => digits(String(n).padStart(3, "0"));
    this.ticks.push(() => {
      s.to("_heartNumText").txt!.text = pad(this.live.hearts.count);
      s.to("_heartLimitNumText").txt!.text = pad(this.live.hearts.limit);
      s.to("_bonusScoreFactorText").txt!.text = number(Math.trunc(this.live.score.bonus.value));
    });
  }

  private analyzer(): void {
    const { screen } = this;
    const s = screen.script("QuestLiveAnalyzer");
    const g = screen.script("MoodGraphView");
    const area = g.to("_graphArea");
    const values = s.list("_moodValueTexts");
    const [start, end, fever] = [g.to("_startObject"), g.to("_endObject"), g.to("_feverObject")];
    const beat = s.to("_beatHeartValueText").txt!;
    let points: [number, number][] = [];
    const level = (v: number) => (v + 100) / 200;

    this.begin.push((live) => {
      const { chart, music } = live.set;
      // MoodGraphModel.GetGraphPoints: level until the next change, from the start to the end
      const keys = chart.filter((k) => k[1] === CHART_MOOD).map((k): [number, number] => [k[0] / 1000 / live.endTime, level(k[2])]);
      points = [];
      for (const [x, y] of keys) {
        if (points.length) points.push([x, points[points.length - 1][1]]);
        else if (x > 0) points.push([0, y]);
        points.push([x, y]);
      }
      points.push([1, points[points.length - 1][1]]);
      const w = 710; // GraphArea: 750 less 40
      const h = 130;
      start.y = (points[0][1] - 0.5) * h + h / 2;
      end.y = (points[points.length - 1][1] - 0.5) * h + h / 2;
      const times = [0, ...live.sectionTimes, live.endTime];
      const [a, b] = [times[music.fever - 1] / live.endTime, times[music.fever] / live.endTime];
      fever.x = a * w;
      fever.w = (b - a) * w;
    });

    const line = (batch: Batch, white: THREE.Texture, pts: [number, number][], color: number[]) => {
      const { width: w, height: h } = area;
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = [(pts[i - 1][0] - 0.5) * w, (pts[i - 1][1] - 0.5) * h];
        const [x1, y1] = [(pts[i][0] - 0.5) * w, (pts[i][1] - 0.5) * h];
        const d = Math.hypot(x1 - x0, y1 - y0) || 1;
        const [ux, uy] = [((x1 - x0) / d) * (LINE / 2), ((y1 - y0) / d) * (LINE / 2)];
        batch.shape([[x0 - ux + uy, y0 - uy - ux, 0, 0], [x1 + ux + uy, y1 + uy - ux, 1, 0], [x1 + ux - uy, y1 + uy + ux, 1, 1], [x0 - ux - uy, y0 - uy + ux, 0, 1]], area.m, color, white);
      }
    };
    screen.paint.set(g.to("_moodLineGraph"), (batch) => {
      const { live } = this;
      if (!live) return;
      [0, ...live.sectionTimes].forEach((t, i) => {
        const x = t / live.endTime;
        line(batch, screen.white, [[x, 0], [x, 1]], SECTION_LINE);
        const icon = this.pictures.section(live.sectionIcon(i));
        if (icon) batch.shape(simple(icon, [(x - 0.5) * area.width - 27.5, -area.height / 2 - 27.5 - 27.5, 55, 55]), area.m, [1, 1, 1, area.opacity], icon.map);
      });
      line(batch, screen.white, points, MOOD_LINE);
    });
    screen.paint.set(fever, (batch) => {
      const { live } = this;
      if (!live) return;
      const x = Math.min(1, live.songTime / live.endTime);
      line(batch, screen.white, [[x, 0], [x, 1]], SLIDER_LINE);
    });

    const notice = screen.script("SectionNoticeComponent");
    const [canvas, scaler, label] = [notice.to("_canvas"), notice.to("_scaler"), notice.to("_notificationLabel").txt!];
    this.ticks.push(() => {
      const { live } = this;
      const { mood } = live;
      values.forEach((n, i) => {
        n.active = i === (mood > 0 ? 0 : mood < 0 ? 2 : 1);
        if (n.active) n.txt!.text = number(mood);
      });
      beat.text = number(live.hearts.beatDisplay);
      // AlterUpdateSectionChange: from 5 s before a section to 1 s in
      const at = live.sectionTimes.find((t) => live.songTime >= t - 5 && live.songTime <= t + 1);
      canvas.active = at !== undefined;
      if (at === undefined) return;
      const t = live.songTime - at + 5;
      const set = (text: string, scale: number, alpha: number) => {
        label.text = text;
        scaler.scale = [scale, scale, 1];
        label.color[3] = alpha;
      };
      if (t < 0.5) set("to the Next Section...", t * 2, t * 2);
      else if (t < 1.5) set("to the Next Section...", 1, 1);
      else if (t < 2) set("to the Next Section...", mix(1, 1.2, (t - 1.5) * 2), 1 - (t - 1.5) * 2);
      else set(t < 3 ? "3" : t < 4 ? "2" : t < 5 ? "1" : "Start!", 1.2, 1);
    });
  }

  private autoButtons(): void {
    const s = this.screen.script("QuestLiveAutoPlay");
    const toggle = (field: string, get: () => boolean, set: (on: boolean) => void) => {
      const node = s.to(`${field}Button`);
      const [on, off] = [s.to(`${field}LabelOn`), s.to(`${field}LabelOff`)];
      this.buttons.push({ node, press: () => set(!get()) });
      this.ticks.push(() => {
        on.active = get();
        off.active = !get();
        node.find("ImageOn").active = get();
        node.find("ImageOff").active = !get();
      });
    };
    toggle("_autoUseSkill", () => this.live.auto.skills, (v) => this.onSwitch("skills", v));
    toggle("_autoCollectHeart", () => this.live.auto.collect, (v) => this.onSwitch("collect", v));
    toggle("_autoWait", () => this.waits, (v) => this.onSwitch("wait", v));
    this.ticks.push(() => {
      for (const f of ["_tmpAutoHeartCountOff", "_tmpAutoHeartCountOn"]) s.to(f).txt!.text = number(this.live.auto.collectAt);
    });
  }

  private specialAppeal(): void {
    const s = this.screen.script("QuestLiveSpecialAppealButton");
    const veil = s.to("_imageCardCharacter").parent!.find("ButtonOverlay").img!;
    let beat = 0;
    this.begin.push((live) => {
      const { music, deck } = live.set;
      const card = deck.find((d) => d.chara === music.center)?.main;
      s.node.active = !!live.appeal;
      if (!card || !live.appeal) return;
      s.to("_imageCardCharacter").img!.sprite = this.pictures.art(card);
      s.to("_imageSkillIcon").img!.sprite = this.pictures.icon(live.appeal.skill.data.icon);
    });
    this.buttons.push({ node: s.node.find("Root"), press: () => {
      // with ones a skill added, it opens the list of them all (TPopupQuestLiveExSpecialAppeal)
      if (this.live.moreAppeals.length) this.onAppeals();
      else this.live.specialAppeal();
    } });
    this.ticks.push((dt) => {
      const { live } = this;
      if (!live.appeal) return;
      s.node.active = !live.appeal.used || live.moreAppeals.length > 0; // a skill can make it usable again
      if (!s.node.active) return;
      s.to("_skillCostText").txt!.text = number(live.appeal.skill.cost);
      const can = !live.mental.isDown && live.ap.pays(live.appeal.skill.cost);
      s.to("_imageGlow").active = can;
      beat = live.mental.isDown ? beat + dt : 0;
      veil.color = live.mental.isDown ? [1, 0, 0, mix(0.5, 0.375, inOutFlash((beat % 2) / 2, 2))] : can ? [0, 0, 0, 0] : [0, 0, 0, 0.5];
    });
  }

  private deckCounts(): void {
    const [grave, deck, all] = [this.root.to("_graveyardCount"), this.root.to("_deckCount"), this.root.to("_allDeckCardCount")];
    this.ticks.push(() => {
      const { cards } = this.live.deck;
      const n = (b: number) => cards.filter((c) => c.board === b).length;
      deck.txt!.text = number(n(1));
      grave.txt!.text = number(n(3));
      all.txt!.text = number(cards.length);
    });
  }

  sound(cue: string): void {
    this.onSound(cue);
  }
}
