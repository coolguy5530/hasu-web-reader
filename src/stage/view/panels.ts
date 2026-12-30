/**
 * The panels only some decks and stages bring out (client 5.1.0): modes (QuestLiveModeManager 0x434ABC4..), a combo's row of members
 * (ComboInduceUI 0x43698B4.., ComboInduceMember 0x43690A4..), challenges (IngameMissionUI 0x436ADDC..), 開花宣言's gauge
 * (QuestLiveGenesisSkillGauge 0x4324B7C..), gauges without an end, mental that can't fall (DisableMentalDownEffect 0x4326D90..), and the
 * cards waiting on the stage (QuestLiveProxySkillManager 0x431A4A0.., QuestLiveProxyCardView 0x4319048..).
 */
import type { CardModel } from "../engine/cards";
import type { Live } from "../engine/live";
import type { AbsorbInfo } from "../engine/proxy";
import { Cutin } from "./cutin";
import { mix, outQuad } from "./tween";
import type { CardPictures } from "./ui/cards";
import { MIX } from "./ui/batch";
import { digits, grouped, number } from "./ui/digits";
import { gaugeNodes } from "./ui/gauge";
import { showCard, type Face } from "./ui/hand";
import { simple } from "./ui/pictures";
import type { Screen, UiNode, World } from "./ui/screen";
import { en } from "../english";

const pad = (n: number) => String(n).padStart(4, "0");
/** seconds each mode's icon stays, when there's more than one */
const MODE_TURN = 2;
/** ComboInduceUI.FrameWidth (0x1B02550) and the row's spacing, by how many members there are */
const COMBO = [{ until: 7, width: 509, gap: 4 }, { until: 10, width: 532, gap: 4 }, { until: Infinity, width: 532, gap: 4 }];
const ROOTS = ["_root", "_root9", "_root11"];
const TAIL = ["", "9", "11"];
/** mental that can't fall blinks through its last seconds */
const BLINK = 5;
/** the waiting cards' column: its foot from the screen's corner, how far apart, how long its moves take */
const COLUMN = { x: 1.16, y: 10.855, apart: 1.77, room: 5.31, move: 0.5 };
/** ColorFailure: what a skipped challenge fades to */
const SKIPPED = 0.603922;

export class Panels {
  private live!: Live;
  private readonly ticks: ((dt: number) => void)[] = [];
  private readonly begin: ((live: Live) => void)[] = [];
  readonly buttons: { node: UiNode; press: () => void }[] = [];
  /** effects that hang on a gauge, by name */
  private readonly effects = new Map<string, { cutin: Cutin; at: UiNode; on: boolean }>();
  /** what's drawn in the UI camera's world rather than on its canvas */
  readonly world: UiNode;

  constructor(private readonly screen: Screen, private readonly pictures: CardPictures, private readonly onSound: (cue: string) => void) {
    this.world = screen.nodes.find((n) => n.name === "QuestLiveProxySkillManager")!;
    this.modes();
    this.combo();
    this.missions();
    this.genesis();
    this.endless();
    this.proxies();
  }

