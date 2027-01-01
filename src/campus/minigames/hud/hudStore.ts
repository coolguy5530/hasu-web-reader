/**
 * What every minigame's HUD shows (a port of the Unity walk's MinigameHud.cs, its state; MinigameHud.tsx draws it): the
 * game sets it each frame through the Unity class's own calls (score, counter, clock, hint, judge, shout, callout, tip,
 * showResult), and a change, not a frame, is what the page redraws for. Nothing of the page in it (hud.test.mjs).
 *
 * The words follow the Unity walk's minigames' text guide (docs/data-not-from-the-dump.md, "The minigames' words"): a
 * key cap then a verb of 1-3 words, the game's judgements in caps, one-time tips at the moment they're wanted.
 */

/** How long a judgement and a callout stay (s), and a tip. */
export const FLASH_TIME = 1.6, TIP_TIME = 4.5;
const TIP_KEY = "campus.tip.";

/** A prompt's part: a key cap (pulsing: a key to tap fast), words, or a wider gap between two prompts on one line. */
export type Part = { key: string; pulse?: boolean } | { words: string } | { gap: true };
export const key = (k: string, pulse = false): Part => ({ key: k, pulse });
export const words = (w: string): Part => ({ words: w });
export const GAP: Part = { gap: true };

/** A row of the result: the game's judgement word (hantei: perfect, good, miss) or a label of ours, and its value. */
export type Row = { hantei: string; value: string } | { label: string; value: string };

export interface HudState {
  /** The score in the game's digits with the combo beside it (from 2), or a label and a value in words (TIME 1:03.2). */
  score: { value: number; combo: number } | { label: string; text: string };
  /** The line under the score ("CUP 2 / 6"). */
  counter: string | null;
  /** The pill top right: a time with the clock's icon, or words without; null hides it. */
  clock: { text: string; icon: boolean } | null;
  /** The prompt at the foot, key caps first as written. */
  hint: Part[] | null;
  /** The judgement in the middle: the game's word (its hantei sprite) or ours in its style (an outline), its points and
   * cause; `at` (s, the store's clock) when it came, so a new one pops even with the same words. */
  flash: { word: string; hantei: string | null; outline: string | null; points: number; cause: string | null; at: number; n: number } | null;
  /** A callout in the game's speech bubble (BITE!) until its time. */
  callout: { word: string; until: number } | null;
  /** A one-time tip until its time. */
  tip: { text: string; until: number } | null;
  /** The result card (play's parts hidden): the rank (null: none), the score's label and value, a note under it (the best,
   * NEW RECORD!!, TIME UP) in its colour, and its rows. */
  result: { grade: string | null; label: string; score: string; note: string; noteColour: string; rows: Row[] } | null;
}

/** Where tips seen are remembered (localStorage; a test's own). */
export type TipStore = Pick<Storage, "getItem" | "setItem">;

/** A number as the game writes it: 1,240. */
export const number = (n: number) => Math.round(n).toLocaleString("en-US");

