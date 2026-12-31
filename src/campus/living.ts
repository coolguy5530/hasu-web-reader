import type { CampusSchedule, DaySlot } from "./schedule";
import type { CampusLine, CampusPlace, CampusTalk } from "./npcs";
import type { PairExchange } from "./pairTalks";
import { voicePart } from "./voiceData.ts";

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
  /** How far her walk carries her on once she's asked to stand (m), and whether she stands (no stride left in her pose). */
  readonly stopDistance: number;
  readonly standing: boolean;
}

export type AgentState = "idle" | "walking" | "chatting";

/** Two members' chat (CampusBootstrap.Slot's chat fields, kept on the pair's lower id's member and shared with her partner). */
export interface Chat {
  a: Resident;
  b: Resident;
  talk: CampusTalk;
  /** The file its lines' parts and speakers come from (pairTalks.ts). */
  exchange: PairExchange;
  /** The campus place they met at (null: none), and whether the exchange is from there. */
  place: CampusPlace | null;
  atPlace: boolean;
  line: number;
  /** How long the line has been up, and how long it stays (s). */
  timer: number;
  lineSeconds: number;
  /** Before its first line, the two closing to the gap the story first stands them at (null: they don't, or have). */
  closing: Closing | null;
}

/** One of a chat's two walking to the story's gap: that gap (m), how long she's walked (s), how far she has left (m), how long she's got no nearer (s). */
export interface Closing {
  walker: Resident;
  gap: number;
  time: number;
  left: number;
  stall: number;
}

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
  /** Her chat with another member (null: none), and when she may chat again (s, the host's clock). */
  chat: Chat | null;
  chatCooldownUntil: number;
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
  return {
    slot: null, path: [], corner: 0, goal: { x: 0, y: 0, z: 0 }, goalYaw: 0, state: "idle",
    stuckTimer: 0, stuckFrom: { x: 0, y: 0, z: 0 }, stuckCount: 0, chat: null, chatCooldownUntil: 0,
  };
}

/**
 * What plays the chats near you (talkStaging.ts, keyed by the chat): its motions, faces and the heard one's voice on the
 * chat's clock (CampusLiving's use of TalkStaging's BeginChat, ChatAt, ChatHolding, HearChat, EndChat).
 */
export interface ChatStager {
  staged(c: Chat): boolean;
  stagedChats(): Chat[];
  /** Stage it from its line and timer now (both its members built). */
  begin(c: Chat): void;
  /** Its line and timer now. */
  at(c: Chat): void;
  /** Whether its clock should wait (its line's motions or heard voice loading). */
  holding(c: Chat): boolean;
  /** The one chat heard (null: none) at `volume` (0–1). */
  hear(c: Chat | null, volume: number): void;
  /** The campus's clock stops: every chat waits where it is (till its next `at`). */
  hold(): void;
  end(c: Chat): void;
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
  /** The time (s), for the chats' cooldowns. */
  now(): number;
  /** Two members' next exchange for meeting at `place` (pairTalks.ts; null: none, or not loaded yet), and a nudge to load it. */
  pairExchange(a: number, b: number, place: CampusPlace | null): PairExchange | null;
  wantPair(a: number, b: number): void;
  /** The campus place a point is at (CampusSchedule.PlaceAt). */
  placeAt(at: Point): CampusPlace | null;
  /** Whether an overheard chat may show (on the walk, no talk, list or map open). */
  overhearing(): boolean;
  /** Whether the story's cameras hold the talk (talkCamera.ts): its turns are theirs, not the walk's. */
  storyCamerasHold?(): boolean;
  /** The chat watched through the story's cameras (#164; null: none): its turns are theirs, it's the one heard, at full loudness, and it stays staged. */
  watched?(): Chat | null;
  /** What plays the chats near you (absent: they pass silently, a line every CHAT_LINE_S), and how near is near (m). */
  stager?: ChatStager;
  nearLod?(): number;
  /** A voice's length (s; -1 where it isn't known), for the chats' pace, and a nudge to fetch a chat's (chatVoice.ts). */
  voiceSeconds?(id: string): number;
  wantVoices?(talk: CampusTalk): void;
}

/** An overheard line of a nearby chat (CampusLiving.AmbientBubble): who says it, what, and how far off (m). */
export interface Overheard {
  chat: Chat;
  line: CampusLine;
  speakerCid: number;
  distance: number;
}