  /** The effects a deck's skills bring: `actions` are their eActionTypes. */
  async load(actions: Set<number>): Promise<void> {
    const { screen } = this;
    const want: [string, UiNode][] = [];
    if (actions.has(34)) want.push(["skill_ui_effect_0034", screen.script("QuestLiveMentalGauge").node]);
    if (actions.has(39)) {
      ["QuestLiveSkillGauge", "QuestLiveVoltageGauge", "QuestLiveMentalGauge"].forEach((c, i) => want.push([`skill_ui_effect_0039_${i + 1}`, screen.script(c).to("_InfinityMarkObj")]));
    }
    if (actions.has(46)) for (const v of screen.scripts("QuestLiveProxyCardView")) want.push([`skill_ui_effect_0046#${v.node.index}`, v.to("_spriteCardView")]);
    await Promise.all(want.map(async ([name, at]) => {
      if (!this.effects.has(name)) this.effects.set(name, { cutin: await Cutin.load(name.split("#")[0]), at, on: false });
    }));
  }
  bind(live: Live): void {
    this.live = live;
    for (const e of this.effects.values()) e.on = false;
    for (const f of this.begin) f(live);
  }
  update(dt: number): void {
    for (const t of this.ticks) t(dt);
    for (const e of this.effects.values()) {
      if (!e.on) continue;
      const { unit } = this.screen;
      const { m } = e.at;
      const k = Math.hypot(m[0], m[1]) * unit;
      e.cutin.screen.unit = unit;
      const w: World = { p: [m[4] * unit, m[5] * unit, 0], q: [0, 0, 0, 1], s: [k, k, k], m: [k, 0, 0, 0, k, 0, 0, 0, k] };
      e.cutin.update(dt, w);
    }
  }
  roots(): UiNode[] {
    return [...this.effects.values()].filter((e) => e.on).map((e) => e.cutin.root);
  }
  private effect(name: string, on: boolean, only?: (n: UiNode) => boolean): void {
    const e = this.effects.get(name);
    if (!e || e.on === on) return;
    e.on = on;
    if (!on) return;
    e.cutin.play();
    if (only) for (const n of e.cutin.root.children) n.active = only(n);
    e.cutin.fire(e.cutin.root);
  }
  dispose(): void {
    for (const e of this.effects.values()) e.cutin.dispose();
  }

  // --- モード
  private modes(): void {
    const s = this.screen.script("QuestLiveModeManager");
    const icon = s.to("_modeIcon");
    let at = 0;
    let t = 0;
    this.begin.push((live) => {
      at = t = 0;
      s.to("_background").active = icon.active = live.modes.state.size > 0;
      s.to("_modeChangeInduceObj").active = false;
    });
    this.ticks.push((dt) => {
      const { state } = this.live.modes;
      const ids = [...state.keys()].sort((a, b) => a - b);
      s.to("_background").active = icon.active = ids.length > 0;
      if (!ids.length) return;
      if (ids.length > 1 && this.live.state === "playing" && (t += dt) > MODE_TURN) {
        t = 0;
        at++;
      }
      const id = ids[at % ids.length];
      icon.img!.sprite = this.pictures.sprite(`icon_mode_${state.get(id) ? "on" : "off"}_${pad(id)}_ingame`) ?? null;
    });
  }

