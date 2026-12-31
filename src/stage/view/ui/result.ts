/**
 * The result after a live (QuestLiveResult.unity, LiveResultView.Initialize): the title, the stars reached, the LOVE and the best so far,
 * and the play report's button. What the game also lists there (points, items, card levels) isn't part of this one, so those parts stay off.
 */
import { BonusType, type PointBonus, rowCount } from "../../gp/points";
import { outQuad } from "../tween";
import { Clip, type ClipDef } from "./clip";
import type { Picture } from "./pictures";
import type { Screen, UiNode } from "./screen";

/** which of LiveResultView's own setups the result follows: Initialize (standard and daily), InitializeDream, InitializeLearning,
 *  InitializeGrade, InitializeGradeChallenge, InitializeGrandPrix */
export type ResultKind = "standard" | "dream" | "learning" | "grade" | "challenge" | "grandprix";
export interface Outcome {
  stage: string; kind: ResultKind; love: bigint; best: bigint; isBest: boolean; scores: number[]; cleared: boolean;
  /** a Grade Challenge season's total best LOVE (this browser's bests of its stages) and what this play added to it */
  season?: { total: bigint; add: bigint };
  /** a Live Grand Prix run (src/stage/gp/points.ts): its bonus rows, its Pt., and for a counted run the best Pt. before it */
  grandPrix?: { rows: PointBonus[]; pt: bigint; rehearsal: boolean; best: bigint };
}

/**
 * A bonus kind's factor as GrandPrixPointLoveBonus.Initialize (0x42C4834) adds it up, in floats: the first row's value / 10000, then
 * each other's less 1 (none is 1); and as Single.ToString writes it (seven significant digits, trailing zeros dropped).
 */
function factorText(rows: PointBonus[], type: number): string {
  const f = Math.fround;
  let sum = 0;
  for (const r of rows) {
    if (r.type !== type) continue;
    const x = f(f(r.value) / f(10000));
    sum = sum > 0 ? f(sum + f(x - 1)) : x;
  }
  return String(Number((sum === 0 ? 1 : sum).toPrecision(7)));
}

export class ResultScreen {
  readonly root: UiNode;
  readonly ok: UiNode;
  /** the play report's button, which the scene has on in every mode */
  readonly report: UiNode;
  private readonly clips: { clip: Clip; at: number; started: boolean }[] = [];
  private t = 0;
  private outcome: Outcome | null = null;
  private stars: { node: UiNode; at: number }[] = [];
  /** the clear's background: the center's full art and its focus (CardFullFocusView), and the stage's picture for a fail (resultBG) */
  private art: { picture: Picture; focus: [number, number, number] } | null = null;
  private stageBg: Picture | null = null;

  constructor(readonly screen: Screen) {
    const v = screen.script("LiveResultView");
    this.root = screen.nodes.find((n) => n.name === "QuestLiveResultCanvas")!;
    this.ok = v.to("actionOkBtnObj");
    this.report = v.to("playReportButtonObj");
    // everything the script knows how to show is off until it's asked for
    for (const f of ["challengeModeObj", "loveBonusObj", "grandPrixScoreObj", "grandPrixRehearsalScoreObj", "raidEventScoreObj",
      "gradeScoreObj", "gradeGageObj", "gradePointObj", "gradeBonusObj", "gradeChallengeScoreObj", "gradeChallengeTotalBestLoveObject", "gradeChallengeGradePoint",
      "actionNextBtnObj", "actionBackBtnObj"]) v.to(f).active = false;
    for (const n of v.list("pageObj")) n.active = false;
    v.list("pageObj")[0].active = true;
    v.to("bestScoreObj").active = true;
    v.to("ScoreGageObj").active = true;
    screen.script("QuestLiveResultSceneView").to("_ClearBGObj").active = false;
    screen.script("QuestLiveResultSceneView").to("_FailedBGObj").active = false;
  }

  /**
   * The result's background (QuestLiveResultSceneController.InitializeSceneAsync 0x42C6FA0): the center's full art in
   * CardFullFocusView, framed by its focus, and the stage's picture in resultBG; SetBG (0x42C91A0) then shows the one for a clear or a
   * fail, under the scene's black filter. One whose picture didn't come stays off, and the live shows through the filter there.
   */
  backdrop(art: Picture | null, focus: [number, number, number] | undefined, stage: Picture | null): void {
    const v = this.screen.script("QuestLiveResultSceneView");
    this.art = art && { picture: art, focus: focus ?? [0, 0, 0] };
    this.stageBg = stage;
    const target = this.screen.script("CardFullFocusView").to("_targetImage");
    target.img!.sprite = art;
    target.img!.on = !!art;
    v.to("_resultBG").img!.sprite = stage;
    v.to("_resultBG").img!.on = !!stage;
  }

  /**
   * CardFullFocusView.Resize (0x4B14868): the art as big as covers the window (its width, if it's narrower than the window, else
   * its height), then SetFocus (0x4B149D8): moved by x and y millionths of that size and scaled by (scale / 10000 + 100) / 100.
   * The window is the whole screen, `w` × `h` (the view stretches over the overlay).
   */
  frame(w: number, h: number): void {
    if (!this.art) return;
    const { picture, focus: [x, y, scale] } = this.art;
    const aspect = picture.full[0] / picture.full[1];
    const [tw, th] = aspect < w / h ? [w, w / aspect] : [h * aspect, h];
    const target = this.screen.script("CardFullFocusView").to("_targetTransform");
    [target.w, target.h] = [tw, th];
    [target.x, target.y] = [(x / 1_000_000) * tw, (y / 1_000_000) * th];
    const k = (scale / 10_000 + 100) / 100;
    [target.scale[0], target.scale[1]] = [k, k];
  }

