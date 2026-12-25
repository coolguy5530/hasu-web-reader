/** The countdown before a live and the words after it (QuestLiveCountDown 0x432358C.., QuestLiveLiveClear 0x4338C94..). */
import { Clip } from "./clip";
import type { Screen } from "./screen";

export class Overlays {
  private readonly count: Clip;
  private readonly clear: Clip;
  private onZero: () => void = () => {};
  private onEnd: (() => void) | null = null;
  private readonly over;

  constructor(private readonly screen: Screen, sound: (cue: string) => void) {
    const { clips } = screen.json;
    this.over = screen.script("QuestLiveLiveClear");
    this.count = new Clip(screen.script("QuestLiveCountDown").node, clips.Countdown.Countdown, (name) => {
      if (name === "OnCountSE") sound("se_quest_countdown_0001");
      else {
        sound("se_quest_start_0001");
        this.onZero();
      }
    });
    this.clear = new Clip(this.over.to("_liveFinishObj"), clips.LiveClear.LiveClear);
    this.hide();
  }
  private hide(): void {
    this.screen.script("QuestLiveCountDown").node.active = false;
    this.over.to("_liveFinishObj").active = false;
    this.over.to("_liveLoseObj").active = false;
  }
  /** 3, 2, 1, start: `onZero` when the song begins, and the word stays a second longer */
  countdown(onZero: () => void): void {
    this.hide();
    this.screen.script("QuestLiveCountDown").node.active = true;
    this.onZero = onZero;
    this.count.play();
  }
  finish(onEnd: () => void): void {
    this.hide();
    this.over.to("_liveFinishObj").parent!.active = true;
    this.over.to("_liveFinishObj").active = true;
    this.onEnd = onEnd;
    this.clear.play();
  }
  update(dt: number): void {
    const counting = this.count.playing;
    this.count.update(dt);
    if (counting && !this.count.playing) this.screen.script("QuestLiveCountDown").node.active = false;
    const clearing = this.clear.playing;
    this.clear.update(dt);
    if (clearing && !this.clear.playing) {
      const end = this.onEnd;
      this.onEnd = null;
      end?.();
    }
  }
}
