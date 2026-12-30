import type { CampusSchedule, DaySlot } from "./schedule";

/**
 * The living campus (the Unity walk's CampusLiving, the port's item 6): the members you meet go where the school day
 * sends them (schedule.ts), along the navmesh's paths (paths.ts). A built member walks her path's corners on her own
 * gait (the stage moves her, against the walls); one too far off to be built is moved along hers at the walk's speed, so
 * the minimap and building follow where she is. The one you talk to stops and faces you.
 *
 * No three.js here (`living.test.mjs`); angles are radians (0 faces +z), as the stage's members have them.
 */

export interface Point {
  x: number;
  y: number;
  z: number;
}

/** A built member as the living campus steers her (CampusMember). */
export interface Walker {
  readonly position: Point;
  wantYaw: number;
  wantSpeed: number;
  readonly walkSpeed: number;
}

export type AgentState = "idle" | "walking";

/** A member's plan (CampusBootstrap.Slot's M6 fields). */
export interface Agent {
  /** The slot her goal is for (null: none yet). */
  slot: DaySlot | null;
  path: Point[];
  corner: number;
  goal: Point;
  goalYaw: number;
  state: AgentState;
  stuckTimer: number;
  stuckFrom: Point;
  stuckCount: number;
}

/** A member to move (campusStage.ts Npc): her cid, where she is when she isn't built, her facing then, her body once built. */
export interface Resident {
  data: { cid: number };
  spot: Point | null;
  yaw: number;
  member: Walker | null;
  agent: Agent;
}

export function newAgent(): Agent {
  return { slot: null, path: [], corner: 0, goal: { x: 0, y: 0, z: 0 }, goalYaw: 0, state: "idle", stuckTimer: 0, stuckFrom: { x: 0, y: 0, z: 0 }, stuckCount: 0 };
}

/** What the living campus needs from the stage. */
export interface LivingHost {
  residents(): Resident[];
  /** The one you're talking to (null: nobody), and where you are. */
  talking(): Resident | null;
  player(): Point | null;
  /** The navmesh's queries, while it's in (paths.ts). */
  findPath(from: Point, to: Point): Point[] | null;
  sampleFloor(at: Point, maxDist: number): Point | null;
  /** Open floor near a point, or the point (CampusBootstrap.OpenSpot). */
  openSpot(at: Point): Point;
}

/** The speed she's moved at while not built (m/s): Kaho's walk loop as the Unity walk measured it (CampusLiving.VirtualWalkSpeed). */
export const VIRTUAL_WALK_SPEED = 0.58;
/** How near a corner counts as reaching it, and the goal as arriving (m). */
export const CORNER_REACH = 0.65;
export const ARRIVE_RADIUS = 0.75;
/** Every STUCK_S she's checked: under STUCK_MOVE m moved since is stuck. */
export const STUCK_S = 2.5;
export const STUCK_MOVE = 0.25;

const flat = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const copy = (p: Point): Point => ({ x: p.x, y: p.y, z: p.z });
/** (in place: the stage's spots are its own vectors) */
const put = (into: Point, p: Point) => {
  into.x = p.x;
  into.y = p.y;
  into.z = p.z;
};
const toRad = (deg: number) => (deg * Math.PI) / 180;

export class CampusLiving {
  private host: LivingHost;
  private schedule: CampusSchedule;

  constructor(host: LivingHost, schedule: CampusSchedule) {
    this.host = host;
    this.schedule = schedule;
  }

  /** Where she is: her body once built, else her spot. */
  private where(s: Resident): Point | null {
    return s.member?.position ?? s.spot;
  }

  /** Every member's goal and path again (a slot held or the day let run again: CampusLiving.ReplanAll). */
  replanAll() {
    for (const s of this.host.residents()) this.assignGoal(s, this.schedule.slot);
  }

  /** The talk with her is over: on to her goal (OnPlayerEndTalk). */
  endTalk(s: Resident) {
    const at = this.where(s);
    if (!s.agent.slot || !at) return;
    if (flat(at, s.agent.goal) > ARRIVE_RADIUS) this.buildPath(s, at, s.agent.goal);
    else s.agent.state = "idle";
  }

  /** A frame on the campus: the clock, every member's goal for the slot it's in, then each one moved (CampusLiving.Tick). */
  tick(dt: number) {
    this.schedule.advance(dt);
    const now = this.schedule.slot;
    for (const s of this.host.residents()) if (s.agent.slot !== now) this.assignGoal(s, now);
    // the one you talk to: stopped, facing you, where she stands kept
    const talking = this.host.talking(), you = this.host.player();
    if (talking?.member && you) {
      const m = talking.member;
      m.wantSpeed = 0;
      m.wantYaw = Math.atan2(you.x - m.position.x, you.z - m.position.z);
    }
    for (const s of this.host.residents()) {
      if (s === talking) continue;
      if (s.member) this.tickBuilt(s, s.member, dt);
      else this.tickVirtual(s, dt);
    }
  }

