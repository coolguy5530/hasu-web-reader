/**
 * ウェイトモード (client 5.1.0, QuestLiveController.WaitLive 0x433FB64, OnChangeWaitMode 0x4341550, ReleaseWait 0x43419FC): the song holds
 * whenever the cards of the hand that can be played change, until one is played or it's told to go on.
 */
import type { Live } from "./engine/live";

/** _remainingWaitModeCoolTime after a card: seconds before it can hold again */
const AFTER_USE = 0.35;
/** _waitModeState */
const Off = 0;
const On = 1;
const NotYet = 2;
const Look = 3;
const Holding = 4;

export class Wait {
  private state = Off;
  private left = 0;
  private hand = 0;
  private ap = -1;

  constructor(private readonly live: Live, private enabled: boolean, private readonly hold: (on: boolean) => void) {
    this.state = enabled ? On : Off;
    const look = () => {
      if (this.state !== Off && this.state !== Holding) this.state = Look;
    };
    live.on.handChange.subscribe(look);
    live.on.sectionChange.subscribe(look);
    const used = () => {
      this.release();
      if (this.state === On) this.state = Look;
      this.left = AFTER_USE;
    };
    live.on.cardUsed.subscribe(used);
    live.on.appealUsed.subscribe(used);
  }
  get holding(): boolean {
    return this.state === Holding;
  }
  set(on: boolean): void {
    this.enabled = on;
    if (!on) this.release();
    if (this.state !== Holding) this.state = on ? Look : Off;
  }
  release(): void {
    if (this.state !== Holding) return;
    this.state = this.enabled ? On : Off;
    this.left = AFTER_USE;
    this.hold(false);
  }
  /** at the end of each of the live's frames */
  update(dt: number): void {
    const { live } = this;
    if (this.left > 0) this.left -= dt;
    const changed = live.ap.point !== this.ap;
    this.ap = live.ap.point;
    if (this.state === Off || (this.state !== NotYet && this.state !== Look && !changed)) return;
    if (!this.enabled) {
      this.state = Off;
      return;
    }
    if (this.left > 0 || !live.hand.ready || live.mental.isDown) {
      if (this.state !== Look) this.state = NotYet;
      return;
    }
    let can = 0;
    live.hand.cards.forEach((_, i) => {
      if (live.canUse(i)) can |= 1 << i;
    });
    if (this.state !== Look && can === this.hand) {
      this.state = On;
      return;
    }
    this.hand = can;
    if (can) {
      this.state = Holding;
      this.hold(true);
    } else this.state = On;
  }
}