  // --- the members a combo needs, and what each last spent
  private combo(): void {
    const { screen } = this;
    const ui = screen.script("ComboInduceUI");
    const row = ui.list("_comboInduceMembers").map((n) => screen.scripts("ComboInduceMember").find((s) => s.node === n)!);
    const frame = ui.to("_imageFrame");
    let shown: { chara: number; ap: number; t: number }[] | null = null;
    let playing = false;
    let kind = 0;
    const part = (i: number, f: string) => row[i].to(f + TAIL[kind]);
    const lay = () => {
      const { members } = this.live.combo;
      shown = members.map((m) => ({ chara: m.chara, ap: -1, t: Infinity }));
      kind = COMBO.findIndex((c) => members.length < c.until);
      ui.to("_horizontalLayoutGroup").def.lay!.Spacing = COMBO[kind].gap;
      frame.w = COMBO[kind].width;
      row.forEach((s, i) => {
        s.node.active = i < members.length;
        ROOTS.forEach((r, k) => (s.to(r).active = k === kind));
        if (i >= members.length) return;
        part(i, "_imageIcon").img!.sprite = this.pictures.sprite(`ui_combo_induce_icon_${members[i].chara}`) ?? null;
        part(i, "_imageSignal").img!.sprite = this.pictures.sprite(`ui_ingame_link_signal_${members[i].chara}`) ?? null;
        clear(i);
      });
    };
    const clear = (i: number) => {
      shown![i].ap = -1;
      shown![i].t = Infinity;
      part(i, "_textAp").txt!.text = "";
      for (const f of ["_imageSignal", "_imageLink", "_particleCircleEffect", "_particleCircleEndEffect"]) part(i, f).active = false;
    };
    this.begin.push(() => {
      shown = null;
      playing = false;
      ui.node.active = false;
    });
    this.ticks.push((dt) => {
      const { combo } = this.live;
      ui.node.active = combo.active;
      if (!combo.active) {
        shown = null;
        return;
      }
      if (!shown || shown.length !== combo.members.length || shown.some((s, i) => s.chara !== combo.members[i].chara)) lay();
      combo.members.forEach((m, i) => {
        const s = shown![i];
        if (m.ap !== s.ap) {
          clear(i);
          s.ap = m.ap;
          if (m.ap >= 0) {
            part(i, "_textAp").txt!.text = number(m.ap);
            part(i, "_imageSignal").active = true;
            const circle = part(i, "_particleCircleEffect");
            circle.active = true;
            for (const n of circle.all()) n.ps?.start();
            this.onSound("se_quest_icon_0001");
            s.t = 0;
          }
        }
        // the link lights between two that both have theirs
        part(i, "_imageLink").active = m.ap >= 0 && i > 0 && combo.members[i - 1].ap >= 0;
        if (s.t < 1 && (s.t += dt) >= 1) {
          const end = part(i, "_particleCircleEndEffect");
          end.active = true;
          for (const n of end.all()) n.ps?.start();
        }
      });
      if (combo.playing !== playing) {
        playing = combo.playing;
        if (playing) for (const n of ui.to(kind ? "_particleEffect9" : "_particleEffect").all()) n.ps?.start();
        else this.onSound("se_quest_icon_0002");
      }
    });
  }

  // --- チャレンジ
  private missions(): void {
    const s = this.screen.script("IngameMissionUI");
    let love = 0n;
    const tint = (v: number) => {
      for (const f of ["_imageFrameNormal", "_imageFrameRare", "_imageKosuzu", "_imageMissionTextBack", "_imageClearCount", "_imageClearCountBack"]) {
        const { img } = s.to(f);
        if (img) img.color = [v, v, v, 1];
      }
    };
    this.begin.push((live) => {
      s.node.active = false;
      live.on.love.subscribe((l) => {
        if (!l.hearts) love = l.amount;
      });
      live.on.mission.subscribe((what) => {
        const m = live.missions;
        const r = m.current!;
        if (what === "new") {
          s.node.active = true;
          tint(1);
          s.to("_imageFrameNormal").active = !r.rare;
          s.to("_imageFrameRare").active = r.rare;
          s.to("_imageButtonSkip").img!.sprite = s.pictures("_skipButtonSprites")[r.rare ? 1 : 0];
          s.to("_textMissionText").txt!.text = en(r.text).replace("$TargetValue$", String(m.target));
          s.to("_textClearCount").txt!.text = String(m.cleared);
          s.to("_goMissionClear").active = false;
        } else if (what === "clear") {
          this.onSound("se_quest_missionok_0001");
          s.to("_goMissionClear").active = true;
          s.to("_textScore").txt!.text = digits(`.${grouped(love)}`);
        } else {
          this.onSound("se_quest_tap_0001");
          tint(SKIPPED);
        }
      });
    });
    this.buttons.push({ node: s.to("_buttonSkip"), press: () => this.live.missions.skip() });
  }

