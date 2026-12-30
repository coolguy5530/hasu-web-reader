import { SeededRandom, roundHalfEven } from "./numbers.ts";

/**
 * Tea in the club room (hasu-campus M10a, #37), a port of the Unity walk's TeaRules.cs: the rules, with nothing of the
 * page in them (rules.test.mjs checks the numbers). The game has no minigames, so these are borrowed
 * (docs/data-not-from-the-dump.md, the user's OK 2026-12-24): hold to pour into a 250 ml cup, overflow spills it, and the
 * cup is scored by how near it is to the order, from JustKesha/coffee-shop-game (MIT: cup.gd, ingredient_pourable.gd,
 * customer.gd); a patience clock that shrinks the tip, from LiteFeather1/pumpkin-cafe (MIT: Client.cs). Written from
 * those rules, not ported code. The Unity walk's changes: one liquid poured to a target instead of the ingredients'
 * ratios, the pour twice as fast (50 ml/s), the gauge telling less as the round goes on, and the round itself (six
 * orders or two minutes).
 */

/** The cup (ml), and the tilt before the tea comes and how fast it then pours (s, ml/s). */
export const CAP = 250, POUR_DELAY = 0.35, POUR_RATE = 50;
/** A round: this many orders, or this long (s), whichever ends first. */
export const ORDERS = 6, ROUND_TIME = 120;

export type TeaTier = "Half" | "Standard" | "Full";
export const TEA_TIERS: readonly TeaTier[] = ["Half", "Standard", "Full"];
export const target = (t: TeaTier) => (t === "Half" ? 100 : t === "Standard" ? 175 : 225);

export type TeaGrade = "Perfect" | "Good" | "Miss" | "Spilled" | "Late" | "WrongGuest";

/** How near the cup is to the order, 0-100 (cup.gd's similarity, on one liquid). */
export const accuracy = (volume: number, target: number) => Math.max(0, Math.min(100, 100 - (Math.abs(volume - target) * 100) / CAP));

/** A cup's grade by its accuracy: Perfect from 92 (±20 ml), Good from 80 (customer.gd's pass), else a miss. */
export const judge = (accuracy: number): TeaGrade => (accuracy >= 92 ? "Perfect" : accuracy >= 80 ? "Good" : "Miss");
/** Those grades as ml either side of the order (8% and 20% of the cup): the gauge's bands. */
export const PERFECT_WITHIN = 20, GOOD_WITHIN = 50;

/** The points a grade is worth before the tip and the streak. */
export const base = (g: TeaGrade) => (g === "Perfect" ? 100 : g === "Good" ? 70 : 0);

/** How long the guest waits (s): 25 for the first two orders, 20 for the next two, then 16. */
export const patience = (order: number) => (order < 2 ? 25 : order < 4 ? 20 : 16);

/** The tip, by the patience left (Client.cs): all of it for the first 30% of the wait, then down to a third. */
export const tip = (left: number, max: number) => Math.max(0.33, Math.min(1, left / (max * 0.7)));

/** A cup's score: its base by the tip, and 10% more for each cup in the streak before it. */
export const score = (g: TeaGrade, tip: number, streak: number) => roundHalfEven(base(g) * tip * (1 + 0.1 * streak));

/** The streak after a cup: a Perfect adds one, a Good keeps it, anything else ends it. */
export const nextStreak = (g: TeaGrade, streak: number) => (g === "Perfect" ? streak + 1 : g === "Good" ? streak : 0);

export const rank = (score: number) => (score >= 650 ? "S" : score >= 500 ? "A" : score >= 350 ? "B" : "C");

/** What the gauge shows for an order: the millilitres (orders 1-2), and whether the fill fades past half (5-6). */
export const showsNumbers = (order: number) => order < 2;
export const fadesPastHalf = (order: number) => order >= 4;

export type TeaPhase = "Order" | "Pouring" | "Finishing" | "Serving" | "Handing" | "Result";
export interface TeaOrder {
  seat: number;
  tier: TeaTier;
}

/**
 * A round of tea, step by step (the place plays it with the story's motions; tests play it directly): an order comes
 * from a seated guest, she pours (Space held), finishes the pour, picks the guest to serve (A/D) and serves (Space). The
 * finish and the serve take as long as the story's motions for them (mot_00_06191, mot_00_06201), given here.
 */