/** A time as m:ss.s, its tenths counted first, cut not rounded (so 59.97 s is 0:59.9, never 0:60.0). */
export function stopwatch(seconds: number): string {
  const tenths = Math.floor(Math.max(0, seconds) * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor((tenths % 600) / 10)).padStart(2, "0")}.${tenths % 10}`;
}

/** A time left as m:ss, rounded up (so the last second shows 0:01 till it's gone). */
export function countdown(seconds: number): string {
  const s = Math.ceil(Math.max(0, seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The result screen's colours for its note: the best (lilac) and NEW RECORD!! (pink); TIME UP in the warning orange. */
export const NOTE = { best: "#9b91ae", record: "#ff3a99", warning: "#ff574c" };

export class HudStore {
  private s: HudState = { score: { value: 0, combo: 0 }, counter: null, clock: null, hint: null, flash: null, callout: null, tip: null, result: null };
  private listeners = new Set<() => void>();
  private tipsWaiting: { id: string; text: string }[] = [];
  /** The tips seen, as far as this visit knows. */
  private static tipsSeen = new Set<string>();
  /** The store's clock (s): advanced by tick. */
  private now = 0;
  /** Counts the judgements shown (a new one pops even in the same frame as the last). */
  private flashes = 0;
  private tips: TipStore | null;

  constructor(tips?: TipStore | null) {
    try {
      this.tips = tips === undefined ? (globalThis.localStorage ?? null) : tips;
    } catch {
      this.tips = null; // (blocked storage: tips this visit only)
    }
  }

  // ------------------------------------------------ for React (useSyncExternalStore)
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  get = () => this.s;
  /** The store's clock now (s). */
  get time() {
    return this.now;
  }

  private set(patch: Partial<HudState>) {
    let changed = false;
    for (const k of Object.keys(patch) as (keyof HudState)[]) {
      if (JSON.stringify(this.s[k]) !== JSON.stringify(patch[k])) changed = true;
    }
    if (!changed) return;
    this.s = { ...this.s, ...patch };
    for (const f of this.listeners) f();
  }

  // ------------------------------------------------ the game's calls (MinigameHud's)

  /** The score in the game's digits, and the combo beside it (from 2). */
  score(value: number, combo = 0) {
    this.set({ score: { value, combo } });
  }

  /** The score pill with a label and a value in words (rafting's TIME 1:03.2: the digits have no colon). */
  scoreText(label: string, text: string) {
    this.set({ score: { label, text } });
  }

  /** The line under the score ("CUP 2 / 6"), or none. */
  counter(s: string | null) {
    this.set({ counter: s });
  }

  /** The pill top right: a time with the clock's icon, or words without (icon false), or hidden (null). */
  clock(text: string | null, icon = true) {
    this.set({ clock: text === null ? null : { text, icon } });
  }

  /** The prompt at the foot, key caps first as written; none hides it. */
  hint(...parts: Part[]) {
    this.set({ hint: parts.length ? parts : null });
  }

  /** A judgement in the game's own word (its hantei sprite: perfect, great, good, bad, miss), points and a cause. */
  judge(hantei: string, points: number, cause: string | null = null) {
    this.set({ flash: { word: hantei.toUpperCase(), hantei, outline: null, points, cause, at: this.now, n: ++this.flashes } });
  }

  /** A word of ours in the judgements' place (CAUGHT, SNAPPED), with its outline's colour, points (0 none) and a cause. */
  shout(word: string, outline: string, points = 0, cause: string | null = null) {
    this.set({ flash: { word, hantei: null, outline, points, cause, at: this.now, n: ++this.flashes } });
  }

  /** A callout in the speech bubble (BITE!) for a while. */
  callout(word: string, seconds = FLASH_TIME) {
    this.set({ callout: { word, until: this.now + seconds } });
  }

  hideCallout() {
    this.set({ callout: null });
  }

  /**
   * A tip shown once ever (remembered under its id once it shows), at the moment it's wanted; one that comes while
   * another shows waits for it, and one that comes over the result waits for play.
   */
  tip(id: string, text: string) {
    if (HudStore.tipsSeen.has(id) || this.tipsWaiting.some((t) => t.id === id)) return;
    try {
      if (this.tips?.getItem(TIP_KEY + id) === "1") return;
    } catch {
      // (storage refused: once this visit)
    }
    if ((this.s.tip && this.now < this.s.tip.until) || this.s.result) this.tipsWaiting.push({ id, text });
    else this.showTip({ id, text });
  }

  private showTip(t: { id: string; text: string }) {
    HudStore.tipsSeen.add(t.id);
    try {
      this.tips?.setItem(TIP_KEY + t.id, "1");
    } catch {
      // (storage refused: once this visit)
    }
    this.set({ tip: { text: t.text, until: this.now + TIP_TIME } });
  }

  /** Every tip shown again (a test's). */
  static forgetTips() {
    HudStore.tipsSeen.clear();
  }

  /** The result card: the rank (null: none), the score's label and value, the best (null for none yet) or NEW RECORD!!, its rows. */
  showResult(grade: string | null, label: string, score: string, best: string | null, isNew: boolean, rows: Row[]) {
    this.showResultNote(grade, label, score, isNew ? "NEW RECORD!!" : best !== null ? `BEST  ${best}` : "", isNew ? NOTE.record : NOTE.best, rows);
  }

  /** The result card with a line of its own under the score (TIME UP), in a colour. */
  showResultNote(grade: string | null, label: string, score: string, note: string, noteColour: string, rows: Row[]) {
    this.set({ result: { grade, label, score, note, noteColour, rows } });
  }

  hideResult() {
    this.set({ result: null });
  }

  /** Each frame (dt s): the callout and tip timing out, the next tip waiting. */
  tick(dt: number) {
    this.now += dt;
    const patch: Partial<HudState> = {};
    if (this.s.flash && this.now - this.s.flash.at >= FLASH_TIME) patch.flash = null;
    if (this.s.callout && this.now >= this.s.callout.until) patch.callout = null;
    if (this.s.tip && this.now >= this.s.tip.until) patch.tip = null;
    if (Object.keys(patch).length) this.set(patch);
    // the next tip waiting, once none shows and play does
    if (!this.s.tip && !this.s.result && this.tipsWaiting.length) this.showTip(this.tipsWaiting.shift()!);
  }

  // ------------------------------------------------ as words, for the tests (the Unity HUD's HintText, FlashText, ResultText)

  get hintText(): string | null {
    const h = this.s.hint;
    return h ? h.map((p) => ("key" in p ? `[${p.key}]` : "words" in p ? p.words : "")).join(" ") : null;
  }

  get flashText(): string | null {
    const f = this.s.flash;
    return f ? f.word + (f.points > 0 ? ` +${f.points}` : "") + (f.cause !== null ? ` / ${f.cause}` : "") : null;
  }

  get resultText(): string | null {
    const r = this.s.result;
    if (!r) return null;
    const rows = r.rows.map((x) => `${"label" in x ? x.label : x.hantei.toUpperCase()} ${x.value}`);
    return [r.grade, `${r.label} ${r.score}`, r.note, ...rows].filter((w) => w).join("  ");
  }
}

/** A game's own HUD parts' state (Tea's order and cup): set each frame, React told only of a change. */
export class Watched<T> {
  private v: T;
  private json: string;
  private listeners = new Set<() => void>();

  constructor(v: T) {
    this.v = v;
    this.json = JSON.stringify(v);
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  get = () => this.v;

  set(v: T) {
    const json = JSON.stringify(v);
    if (json === this.json) return;
    [this.v, this.json] = [v, json];
    for (const f of this.listeners) f();
  }
}