/** The speed she's moved at while not built (m/s): Kaho's walk loop as the Unity walk measured it (CampusLiving.VirtualWalkSpeed). */
export const VIRTUAL_WALK_SPEED = 0.58;
/** How near a corner counts as reaching it, and the goal as arriving (m). */
export const CORNER_REACH = 0.65;
export const ARRIVE_RADIUS = 0.75;
/** Every STUCK_S she's checked: under STUCK_MOVE m moved since is stuck. */
export const STUCK_S = 2.5;
export const STUCK_MOVE = 0.25;
/** Two built members this close (m, on the level) stop to chat, and then wait this long (s) before either chats again. */
export const MEETING_DISTANCE = 2.6;
export const CHAT_COOLDOWN_S = 45;
/** Talked to mid-chat, a pair waits this long (s) before chatting again (OnPlayerStartTalk). */
export const TALK_COOLDOWN_S = 15;
/** How long a chat's line stays up (s) where its voice's length isn't known (CampusLiving.ChatLineSeconds). */
export const CHAT_LINE_S = 3.2;
/** The reader's auto mode's wait after a line's voice (s: App.tsx autoPlayDelaySec, CampusLiving.AutoDelay). */
export const AUTO_DELAY_S = 0.8;
/** A chat is staged within the near level of detail of you (member.ts lodLevel) and let go this far (m) past it (LodBand). */
export const LOD_BAND = 1.5;
/**
 * A chat's two close to the gap the story first stands them at (CampusLiving.BeginApproach) where they stand farther apart
 * than it by more than GAP_SLACK (m), but no nearer than MIN_GAP (two bodies); for at most APPROACH_S, or STALL_S
 * getting no nearer (5 cm), before the chat starts wherever she is (something in her way).
 */
export const GAP_SLACK = 0.15;
export const MIN_GAP = 0.5;
export const APPROACH_S = 4;
export const STALL_S = 1;
/** A chat this close to you (m) is overheard (the chip); its members' files are fetched once two built ones are this near each other. */
export const AMBIENT_RANGE = 10;

/**
 * How long line `i` of a chat stays up (s), as the reader's auto mode moves on (CampusLiving.LineSeconds): once its voice
 * is over (its part of a shared recording), AUTO_DELAY_S more, or none where the next line goes on in the same recording;
 * and not before its last command has run (the line's durationSec, which the data doesn't carry, is at least that).
 * Without its voice's length (`seconds`: -1), CHAT_LINE_S.
 */
export function lineSeconds(talk: CampusTalk, i: number, seconds: (id: string) => number): number {
  const line = talk.lines[i];
  let commands = 0;
  for (const cue of Object.values(line[4] ?? {})) for (const ev of cue.ev ?? []) commands = Math.max(commands, ev[1] === "l" ? ev[0] + ev[2] : ev[0]);
  const v = voicePart(line);
  const clip = v ? seconds(v[0]) : -1;
  if (!v || clip < 0) return Math.max(CHAT_LINE_S, commands);
  const [id, from, to] = v;
  const voice = Math.max(0, (to !== null ? Math.min(to, clip) : clip) - from);
  const next = voicePart(talk.lines[i + 1]);
  const goesOn = next?.[0] === id && to !== null && Math.abs(next[1] - to) < 0.05;
  return Math.max(voice + (goesOn ? 0 : AUTO_DELAY_S), commands);
}

/**
 * How far apart the story first stands a talk's two (each one's first pose in its lines' shots: CampusLiving.StoryGap), on
 * the level (m), or null where it doesn't show both.
 */
export function storyGap(talk: CampusTalk, a: number, b: number): number | null {
  const first = new Map<number, readonly number[]>();
  for (const l of talk.lines) {
    for (const [k, p] of Object.entries(l[6]?.p ?? {})) {
      const cid = Number(k);
      if ((cid === a || cid === b) && !first.has(cid)) first.set(cid, p);
    }
  }
  const pa = first.get(a), pb = first.get(b);
  return pa && pb ? Math.hypot(pa[0] - pb[0], pa[2] - pb[2]) : null;
}

const flat = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const copy = (p: Point): Point => ({ x: p.x, y: p.y, z: p.z });
/** (in place: the stage's spots are its own vectors) */
const put = (into: Point, p: Point) => {
  into.x = p.x;
  into.y = p.y;
  into.z = p.z;
};
const toRad = (deg: number) => (deg * Math.PI) / 180;
/** A chatting member's spot and facing kept live from her body (the minimap and building follow her). */
const syncSpot = (s: Resident, m: Walker) => {
  if (s.spot) put(s.spot, m.position);
  s.yaw = m.wantYaw;
};

