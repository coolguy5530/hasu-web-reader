/**
 * What shows while a section's own rule is on (client 5.1.0, QuestLiveSectionEffect 0x435A44C..0x435C458, SectionEffect
 * 0x435A12C..0x435BF50): an effect on the gauge it's about, or over the stage, and the big frame of the special section.
 */
import type { StageSet } from "../engine/data";
import type { Live } from "../engine/live";
import { Cutin } from "./cutin";
import { cameraZ } from "./camera";
import type { Mat, Screen, UiNode, World } from "./ui/screen";

/** the fields of the game's component that say what an action's effect hangs on; the others are on the stage */
const ON: Record<number, string> = {
  1001: "_voltageGauge", 1002: "_mentalGauge", 1003: "_mentalGauge", 1004: "_voltageGauge", 1005: "_voltageGauge", 1008: "_skillGauge", 1009: "_skillGauge",
  1010: "_liveAnalyzer", 1011: "_liveAnalyzer", 1014: "_deckManager", 1015: "_deckManager",
};
/** ActionGroups: while one of a group shows, another doesn't start */
const GROUPS = [[1001, 1005], [1006, 1007], [1010, 1011]];
const SPECIAL = 0;
/** the actions that make a sound (SetupSectionEffect's mask) */
const LOUD = new Set([1001, 1002, 1004, 1008, 1012, 1013, 1014, 1015]);
/** eSectionActionType's mood ones, whose picture is the mood's */
const MOODS = [1010, 1011];
/** what 開花宣言 keeps from starting */
const NOT_IN_GENESIS = new Set([1001, 1002, 1003, 1004, 1005, 1008, 1009]);

interface Shown { cutin: Cutin; kids: UiNode[] | null; at: UiNode | null; on: boolean }

export class SectionEffects {
  private readonly shown = new Map<number, Shown>();
  private live: Live | null = null;
  private mood = 0;

  constructor(private readonly screen: Screen, private readonly onSound: (cue: string) => void) {}

  async load(set: StageSet): Promise<void> {
    const actions = new Set([SPECIAL, ...set.sections.flatMap((s) => s.effects.map((e) => e.a))]);
    const script = this.screen.script("QuestLiveSectionEffect");
    await Promise.all([...actions].map(async (a) => {
      if (a !== SPECIAL && (a < 1001 || a > 1015)) return; // changing modes and comparing LOVE have none
      const cutin = await Cutin.load(a === SPECIAL ? "section_effect_fever" : `section_effect_${a}`);
      const { nodes, json } = cutin.screen;
      this.shown.set(a, { cutin, kids: json.time!.kids?.map((i) => nodes[i]) ?? null, at: ON[a] ? script.to(ON[a]) : null, on: false });
    }));
  }

  bind(live: Live): void {
    this.live = live;
    for (const s of this.shown.values()) s.on = false;
    this.mood = moodType(live.mood);
    live.on.sectionEffect.subscribe(({ action, look }) => this.start(action, look));
    live.on.sectionEffectEnd.subscribe((a) => this.stop(a));
    live.on.sectionChange.subscribe((i) => (i === live.fever ? this.start(SPECIAL, 0) : this.stop(SPECIAL)));
    live.on.genesis.subscribe((on) => {
      if (live.section !== live.fever) return;
      if (on) this.stop(1001);
      else this.start(1001, 0);
    });
  }

  private start(action: number, look: number): void {
    const s = this.shown.get(action);
    if (!s || GROUPS.find((g) => g.includes(action))?.some((a) => this.shown.get(a)?.on)) return;
    if (this.live!.genesis.active && NOT_IN_GENESIS.has(action)) return;
    s.on = true;
    this.play(s, MOODS.includes(action) ? this.mood - 1 : look);
    if (LOUD.has(action)) this.onSound(`se_quest_section_${action}`);
  }
  /** PlayEffect: one of its pictures, all of that one's particles, or its timeline */
  private play(s: Shown, look: number): void {
    s.cutin.play();
    if (!s.kids || look >= s.kids.length) return;
    s.kids.forEach((k, i) => (k.active = i === look));
    s.cutin.fire(s.kids[look]);
  }
  private stop(action: number): void {
    const s = this.shown.get(action);
    if (s) s.on = false;
  }

  /** `height`: the canvas's. The ones on the stage are the live camera's to draw, and flat at z = 0, where it sees this much */
  update(dt: number, width: number, height: number): void {
    const { live } = this;
    if (!live) return;
    const mood = moodType(live.mood);
    if (mood !== this.mood) {
      this.mood = mood;
      for (const a of MOODS) if (this.shown.get(a)?.on) this.play(this.shown.get(a)!, mood - 1);
    }
    const sees = this.sees(width / height);
    for (const [a, s] of this.shown) {
      if (!s.on) continue;
      const { unit } = this.screen;
      const { at } = s;
      const w: World = { p: [0, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1], m: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
      if (at) {
        const [px, py] = at.pivot;
        const [x, y] = [(0.5 - px) * at.width, (0.5 - py) * at.height];
        const { m } = at;
        w.p = [(m[0] * x + m[2] * y + m[4]) * unit, (m[1] * x + m[3] * y + m[5]) * unit, 0];
        w.s = [unit, unit, unit];
        w.m = w.m.map((v) => v * unit);
        s.cutin.screen.unit = unit;
      } else {
        s.cutin.screen.unit = sees / height;
        if (a === SPECIAL) {
          // FeverSectionEffect's constructor: from the 10.8 x 19.2 it's made for to all the camera sees
          const [sx, sy] = [(sees * width) / height / 10.8, sees / 19.2];
          w.s = [sx, sy, 0];
          w.m = [sx, 0, 0, 0, sy, 0, 0, 0, 0];
        }
      }
      s.cutin.update(dt, w);
    }
  }
  private sees(aspect: number): number {
    return 2 * -cameraZ(aspect) * Math.tan((18 * Math.PI) / 180);
  }

  /** What there is to draw: on the gauges, behind the dancers, and in front of them. */
  roots(where: "gauges" | "behind" | "front"): { node: UiNode; m: Mat }[] {
    const out: { node: UiNode; m: Mat }[] = [];
    for (const [a, s] of this.shown) {
      const here = s.at ? "gauges" : a === 1012 || a === 1013 ? "front" : "behind"; // (those two sort on the layer over the stage's)
      if (s.on && here === where) out.push({ node: s.cutin.root, m: [1, 0, 0, 1, 0, 0] });
    }
    return out;
  }
  dispose(): void {
    for (const s of this.shown.values()) s.cutin.dispose();
  }
}

/** GameDefine.eMoodType of a mood: 1 happy, 2 neutral, 3 mellow */
const moodType = (mood: number): number => (mood > 0 ? 1 : mood < 0 ? 3 : 2);