  // --- 開花宣言
  private genesis(): void {
    const { screen } = this;
    const s = screen.script("QuestLiveGenesisSkillGauge");
    const speakers = [screen.script("QuestLiveSkillGauge").to("_gaugeObject"), screen.script("QuestLiveMentalGauge").to("_gaugeObject"), screen.script("QuestLiveVoltageGauge").to("_voltageObject")];
    const bars = [s.to("genesisLeftGauge"), s.to("genesisRightGauge")];
    let clock = 0;
    let full = 0;
    /** its picture, drawn by its own shader instead */
    const flower = (n: UiNode, kind: typeof MIX.wave | typeof MIX.bar, filled: () => number) => {
      n.img!.on = false;
      const p = n.img!.sprite!;
      screen.paint.set(n, (batch) => {
        const rect: [number, number, number, number] = [-n.width / 2, -n.height / 2, n.width, n.height];
        const [[, , u, v], , [, , u1, v1]] = simple(p, rect);
        batch.flower(kind, [u, v, u1 - u, v1 - v], rect, n.m, clock, filled(), n.opacity, p.map);
      });
    };
    for (const b of bars) flower(b, MIX.wave, () => mix(from, to, t));
    for (const f of ["genesisLeftBar", "genesisRightBar"]) flower(s.to(f), MIX.bar, () => full);
    let on = false;
    let from = 0;
    let to = 0;
    let t = 1;
    const show = (v: boolean) => {
      on = v;
      for (const f of ["genesisObject", "genesisLeftGaugeObject", "genesisRightGaugeObject", "genesisFlowerCountMark"]) s.to(f).active = v;
      for (const n of speakers) n.active = !v;
      if (v) for (const f of ["genesisLeftGaugeObject", "genesisRightGaugeObject"]) for (const n of s.to(f).all()) n.ps?.start();
      from = to = full = 0;
      t = 1;
    };
    this.begin.push((live) => {
      show(false);
      live.on.genesis.subscribe(show);
    });
    this.ticks.push((dt) => {
      if (!on) return;
      const { gauge } = this.live.genesis;
      const v = Math.min(1, gauge / 100);
      s.to("currentValueText").txt!.text = number(gauge);
      if (v !== to) [from, to, t] = [mix(from, to, t), v, 0]; // (0.2 s at one speed)
      t = Math.min(1, t + dt / 0.2);
      clock += dt;
      full = v;
    });
  }

  // --- gauges with no end, and mental that can't fall
  private endless(): void {
    const { screen } = this;
    const gauges = (["QuestLiveSkillGauge", "QuestLiveVoltageGauge", "QuestLiveMentalGauge"] as const).map((c) => screen.script(c));
    const words = [gauges[0].to("_currentValueText"), null, gauges[2].to("_maxValueText")];
    this.ticks.push(() => {
      const { ap, voltage, mental, genesis, songTime } = this.live;
      [ap.infinity, voltage.infinity, mental.infinity].forEach((on, i) => {
        gauges[i].to("_InfinityMarkObj").active = on;
        if (on && words[i]) words[i]!.txt!.text = "";
        this.effect(`skill_ui_effect_0039_${i + 1}`, on);
      });
      const kept = mental.noDown.length > 0 && !genesis.active;
      const last = kept && !mental.noDown.some((n) => n.end > songTime + BLINK);
      this.effect("skill_ui_effect_0034", kept, (n) => !n.name.endsWith(last ? "0034a" : "0034b"));
      const e = this.effects.get("skill_ui_effect_0034");
      if (e?.on) {
        for (const n of e.cutin.root.children) {
          const a = n.name.endsWith("0034a");
          if (!a && !n.name.endsWith("0034b")) continue;
          const want = a !== last;
          if (want && !n.active) e.cutin.fire(n);
          n.active = want;
        }
      }
    });
  }

