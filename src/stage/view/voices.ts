/**
 * Who says what during a live (client 5.1.0, QuestLiveVoiceController 0x43593A8..0x4359EA8): a card's own line as it's played or as its
 * special appeal is, then, a second later, a singer's cheer; a singer's word on a section's rule, and when mental runs out. One at a time:
 * a line that comes up while another is on, or is waited for, isn't said.
 */
import type { Live } from "../engine/live";
import { SkillType } from "../engine/cards";
import type { StageSound } from "./sound";

/** seconds between a card's line and the cheer (SetAdditionalVoiceCharaSkillPositive) */
const CHEER_AFTER = 1;
/** effects a cheer doesn't follow by themselves (QuestLiveSkillModel.SkillActivate 0x43620B0) */
const PLAIN = new Set([1, 12, 13]);

export class Voices {
  private live: Live | null = null;
  private next: { cue: string; wait: number } | null = null;
  private wait = 0;

  constructor(private readonly sound: StageSound) {}

  bind(live: Live): void {
    this.live = live;
    this.next = null;
    this.wait = 0;
    live.on.beforeUseSkill.subscribe((s) => {
      const { chara, series } = s.card.def;
      if (s.type !== SkillType.Skill && s.type !== SkillType.SpecialAppeal) return;
      if (chara) this.say(`card/${series}/${s.type === SkillType.Skill ? "skill" : "spappeal"}_0001`);
      if (s.type === SkillType.Skill && s.effects.some((e) => !PLAIN.has(e.action)) && !this.next) this.next = { cue: this.singer("skillpositive"), wait: CHEER_AFTER };
    });
    live.on.sectionStart.subscribe((i) => {
      // SectionActivate (0x435BFEC): by the rule's icon, good or bad
      const kind = Math.floor(live.sectionIcon(i) / 10_000_000);
      if (kind === 1 || kind === 2) this.say(this.singer(kind === 1 ? "sectionpositive" : "sectionnegative"));
    });
    live.on.afterMentalDown.subscribe(() => this.say(this.singer("mentaldown")));
  }
  /** a line to have ready: the cards' in the hand */
  ready(): string[] {
    return this.live!.hand.cards.filter((c) => c.def.chara).map((c) => `card/${c.def.series}/skill_0001`);
  }
  private singer(when: string): string {
    const all = this.live!.set.deck.filter((d) => d.main);
    const who = all[Math.floor(Math.random() * all.length)].chara;
    return `vo_chara_m${String(who).padStart(4, "0")}_${when}_000${1 + Math.floor(Math.random() * 3)}`;
  }
  private say(cue: string): void {
    if (this.next || this.wait > 0 || this.sound.speaking) return;
    this.sound.speak(cue);
  }
  update(dt: number): void {
    if (!this.next || this.sound.speaking) return;
    if (this.wait <= 0 && this.next.wait > 0) {
      this.wait = this.next.wait;
      this.next.wait = 0;
      return;
    }
    this.wait -= dt;
    if (this.wait > 0) return;
    this.sound.speak(this.next.cue);
    this.next = null;
  }
}
