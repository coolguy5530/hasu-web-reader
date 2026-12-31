/**
 * Rafting across 蓮ノ湖 (hasu-campus M10d, #40), a port of the Unity walk's RaftRules.cs: the rules, with nothing of the
 * page in them (rules.test.mjs checks the numbers). Borrowed (docs/data-not-from-the-dump.md, the user's OK 2026-12-25)
 * from suhasaraos/local-ai-agent-team-game (MIT: game/src/kayak/physics.js): a stroke on one side pushes the boat on and
 * turns it away from that side, its thrust a half sine over half the stroke's cycle, 3.4 m/s² and 0.55 rad/s² at its
 * height; stamina drained by strokes and regained in rest, the thrust weaker when it's low; water drag much stronger
 * sideways than forwards. Written from those rules, not ported code. The Unity walk's: the course (from the pier straight
 * across to the far shore, as the story's crossing is, 104-ep1-part8), the balance (strokes on the same side, and forcing
 * it when spent, tip the raft; it capsizes at full and she climbs back on with Space), the branch she paddles with
 * (forced strokes wear it, and at none left it snaps: the stick that's left pushes less), the time limit and the ranks.
 */

/** A stroke's cycle (cycles a second) and the share of it that pushes. */
export const STROKE_RATE = 1.15, PUSH_SHARE = 0.5;
/** A stroke's thrust and turn at their height (m/s², rad/s²). */
export const THRUST = 3.4, YAW = 0.55;
/** The thrust a stroke gives `phase` (0-1) through its cycle: a half sine while it pushes, then none. */
export const push = (phase: number) => (phase < PUSH_SHARE ? Math.sin((Math.PI * phase) / PUSH_SHARE) : 0);
export const STROKE_TIME = 1 / STROKE_RATE;

/** Stamina (0-1): a stroke's cost, regained a second at rest, and below TIRED the thrust is 55%. */
export const STROKE_COST = 0.06, REST = 0.11, TIRED = 0.2, TIRED_THRUST = 0.55;

/** The water's drag on the raft's speed forwards and sideways (m/s², by its speed v). */
export const dragForward = (v: number) => -(0.3 * v + 0.1 * v * Math.abs(v));
export const dragSideways = (v: number) => -(1.5 * v + 0.9 * v * Math.abs(v));
/** How the raft's turning slows: by this share a second (exp(-1.7 t)). */
export const TURN_DAMPING = 1.7;

/** The Unity walk's: the balance (0-1) a stroke on the same side as the last two costs, a forced one (spent), and its steadying a second. */
export const SAME_SIDE = 0.35, FORCED = 0.25, STEADY = 0.3;
/** The Unity walk's: how long she floats after capsizing (s), less for each press of Space as she climbs back. */
export const FLOAT = 2.5, CLIMB = 0.4;
/** The Unity walk's: the branch's wear for a forced stroke (of 100), and what the snapped stick still pushes. */
export const WEAR = 20, SNAPPED = 0.65;
/** The Unity walk's: the time allowed (s). */
export const LIMIT = 180;

/** The ranks by the time taken (the Unity walk's). */
export const rank = (time: number, finished: boolean) =>
  !finished ? "—" : time <= 60 ? "S" : time <= 80 ? "A" : time <= 110 ? "B" : "C";

export type RaftPhase = "Paddling" | "Capsized" | "Floating" | "Finished" | "Result";

/**
 * A crossing, step by step (the place plays it with the story's motions; tests play it directly). The raft's state is in
 * the lake's plane: its distance across (forward from the start), how far off the line (right +), its heading (radians
 * off straight across, right +), and its speeds. A/D strokes on the left or right side; Space climbs back on.
 */
export class RaftRound {
  phase: RaftPhase = "Paddling";
  phaseTime = 0;
  time = 0;
  /** Across (m from the start) and off the line (m, right +), heading (rad, right +), speeds forward and sideways (m/s), turning (rad/s). */
  across = 0;
  off = 0;
  heading = 0;
  speed = 0;
  sideways = 0;
  turning = 0;
  stamina = 1;
  balance = 0;
  branch = 100;
  capsizes = 0;
  strokes = 0;
  /** The stroke under way: its side (-1 left, +1 right, 0 none) and how far through its cycle (0-1). */
  strokeSide = 0;
  strokePhase = 0;
  finished = false;

  private course: number;
  private halfWidth: number;
  private capsizeTime: number;
  private lungeTime: number;
  private lastSide = 0;
  private sameRun = 0;
  private pending = 0;
  private floatLeft = 0;