  show(o: Outcome): void {
    const { screen } = this;
    const v = screen.script("LiveResultView");
    this.outcome = o;
    this.t = 0;
    this.clips.length = 0;
    // SetBG: the clear's or the fail's background, each only where its picture came. A Live Grand Prix rehearsal (or a skipped run)
    // has the fail's, cleared or not (InitializeSceneAsync 0x42C75B4: SetBG(false) when isSkip or isRehearsal)
    const scene = screen.script("QuestLiveResultSceneView");
    const clearBg = o.cleared && !o.grandPrix?.rehearsal;
    scene.to("_ClearBGObj").active = clearBg && !!this.art;
    scene.to("_FailedBGObj").active = !clearBg && !!this.stageBg;
    const [clear, failed, plain] = v.list("resultObj");
    clear.active = o.cleared;
    failed.active = !o.cleared;
    plain.active = false;
    if (o.cleared) this.play(clear, "Fx_ResultTitleClear", 0);
    // the animator is on Fx_ResultTitleFailed, its tracks name FailedText under it
    else this.play(failed, "Failed", 0);
    const stars = v.list("rankStarObj");
    // what each mode's own setup shows; what comes from a player's progress (points, mastery, items, Grade Pt.) stays off.
    // The three-star row and its lit stars, or the one-star row and its own for a stage with one target (InitializeDream
    // 0x42CB514); Learning (0x42CA738) and Grade (0x42CC5F8) show no stars
    stars.forEach((n) => (n.active = false));
    const one = o.scores.length === 1;
    const top = o.scores[o.scores.length - 1];
    const row = o.kind === "learning" || o.kind === "grade" ? -1 : o.kind === "dream" || one ? 1 : 0;
    if (row >= 0) stars[row].active = true;
    this.stars = row < 0 ? [] : o.scores.map((score, i) => ({ node: stars[row === 1 ? 5 : 2 + i], at: Math.min(1, score / top) }));
    v.to("stageNameLabel").txt!.text = o.stage;
    v.to("ScoreGageObj").active = o.kind !== "grade";
    v.to("bestScoreObj").active = o.kind === "standard" || o.kind === "learning" || o.kind === "grandprix";
    v.to("newRecordObj").active = o.isBest && o.kind !== "dream" && o.kind !== "grade";
    // InitializeGradeChallenge (0x42CD424): the gauge's own label and the season's total best LOVE; its Grade Pt. is the server's
    v.to("gradeChallengeScoreObj").active = o.kind === "challenge";
    v.to("gradeChallengeTotalBestLoveObject").active = !!o.season;
    if (o.season) {
      // grade_challenge_result_total_love, grade_challenge_result_total_add_love (the size tags read as plain text here)
      v.to("gradeChallengeTotalBestLoveText").txt!.text = `${o.season.total.toLocaleString("en-US")} <size=48>LOVE</size>`;
      v.to("gradeChallengeTotalBestLoveAddText").txt!.text = `（+${o.season.add.toLocaleString("en-US")} <size=24>LOVE</size>）`;
    }
    this.grandPrix(o);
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
  /**
   * InitializeGrandPrix (0x42C91F8), a run that wasn't skipped: the LOVE bonus panel with its five rows, and the Pt.: a rehearsal's
   * (live_result_grand_prix_rehearsal_point), or a counted run's with what it is over or under the best before it (total_point, add_point
   * or minus_point). The size tags read as plain text here.
   */
  private grandPrix(o: Outcome): void {
    const { screen } = this;
    const v = screen.script("LiveResultView");
    const gp = o.grandPrix;
    v.to("loveBonusObj").active = !!gp;
    v.to("grandPrixScoreObj").active = !!gp && !gp.rehearsal;
    v.to("grandPrixRehearsalScoreObj").active = !!gp?.rehearsal;
    if (!gp) return;
    const n = (x: bigint) => x.toLocaleString("en-US");
    if (gp.rehearsal) v.to("grandPrixRehearsalScoreLabel").txt!.text = `${n(gp.pt)}<size=55>pt</size>`;
    else {
      v.to("grandPrixScoreLabel").txt!.text = `${n(gp.pt)}<size=55>pt</size>`;
      const d = gp.pt - gp.best;
      v.to("grandPrixAddScoreLabel").txt!.text = d > 0n ? `(+${n(d)}<size=30>pt</size>)` : `(${n(d)}<size=30>pt</size>)`;
    }
    const at = (field: string, cls: string) => screen.scripts(cls).find((s) => s.node === v.to(field))!;
    // the label: the kind's TargetNums added (shown for all but the stage rank, whose stars show instead); live_result_magnification_label
    for (const [field, type] of [["bonusStyleRelease", BonusType.LimitBreak], ["bonusFunLevel", BonusType.SeasonFanLevel],
      ["bonusSingerNum", BonusType.SingerCount], ["bonusTryCount", BonusType.PlayCount]] as const) {
      const b = at(field, "GrandPrixPointLoveBonus");
      b.to("_Bonuslabel").txt!.text = String(rowCount(gp.rows, type));
      b.to("_Magnificationlabel").txt!.text = `x${factorText(gp.rows, type)}`;
    }
    const rank = at("bonusStageRank", "GrandPrixPointStageRankBonus");
    const stars = rowCount(gp.rows, BonusType.ClearStatus);
    rank.to("_StageRankLabel").txt!.text = String(stars);
    rank.list("_ClearRankObjs").forEach((n, i) => (n.active = i < stars));
    rank.to("_MagnificationLabel").txt!.text = `x${factorText(gp.rows, BonusType.ClearStatus)}`;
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