  /** Off the campus's clock (a list open, a show, a room): built members stand where they are, not counted as stuck. */
  hold() {
    for (const s of this.host.residents()) {
      s.agent.stuckTimer = 0;
      const at = this.where(s);
      if (at) s.agent.stuckFrom = copy(at);
      if (s.member) s.member.wantSpeed = 0;
    }
  }

  /** Who goes where changed while off the campus: everyone plans again when it next ticks. */
  forget() {
    for (const s of this.host.residents()) s.agent.slot = null;
  }

  private assignGoal(s: Resident, slot: DaySlot) {
    const a = s.agent;
    a.slot = slot;
    const t = this.schedule.targetFor(s.data.cid, slot);
    const target = { x: t.x, y: t.y, z: t.z };
    a.goal = this.host.sampleFloor(target, 8) ?? this.host.openSpot(target);
    a.goalYaw = toRad(t.yaw);
    const from = this.where(s);
    if (!from) return;
    if (flat(from, a.goal) <= ARRIVE_RADIUS) {
      a.path = [];
      a.corner = 0;
      a.state = "idle";
      s.yaw = a.goalYaw; // (facing her partner when she's built)
    } else this.buildPath(s, from, a.goal);
  }

  /** A path to `to` (CampusLiving.BuildPath): the navmesh's, else a straight line there (`to` is already on open floor). */
  private buildPath(s: Resident, from: Point, to: Point, keepStuckCount = false) {
    const a = s.agent;
    a.stuckTimer = 0;
    a.stuckFrom = copy(from);
    if (!keepStuckCount) a.stuckCount = 0;
    const path = this.host.findPath(from, to);
    if (path?.length) {
      a.path = path;
      a.corner = path.length > 1 ? 1 : 0;
    } else {
      a.path = [copy(from), copy(to)];
      a.corner = 1;
    }
    a.state = "walking";
  }

  /** A built member along her corners on her own walk; stuck, a new path, then standing (TickSpawned). */
  private tickBuilt(s: Resident, m: Walker, dt: number) {
    const a = s.agent;
    const pos = m.position;
    if (a.state === "walking" && a.path.length) {
      while (a.corner < a.path.length - 1 && flat(pos, a.path[a.corner]) < CORNER_REACH) a.corner++;
      const target = a.path[Math.min(a.corner, a.path.length - 1)];
      const last = a.corner >= a.path.length - 1;
      if (last && flat(pos, target) <= ARRIVE_RADIUS) this.arrive(s, m);
      else {
        m.wantYaw = Math.atan2(target.x - pos.x, target.z - pos.z);
        m.wantSpeed = m.walkSpeed > 0.01 ? m.walkSpeed : VIRTUAL_WALK_SPEED;
        a.stuckTimer += dt;
        if (a.stuckTimer >= STUCK_S) {
          const moved = flat(pos, a.stuckFrom);
          a.stuckTimer = 0;
          a.stuckFrom = copy(pos);
          if (moved < STUCK_MOVE) {
            // blocked (you, or another member, on her spot or in her way): a new path, and if that doesn't help she
            // stops, near her spot after two tries and anywhere after four, rather than walk in place; her next goal
            // (the next slot, the end of a talk) sets her off again
            a.stuckCount++;
            if ((a.stuckCount >= 2 && flat(pos, a.goal) <= 3.5) || a.stuckCount >= 4) this.arrive(s, m);
            else this.buildPath(s, pos, a.goal, true);
          } else a.stuckCount = 0;
        }
      }
    } else {
      m.wantSpeed = 0;
      m.wantYaw = a.goalYaw;
    }
    // (where she is, for the minimap and building, kept live)
    if (s.spot) put(s.spot, pos);
    else s.spot = copy(pos);
    s.yaw = m.wantYaw;
  }

  private arrive(s: Resident, m: Walker) {
    const a = s.agent;
    a.path = [];
    a.corner = 0;
    a.state = "idle";
    m.wantSpeed = 0;
    m.wantYaw = a.goalYaw;
  }

  /** One too far off to be built, moved along her path at the walk's speed (TickVirtual). */
  private tickVirtual(s: Resident, dt: number) {
    const a = s.agent;
    if (a.state !== "walking" || !a.path.length || dt <= 0 || !s.spot) return;
    let remain = VIRTUAL_WALK_SPEED * dt;
    const at = copy(s.spot);
    while (remain > 0 && a.corner < a.path.length) {
      const c = a.path[a.corner];
      const d = flat(at, c);
      if (d > 0.01) s.yaw = Math.atan2(c.x - at.x, c.z - at.z);
      if (d <= remain || d < 0.05) {
        put(at, c);
        remain -= d;
        a.corner++;
      } else {
        const k = remain / d;
        at.x += (c.x - at.x) * k;
        at.y += (c.y - at.y) * k;
        at.z += (c.z - at.z) * k;
        remain = 0;
      }
    }
    if (a.corner >= a.path.length) {
      // (at her goal, unless the path ended short: then where it ended, not put through a wall)
      if (flat(at, a.goal) <= ARRIVE_RADIUS) put(at, a.goal);
      s.yaw = a.goalYaw;
      a.path = [];
      a.corner = 0;
      a.state = "idle";
    }
    put(s.spot, at);
  }
}
