/**
 * The result after a live (QuestLiveResult.unity, LiveResultView.Initialize): the title, the stars reached, the LOVE and the best so far.
 * What the game also lists there (points, items, card levels) isn't part of this one, so those parts stay off.
 */
import { outQuad } from "../tween";
import { Clip, type ClipDef } from "./clip";
import type { Screen, UiNode } from "./screen";

export interface Outcome { stage: string; love: bigint; best: bigint; isBest: boolean; scores: number[]; cleared: boolean }

export class ResultScreen {
  readonly root: UiNode;
  readonly ok: UiNode;
  private readonly clips: { clip: Clip; at: number; started: boolean }[] = [];
  private t = 0;
  private outcome: Outcome | null = null;
  private stars: { node: UiNode; at: number }[] = [];

  constructor(readonly screen: Screen) {
    const v = screen.script("LiveResultView");
    this.root = screen.nodes.find((n) => n.name === "QuestLiveResultCanvas")!;
    this.ok = v.to("actionOkBtnObj");
    // everything the script knows how to show is off until it's asked for
    for (const f of ["challengeModeObj", "playReportButtonObj", "loveBonusObj", "grandPrixScoreObj", "grandPrixRehearsalScoreObj", "raidEventScoreObj",
      "gradeScoreObj", "gradeGageObj", "gradePointObj", "gradeBonusObj", "gradeChallengeScoreObj", "gradeChallengeTotalBestLoveObject", "gradeChallengeGradePoint",
      "actionNextBtnObj", "actionBackBtnObj"]) v.to(f).active = false;
    for (const n of v.list("pageObj")) n.active = false;
    v.list("pageObj")[0].active = true;
    v.to("bestScoreObj").active = true;
    v.to("ScoreGageObj").active = true;
    screen.script("QuestLiveResultSceneView").to("_ClearBGObj").active = false;
    // resultBG has no picture of its own in the scene; the stage behind it, darkened by its filter, stands there
    screen.script("QuestLiveResultSceneView").to("_FailedBGObj").active = false;
  }

  show(o: Outcome): void {
    const { screen } = this;
    const v = screen.script("LiveResultView");
    this.outcome = o;
    this.t = 0;
    this.clips.length = 0;
    const [clear, failed, plain] = v.list("resultObj");
    clear.active = o.cleared;
    failed.active = !o.cleared;
    plain.active = false;
    if (o.cleared) this.play(clear, "Fx_ResultTitleClear", 0);
    // the animator is on Fx_ResultTitleFailed, its tracks name FailedText under it
    else this.play(failed, "Failed", 0);
    const stars = v.list("rankStarObj");
    // the three-star row and its lit stars, or the one-star row and its own for a stage with one target (InitializeDream 0x42CB514)
    stars.forEach((n) => (n.active = false));
    const one = o.scores.length === 1;
    const top = o.scores[o.scores.length - 1];
    stars[one ? 1 : 0].active = true;
    this.stars = o.scores.map((score, i) => ({ node: stars[one ? 5 : 2 + i], at: Math.min(1, score / top) }));
    v.to("stageNameLabel").txt!.text = o.stage;
    v.to("newRecordObj").active = o.isBest;
    v.to("bestScoreLabel").txt!.text = o.best.toLocaleString("en-US");
    const g = screen.script("ScoreGauge");
    // ScoreRankSetting: each mark's strip is scaled to its place, and the mark itself back
    (["B", "A", "S"] as const).forEach((k, i) => {
      g.to(`gauge${k}obj`).active = i < o.scores.length;
      if (i >= o.scores.length) return;
      const rate = Math.max(0.001, o.scores[i] / top);
      g.to(`gauge${k}`).scale[0] = rate;
      g.to(`gauge${k}Point`).scale[0] = 1 / rate;
    });
    v.to("scoreLabel").txt!.text = o.love.toLocaleString("en-US");
    this.update(0);
  }
  private play(node: UiNode, controller: string, at: number): void {
    const c = { clip: new Clip(node, Object.values(this.screen.json.clips[controller])[0]), at: this.t + at, started: false };
    this.clips.push(c);
  }
  update(dt: number): void {
    const o = this.outcome;
    if (!o) return;
    this.t += dt;
    for (const c of this.clips) {
      if (!c.started && this.t >= c.at) {
        c.started = true;
        c.clip.play();
      }
      c.clip.update(dt);
    }
    // ScoreGauge.Initialize (0x42DFEF4): five seconds to its length, and a star lights as it's passed
    const amount = Math.min(1, Number(o.love) / o.scores[o.scores.length - 1]) * outQuad(this.t / 5);
    this.screen.script("ScoreGauge").to("gauge").scale[0] = amount;
    for (const s of this.stars) {
      if (s.node.active || amount < s.at - 1e-6) continue;
      s.node.active = true;
      this.play(s.node, "Fx_ResultStar", 0);
    }
  }
}