export class TeaRound {
  phase: TeaPhase = "Order";
  /** How long the round has been in this phase (s). */
  phaseTime = 0;
  order!: TeaOrder;
  /** Which order this is (0-based), the tea in the cup (ml), the guest chosen to serve. */
  orderIndex = 0;
  volume = 0;
  chosen = 0;
  patience = 0;
  patienceMax = 0;
  timeLeft = ROUND_TIME;
  score = 0;
  streak = 0;
  perfects = 0;
  goods = 0;
  /** The last cup's grade and points (null before the first). */
  lastGrade: TeaGrade | null = null;
  lastPoints = 0;
  /** How far the last cup was off its order (ml, + over), for a miss's cause. */
  lastOff = 0;
  /** The guest the last cup went to (whoever drinks it), or -1. */
  servedSeat = -1;
  /** Counts up each time a cup is graded (the view's cue to show it). */
  graded = 0;

  readonly seats: number;
  private finishTime: number;
  private handTime: number;
  private pending: TeaGrade | null = null;
  private random: SeededRandom;

  constructor(seats: number, finishTime: number, handTime: number, seed: number) {
    if (seats < 1) throw new Error("no one to serve");
    this.seats = seats;
    this.finishTime = finishTime;
    this.handTime = handTime;
    this.random = new SeededRandom(seed);
    this.nextOrder(-1);
  }

  get orderTarget() {
    return target(this.order.tier);
  }

  private nextOrder(lastSeat: number) {
    let seat = this.random.next(this.seats);
    if (this.seats > 1 && seat === lastSeat) seat = (seat + 1 + this.random.next(this.seats - 1)) % this.seats;
    this.order = { seat, tier: TEA_TIERS[this.random.next(3)] };
    this.patienceMax = this.patience = patience(this.orderIndex);
    this.volume = 0;
    this.chosen = 0;
    this.pending = null;
    this.to("Order");
  }

  private to(p: TeaPhase) {
    this.phase = p;
    this.phaseTime = 0;
  }

  /** One step: dt (s), whether Space is held and was just pressed, and a turn of the guest picked (-1, 0, +1: A/D). */
  update(dt: number, held: boolean, pressed: boolean, turn: number) {
    if (this.phase === "Result") return;
    this.phaseTime += dt;
    if (this.phase !== "Handing") {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      this.patience = Math.max(0, this.patience - dt);
    }
    switch (this.phase) {
      case "Order":
        if (this.patience <= 0) {
          this.grade("Late", -1);
          break;
        }
        if (pressed) this.to("Pouring");
        break;
      case "Pouring":
        if (this.phaseTime > POUR_DELAY) this.volume += POUR_RATE * Math.min(dt, this.phaseTime - POUR_DELAY);
        if (this.volume > CAP) {
          this.volume = CAP;
          this.pending = "Spilled";
          this.to("Finishing");
        } else if (!held) this.to("Finishing");
        break;
      case "Finishing":
        if (this.phaseTime < this.finishTime) break;
        if (this.pending === "Spilled") this.grade("Spilled", -1);
        else if (this.patience <= 0) this.grade("Late", -1);
        else this.to("Serving");
        break;
      case "Serving":
        if (this.patience <= 0) {
          this.grade("Late", -1);
          break;
        }
        if (turn !== 0) this.chosen = (((this.chosen + turn) % this.seats) + this.seats) % this.seats;
        if (pressed) this.to("Handing");
        break;
      case "Handing": {
        if (this.phaseTime < this.handTime) break;
        const g = this.chosen !== this.order.seat ? "WrongGuest" : judge(accuracy(this.volume, this.orderTarget));
        this.grade(g, this.chosen);
        break;
      }
    }
    // (the step may have changed the phase: TypeScript narrows it past the return above)
    const now = this.phase as TeaPhase;
    if (now !== "Result" && now !== "Handing" && this.timeLeft <= 0) this.to("Result");
  }

  private grade(g: TeaGrade, seat: number) {
    this.lastPoints = score(g, tip(this.patience, this.patienceMax), this.streak);
    this.score += this.lastPoints;
    this.streak = nextStreak(g, this.streak);
    if (g === "Perfect") this.perfects++;
    if (g === "Good") this.goods++;
    this.lastGrade = g;
    this.lastOff = this.volume - this.orderTarget;
    this.servedSeat = seat;
    this.graded++;
    const last = this.order.seat;
    this.orderIndex++;
    if (this.orderIndex >= ORDERS || this.timeLeft <= 0) this.to("Result");
    else this.nextOrder(last);
  }
}