export class CampusLiving {
  /** The nearest chat within AMBIENT_RANGE of you, its line now (the overheard chip), or null. */
  overheard: Overheard | null = null;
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
    for (const s of this.host.residents()) {
      if (s.agent.chat) this.endChat(s.agent.chat, false, false, true);
      this.assignGoal(s, this.schedule.slot);
    }
    this.overheard = null;
  }

  /**
   * The floor changed under them (the reference's pieces streamed in or out, referenceOutdoor.ts): each one walking plans
   * her way to the same goal again over the new paths; goals and chats are kept (the walk's own, not the Unity walk's).
   */
  reroute() {
    for (const s of this.host.residents()) {
      const a = s.agent;
      if (a.state !== "walking" || a.slot === null) continue;
      const from = this.where(s);
      if (from) this.buildPath(s, from, a.goal, true);
    }
  }

  /** The chats going on now (each once). */
  chats(): Chat[] {
    return this.host.residents().flatMap((s) => (s.agent.chat && s.agent.chat.a === s ? [s.agent.chat] : []));
  }

  /** She's freed (far off): her chat ends (OnMemberFreed). */
  freed(s: Resident) {
    if (s.agent.chat) this.endChat(s.agent.chat, false);
  }

  /** You start talking to her: her chat ends, and both wait a little before chatting again (OnPlayerStartTalk). */
  startTalk(s: Resident) {
    const c = s.agent.chat;
    if (!c) return;
    this.endChat(c, false);
    const until = this.host.now() + TALK_COOLDOWN_S;
    for (const r of [c.a, c.b]) r.agent.chatCooldownUntil = Math.max(r.agent.chatCooldownUntil, until);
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
    for (const s of this.host.residents()) {
      if (s.agent.slot === now) continue;
      // (a new slot: her chat ends where it is, and she goes)
      if (s.agent.chat) this.endChat(s.agent.chat, false, false, true);
      this.assignGoal(s, now);
    }
    // the one you talk to: out of her chat (both wait a little before chatting again), stopped, facing you
    const talking = this.host.talking(), you = this.host.player();
    if (talking) this.startTalk(talking);
    if (talking?.member && you) {
      const m = talking.member;
      m.wantSpeed = 0;
      // (unless the story's cameras hold the talk: its turns are theirs)
      if (!this.host.storyCamerasHold?.()) m.wantYaw = Math.atan2(you.x - m.position.x, you.z - m.position.z);
    }
    this.updateChats(dt, talking);
    for (const s of this.host.residents()) {
      if (s === talking || s.agent.chat) continue;
      if (s.member) this.tickBuilt(s, s.member, dt);
      else this.tickVirtual(s, dt);
    }
    this.updateOverheard();
    this.updateStaging();
  }

  /** The chats under way moved on a line at a time, and two built members who've come together starting one (UpdatePairChats). */
  private updateChats(dt: number, talking: Resident | null) {
    for (const c of this.chats()) {
      if (!c.a.member || !c.b.member) {
        this.endChat(c, false);
        continue;
      }
      // (nothing's said yet while they close to their story's gap)
      if (c.closing) {
        this.approach(c, c.closing, dt);
        continue;
      }
      // facing each other, standing (unless you watch it through the story's cameras: its turns are theirs)
      const watched = this.host.watched?.() === c;
      for (const [s, o] of [[c.a, c.b], [c.b, c.a]] as const) {
        const m = s.member!, p = o.member!.position;
        m.wantSpeed = 0;
        if (!watched) m.wantYaw = Math.atan2(p.x - m.position.x, p.z - m.position.z);
        syncSpot(s, m);
      }
      // (a staged chat's clock waits for its line's motions and heard voice to load, as the reader waits for its stage;
      // its length again each frame, as its voice's comes in)
      const stager = this.host.stager;
      if (!stager?.staged(c) || !stager.holding(c)) c.timer += dt;
      c.lineSeconds = this.lineLength(c.talk, c.line);
      if (c.timer >= c.lineSeconds) {
        c.timer = 0;
        c.line++;
        if (c.line >= c.talk.lines.length) {
          this.endChat(c, true);
          continue;
        }
        c.lineSeconds = this.lineLength(c.talk, c.line);
      }
      if (stager?.staged(c)) stager.at(c);
    }
    const now = this.host.now();
    const free = this.host.residents().filter((s) => s.member && s !== talking && !s.agent.chat);
    for (let i = 0; i < free.length; i++) {
      const a = free[i];
      if (a.agent.chat) continue;
      for (let j = i + 1; j < free.length; j++) {
        const b = free[j];
        if (b.agent.chat) continue;
        const d = flat(a.member!.position, b.member!.position);
        // (their file fetched as they come near, so a meeting has its words)
        if (d <= AMBIENT_RANGE) this.host.wantPair(a.data.cid, b.data.cid);
        if (d > MEETING_DISTANCE || now < a.agent.chatCooldownUntil || now < b.agent.chatCooldownUntil) continue;
        // an exchange the story has between them where they are (the campus place), else one from elsewhere at school
        const pa = a.member!.position, pb = b.member!.position;
        const place = this.host.placeAt({ x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2, z: (pa.z + pb.z) / 2 });
        const exchange = this.host.pairExchange(a.data.cid, b.data.cid, place);
        if (!exchange?.talk.lines.length) continue;
        this.startChat(a, b, exchange, place);
        break;
      }
    }
  }

  private startChat(x: Resident, y: Resident, exchange: PairExchange, place: CampusPlace | null) {
    // (the chat is kept on the pair's lower id's member, as CampusLiving processes each pair from it)
    const [a, b] = x.data.cid < y.data.cid ? [x, y] : [y, x];
    const chat: Chat = {
      a, b, talk: exchange.talk, exchange, place, atPlace: exchange.atPlace, line: 0, timer: 0, lineSeconds: this.lineLength(exchange.talk, 0),
      closing: null,
    };
    const closing = this.beginApproach(chat);
    this.host.wantVoices?.(exchange.talk);
    for (const [s, o] of [[a, b], [b, a]] as const) {
      s.agent.chat = chat;
      s.agent.state = "chatting";
      if (!s.member || !o.member) continue;
      s.member.wantSpeed = 0;
      s.member.wantYaw = Math.atan2(o.member.position.x - s.member.position.x, o.member.position.z - s.member.position.z);
    }
    console.info(`[campus] ${a.data.cid} and ${b.data.cid} met${place ? ` at the ${place}` : ""}: a ${chat.talk.lines.length}-line exchange ${chat.atPlace ? "the story has there" : "from elsewhere at school"}${closing ? `; ${closing}` : ""}`);
  }

  /**
   * Before a chat's first line, the one of the two who was walking as they met (both or neither: the second) walks on
   * toward the other till the gap the story first stands them at, where they stand farther apart than it (#164: watched
   * through the story's cameras, one of them needn't slide metres to her story place; composed, a row). What it says, or
   * null where they don't close.
   */
  private beginApproach(c: Chat): string | null {
    const { a, b } = c;
    const story = storyGap(c.talk, a.data.cid, b.data.cid);
    if (!a.member || !b.member || story === null) return null;
    const aWalks = a.member.wantSpeed > 0.01 && b.member.wantSpeed <= 0.01;
    const [walker, stayer] = aWalks ? [a, b] : [b, a];
    const wm = walker.member!;
    if (wm.walkSpeed <= 0.01) return null;
    const gap = Math.max(MIN_GAP, story);
    const d = flat(wm.position, stayer.member!.position);
    if (d <= gap + Math.max(GAP_SLACK, wm.stopDistance)) return null;
    c.closing = { walker, gap, time: 0, left: d - gap, stall: 0 };
    return `${walker.data.cid} closes ${(d - gap).toFixed(2)} m to ${stayer.data.cid}, to the ${gap.toFixed(2)} m their story stands them at`;
  }

  /** The two closing (CampusLiving.Approach): the walker on toward the other, the other turned to her, till she stands there. */
  private approach(c: Chat, k: Closing, dt: number) {
    const walker = k.walker, stayer = walker === c.a ? c.b : c.a;
    const wm = walker.member!, sm = stayer.member!;
    k.time += dt;
    const dx = sm.position.x - wm.position.x, dz = sm.position.z - wm.position.z;
    const left = flat(wm.position, sm.position) - k.gap;
    if (left < k.left - 0.05) [k.left, k.stall] = [left, 0];
    else k.stall += dt;
    sm.wantSpeed = 0;
    sm.wantYaw = Math.atan2(-dx, -dz);
    const walking = left > wm.stopDistance && k.time < APPROACH_S && k.stall < STALL_S;
    if (walking) {
      wm.wantYaw = Math.atan2(dx, dz);
      wm.wantSpeed = wm.walkSpeed;
    } else wm.wantSpeed = 0;
    // (the minimap and building follow them)
    syncSpot(walker, wm);
    syncSpot(stayer, sm);
    if (walking || (!wm.standing && k.time < APPROACH_S + 1)) return;
    c.closing = null;
    console.info(`[campus] ${walker.data.cid} closed to ${stayer.data.cid} in ${k.time.toFixed(1)} s, ${flat(wm.position, sm.position).toFixed(2)} m apart` +
      (left > wm.stopDistance + GAP_SLACK ? ` (${left.toFixed(2)} m short: something in her way)` : ""));
  }

  /**
   * A chat over: both wait CHAT_COOLDOWN_S before chatting again where it ran to its end (`cooled`), and with `resume`
   * go on to their goals (EndPairChat); without, the caller gives them new goals. Cut short by a new slot (`leaving`),
   * TALK_COOLDOWN_S, so they set off rather than start another exchange where they stand.
   */
  private endChat(c: Chat, cooled: boolean, resume = true, leaving = false) {
    if (this.host.stager?.staged(c)) this.host.stager.end(c);
    const until = this.host.now() + (cooled ? CHAT_COOLDOWN_S : TALK_COOLDOWN_S);
    for (const s of [c.a, c.b]) {
      if (s.agent.chat !== c) continue;
      s.agent.chat = null;
      if (cooled || leaving) s.agent.chatCooldownUntil = Math.max(s.agent.chatCooldownUntil, until);
      s.agent.state = "idle";
      if (resume && s !== this.host.talking()) this.endTalk(s);
    }
    if (this.overheard?.chat === c) this.overheard = null;
  }

  /** The nearest chat within AMBIENT_RANGE of you, while one may show (UpdateAmbient). */
  private updateOverheard() {
    this.overheard = null;
    const you = this.host.player();
    if (!you || !this.host.overhearing()) return;
    // (the chat you watch through the story's cameras is the one overheard, wherever the others are)
    const watched = this.host.watched?.() ?? null;
    let best = watched ? Infinity : AMBIENT_RANGE;
    for (const c of this.chats()) {
      if (watched && c !== watched) continue;
      const pa = c.a.member?.position ?? c.a.spot, pb = c.b.member?.position ?? c.b.spot;
      // (nothing's said yet while they close to their story's gap)
      if (!pa || !pb || c.closing || c.line >= c.talk.lines.length) continue;
      const d = Math.hypot((pa.x + pb.x) / 2 - you.x, (pa.y + pb.y) / 2 - you.y, (pa.z + pb.z) / 2 - you.z);
      if (d >= best) continue;
      best = d;
      const line = c.talk.lines[c.line];
      this.overheard = { chat: c, line, speakerCid: line[3] ?? c.a.data.cid, distance: d };
    }
  }

  private lineLength(talk: CampusTalk, i: number): number {
    const seconds = this.host.voiceSeconds;
    return lineSeconds(talk, i, seconds ? (id) => seconds(id) : () => -1);
  }

  /**
   * Each chat staged while its middle is within the near level of detail of you, and let go LOD_BAND m past it, so its
   * motions load only there; the one whose chip shows heard, its loudness falling to nothing at AMBIENT_RANGE
   * (UpdateChatStaging).
   */
  private updateStaging() {
    const stager = this.host.stager;
    if (!stager) return;
    const chats = this.chats();
    // (one whose chat is over however it ended let go)
    for (const c of stager.stagedChats()) if (!chats.includes(c)) stager.end(c);
    const you = this.host.player(), near = this.host.nearLod?.() ?? 18;
    const watched = this.host.watched?.() ?? null;
    for (const c of chats) {
      // (staged once they've closed to their story's gap: a story motion and a stride never show together)
      if (c.closing) continue;
      const staged = stager.staged(c);
      const pa = c.a.member?.position, pb = c.b.member?.position;
      if (!pa || !pb || !you) {
        if (staged) stager.end(c);
        continue;
      }
      const d = Math.hypot((pa.x + pb.x) / 2 - you.x, (pa.y + pb.y) / 2 - you.y, (pa.z + pb.z) / 2 - you.z);
      // (the one you watch stays staged however far aside you stepped)
      if (!staged && (d <= near || c === watched)) stager.begin(c);
      else if (staged && d > near + LOD_BAND && c !== watched) stager.end(c);
    }
    // (watched through the story's cameras, heard as the story plays it: at full loudness)
    const o = this.overheard;
    stager.hear(o?.chat ?? null, o ? (o.chat === watched ? 1 : 1 - o.distance / AMBIENT_RANGE) : 0);
  }

  /** Off the campus's clock (a list open, a show, a room): built members stand where they are, not counted as stuck. */
  hold() {
    this.overheard = null;
    this.host.stager?.hear(null, 0);
    this.host.stager?.hold();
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