  // --- cards on the stage taking in effects
  private proxies(): void {
    const { screen, world } = this;
    const views = screen.scripts("QuestLiveProxyCardView").map((s) => {
      const body = s.to("_spriteCardView");
      const root = body.find("CardRoot");
      const face: Face = { art: root.find("CardCharacter"), frame: root.find("CardFrame"), icon: root.find("SkillIcon"), cost: root.find("SkillCost"), gauge: gaugeNodes(root) };
      return { node: s.node, body, root, face, flash: body.find("questlive_skill_deck_flash"), info: null as AbsorbInfo | null, y: { from: 0, to: 0, t: 1 }, in: 1, out: Infinity, total: 0, cost: -1 };
    });
    type View = (typeof views)[number];
    let coming: { info: AbsorbInfo; in: number }[] = [];
    const move = (now: boolean) => {
      const all = views.filter((v) => v.info);
      const apart = all.length > 1 ? Math.min(COLUMN.room / (all.length - 1), COLUMN.apart) : 0;
      all.forEach((v, i) => {
        const to = i * apart;
        if (now && i === all.length - 1) v.y = { from: to, to, t: 1 };
        else if (v.y.to !== to) v.y = { from: v.y.from + (v.y.to - v.y.from) * outQuad(v.y.t), to, t: 0 };
        v.root.sort = [0, -200 - 3 * i];
        v.flash.sort = [0, -190 - 3 * i];
      });
    };
    const leave = (v: View) => {
      v.info = null;
      v.node.active = false;
      for (const n of v.body.all()) n.ps?.clear();
      this.effect(`skill_ui_effect_0046#${v.node.index}`, false);
      // the freed one goes to the end of the line
      views.splice(views.indexOf(v), 1);
      views.push(v);
      move(false);
    };
    this.begin.push(() => {
      coming = [];
      for (const v of [...views]) if (v.info) leave(v);
      for (const v of views) v.node.active = false;
    });
    /** StartView, when the card's own flight has ended */
    this.ticks.push((dt) => {
      const { infos } = this.live.proxy;
      for (const info of infos) if (!coming.some((c) => c.info === info) && !views.some((v) => v.info === info)) coming.push({ info, in: 1 });
      coming = coming.filter((c) => infos.includes(c.info));
      for (const c of [...coming]) {
        if ((c.in -= dt) > 0) continue;
        const v = views.find((x) => !x.info);
        if (!v) continue;
        coming.splice(coming.indexOf(c), 1);
        showCard(v.face, c.info.card as CardModel, this.pictures);
        Object.assign(v, { info: c.info, in: 0, out: Infinity, total: 0, cost: c.info.card.cost });
        v.node.active = v.root.active = true;
        move(true);
      }
      // the footer's corner, in the world
      const w = this.canvas.width * screen.unit;
      const h = this.canvas.height * screen.unit;
      for (const v of views) {
        if (!v.info) continue;
        if (v.y.t < 1) v.y.t = Math.min(1, v.y.t + dt / COLUMN.move);
        const x = -w / 2 + COLUMN.x;
        const y = -h / 2 + COLUMN.y + mix(v.y.from, v.y.to, outQuad(v.y.t));
        [v.node.x, v.node.y] = [x - world.x, y - world.y];
        v.in = Math.min(1, v.in + dt / COLUMN.move);
        const k = outQuad(v.in);
        [v.body.x, v.body.y] = [mix(-x, 0, k), mix(-y, 0, k)];
        const total = v.info.kinds.reduce((s, a) => s + Math.abs(a.total), 0);
        if (total !== v.total) {
          v.total = total;
          this.effect(`skill_ui_effect_0046#${v.node.index}`, false);
          this.effect(`skill_ui_effect_0046#${v.node.index}`, true);
        }
        if (v.info.card.cost !== v.cost) v.face.cost.txt!.text = number((v.cost = v.info.card.cost));
        // PlayInduceAnimation: a flash, and the card's gone half way through it
        if (!infos.includes(v.info) && v.out === Infinity) {
          v.out = 0;
          for (const n of v.flash.all()) n.ps?.start();
        }
        if (v.out < Infinity) {
          const { len } = v.flash.def.ps!;
          v.out += dt;
          if (v.out >= len! / 2) v.root.active = false;
          if (v.out >= len!) leave(v);
        }
      }
    });
  }
  /** the canvas's size, from the view */
  canvas = { width: 1080, height: 1920 };
}