  /** A crossing `course` m long in a lane `halfWidth` m either side; capsizing and the finish take as long as their motions. */
  constructor(course: number, halfWidth: number, capsizeTime: number, lungeTime: number) {
    this.course = course;
    this.halfWidth = halfWidth;
    this.capsizeTime = capsizeTime;
    this.lungeTime = lungeTime;
  }

  get snapped() {
    return this.branch <= 0;
  }

  get left() {
    return this.course - this.across;
  }

  private to(p: RaftPhase) {
    this.phase = p;
    this.phaseTime = 0;
  }

  /** One step: dt (s), a stroke asked for (-1 A, +1 D, 0 none), whether Space was just pressed. */
  update(dt: number, stroke: number, space: boolean) {
    this.phaseTime += dt;
    if (this.phase === "Result") return;
    if (this.phase !== "Finished") this.time += dt;
    switch (this.phase) {
      case "Paddling":
        // (a stroke asked for while one is under way comes next, so quick A/D in turn isn't lost)
        if (stroke !== 0) this.pending = stroke;
        if (this.pending !== 0 && this.strokeSide === 0) {
          this.stroke(this.pending);
          this.pending = 0;
        }
        this.move(dt);
        if (this.balance >= 1) {
          this.capsize();
          break;
        }
        if (this.across >= this.course) {
          this.finished = true;
          this.to("Finished");
        }
        break;
      case "Capsized":
        this.drift(dt);
        if (this.phaseTime >= this.capsizeTime) {
          this.floatLeft = FLOAT;
          this.to("Floating");
        }
        break;
      case "Floating":
        if (space) this.floatLeft -= CLIMB;
        this.floatLeft -= dt;
        if (this.floatLeft <= 0) {
          this.balance = 0;
          this.to("Paddling");
        }
        break;
      case "Finished":
        this.drift(dt);
        if (this.phaseTime >= this.lungeTime) this.to("Result");
        break;
    }
    // (the step may have changed the phase: TypeScript narrows it past the return above)
    const now = this.phase as RaftPhase;
    if (now !== "Result" && now !== "Finished" && this.time >= LIMIT) this.to("Result");
  }

  private stroke(side: number) {
    const forced = this.stamina < TIRED;
    this.sameRun = side === this.lastSide ? this.sameRun + 1 : 1;
    this.lastSide = side;
    if (this.sameRun >= 3) this.balance += SAME_SIDE;
    if (forced) {
      this.balance += FORCED;
      if (!this.snapped) this.branch = Math.max(0, this.branch - WEAR);
    }
    this.stamina = Math.max(0, this.stamina - STROKE_COST);
    this.strokeSide = side;
    this.strokePhase = 0;
    this.strokes++;
  }

  private move(dt: number) {
    let p = 0;
    if (this.strokeSide !== 0) {
      p = push(this.strokePhase) * (this.stamina < TIRED ? TIRED_THRUST : 1) * (this.snapped ? SNAPPED : 1);
      // (a stroke on the right turns her left, and on the left right)
      this.turning += -this.strokeSide * YAW * p * dt;
      this.strokePhase += STROKE_RATE * dt;
      if (this.strokePhase >= 1) {
        this.strokeSide = 0;
        this.strokePhase = 0;
      }
    } else this.stamina = Math.min(1, this.stamina + REST * dt);
    this.speed += (THRUST * p + dragForward(this.speed)) * dt;
    this.balance = Math.max(0, this.balance - STEADY * dt);
    this.glide(dt);
  }

  /** The raft on through the water by its speeds, the drag slowing it, kept in its lane. */
  private glide(dt: number) {
    this.sideways += dragSideways(this.sideways) * dt;
    this.turning *= Math.exp(-TURN_DAMPING * dt);
    this.heading += this.turning * dt;
    const c = Math.cos(this.heading), s = Math.sin(this.heading);
    this.across += (this.speed * c - this.sideways * s) * dt;
    this.off += (this.speed * s + this.sideways * c) * dt;
    if (Math.abs(this.off) > this.halfWidth) {
      // (against the bank: stopped across it, turned back towards the lane, and rocked while it's there)
      this.off = Math.sign(this.off) * this.halfWidth;
      this.sideways = 0;
      this.speed *= 1 - Math.min(1, 2 * dt);
      this.heading *= 1 - Math.min(1, 3 * dt);
      this.balance += 0.6 * dt;
    }
  }

  private drift(dt: number) {
    this.speed += dragForward(this.speed) * dt;
    this.glide(dt);
  }

  private capsize() {
    this.capsizes++;
    this.speed = this.sideways = this.turning = 0;
    this.strokeSide = 0;
    this.sameRun = 0;
    this.pending = 0;
    this.to("Capsized");
  }
}
