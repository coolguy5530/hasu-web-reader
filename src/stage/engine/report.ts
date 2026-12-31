/**
 * What the result's play report shows, kept as the live goes: PlayReportDataFolder (ToJson 0x433CE50) and what fills it. LOVE and
 * the mood as steps over the song's milliseconds, when the center's special appeal was used, and how often each member's cards were.
 */
import type { CardModel } from "./cards.ts";

/** CharacterInfo: a member of the deck, in its order (QuestLiveSceneModel.GetMasterData), and its cards' uses */
export interface ReportMember {
  chara: number;
  /** 1 the song's center, 2 one of its singers, 3 neither */
  position: 1 | 2 | 3;
  /** its main card and its two side places' cards, null where there's none */
  cards: (CardModel | null)[];
  /** how often each was used from the hand */
  uses: number[];
}

export class PlayReport {
  /** ScoreInfo: [ms, LOVE] */
  readonly score: [number, bigint][] = [];
  /** MoodInfo: [ms, mood] */
  readonly mood: [number, number][] = [];
  readonly members: ReportMember[] = [];
  /** SpecialAppealTime, SpecialAppealValue: when the center's own was used, and the LOVE then; 0 and 0 when it wasn't */
  appeal: [number, bigint] = [0, 0n];
  /** _previousMoodValue: nothing yet, so the first frame's is kept */
  private lastMood = NaN;

  /** QuestLiveScoreGauge.AddPlayReportScore (0x4329348): a step up from the last value, or the last one changed at the same time */
  keepScore(time: number, value: bigint): void {
    const last = this.score[this.score.length - 1];
    if (last && last[0] === time) {
      last[1] = value;
      return;
    }
    if (last) this.score.push([time, last[1]]);
    this.score.push([time, value]);
  }
  /** QuestLiveAnalyzer.AddPlayReportMood (0x43382E0): a step from the last value, even at the same time */
  keepMood(time: number, value: number): void {
    const last = this.mood[this.mood.length - 1];
    if (last) this.mood.push([time, last[1]]);
    this.mood.push([time, value]);
  }
  /** QuestLiveAnalyzer.UpdateMood (0x4337CAC): each frame's mood, kept when it has changed */
  updateMood(time: number, value: number): void {
    if (value === this.lastMood) return;
    this.keepMood(time, value);
    this.lastMood = value;
  }
}
