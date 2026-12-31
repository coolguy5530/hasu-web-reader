import type { CampusCue, CampusEvent, CampusLine, CampusShot, CampusShotEvent, CampusTalk } from "../npcs.ts";
import type { DialogueTurn } from "../../types/scenario.ts";
import type { QuestStep } from "./model.ts";
import { turnEnglishText } from "./questUi.ts";

/**
 * A quest step's turns as a talk (M8 PR 4): the lines the walk's talk staging plays (talkStaging.ts, talkCamera.ts),
 * made from the scenario at play time for the step's whole cast, as hasu-campus's `tools/make_campus_npcs.py` makes the
 * campus talks offline: `lineCues`, `lineVoice`, `lineShot` and `motionTimes` are its `line_cues`, `line_voice`,
 * `line_shot` and `motion_times`, rule for rule (their docs there). No three.js here, so it's tested on its own
 * (scene.test.mjs).
 */

/** CharaLipCommand.DEFAULT_LIP_INTERVAL, where a [キャラ口パク開始] gives none (s). */
const LIP_INTERVAL = 0.125;

/**
 * Each character's usual EmotionData (the Unity walk's FaceRig.cs): a cue names another only where the story uses one.
 * make_campus_npcs.py's USUAL_EMOTION.
 */
const USUAL_EMOTION: Record<number, string> = {
  1021: "emotion_kozue", 1022: "emotion_tuzuri", 1023: "emotion_megumi",
  1031: "emotion_kaho", 1032: "emotion_sayaka", 1033: "emotion_rurino",
  1041: "emotion_ginko", 1042: "emotion_kosuzu", 1043: "emotion_hime",
  1051: "emotion_izumi", 1052: "emotion_ceras",
};

/** A scenario event as the line rules read it (the scenario's IntraEvent, by its fields). */
type Ev = Record<string, unknown> & { type?: string };

/** Python's round(x, n): on the exact binary value, as toFixed reckons it (x·10ⁿ rounded is off by a float now and then). */
const round = (x: number, n = 3) => Number(x.toFixed(n)) + 0;
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const r3 = (v: readonly unknown[], n = 3) => v.map((x) => round(Number(x), n));
const eventsOf = (turn: DialogueTurn, which: "preEvents" | "intraEvents") => (turn[which] ?? []) as unknown as Ev[];

/** When each motion command of a part runs: by its motionCmd from every turn's events, and each line's message by turn. */
export function motionTimes(turns: readonly DialogueTurn[]): Map<string, number> {
  const times = new Map<string, number>();
  for (const t of turns) {
    if (num(t.index) !== null && num(t.timestampSec) !== null) times.set(`turn:${t.index}`, t.timestampSec);
    for (const e of [...eventsOf(t, "preEvents"), ...eventsOf(t, "intraEvents")]) {
      const cmd = e.motionCmd, at = num(e.timestampSec);
      if (e.type === "char_motion" && typeof cmd === "string" && cmd && at !== null && !times.has(cmd)) times.set(cmd, at);
    }
  }
  return times;
}

/** What the story has each of `cids` doing on a line, by character id (make_campus_npcs.py line_cues). */
export function lineCues(turn: DialogueTurn, cids: ReadonlySet<number>, times: ReadonlyMap<string, number>): Record<string, CampusCue> {
  const chars = turn.stateBefore?.characters ?? {};
  const out: Record<string, CampusCue> = {};
  for (const c of Object.values(chars)) {
    const cid = c?.characterId;
    if (!c || !cids.has(cid) || !c.visible) continue;
    const cue: CampusCue = {};
    if (c.motionId) {
      cue.m = c.motionId;
      if (c.motionPlayType != null && c.motionPlayType !== 2) cue.p = c.motionPlayType;
      if (c.motionStartTurn === turn.index) {
        cue.s = 1;
        if (c.motionImmediate) cue.n = round(c.motionNormalizedTime ?? 0);
      } else {
        let elapsed = num(c.motionElapsedSec);
        const started = times.get(c.motionCmd ?? "") ?? times.get(`turn:${c.motionStartTurn}`);
        if (elapsed === null && started !== undefined && num(turn.timestampSec) !== null) elapsed = turn.timestampSec - started;
        if (elapsed !== null && elapsed > 0) cue.t = round(elapsed, 2);
      }
      if (c.motionBreathing != null) cue.b = round(c.motionBreathing);
    }
    if (c.emotion) {
      cue.e = c.emotion;
      if (c.emotionTransitionSec != null) cue.et = round(c.emotionTransitionSec);
    }
    if (c.emotionController && c.emotionController !== USUAL_EMOTION[cid]) cue.ec = c.emotionController;
    if (c.blush) cue.bl = [round(c.blush), round(c.blushFadeSec ?? 0)];
    if (c.tears && c.tears.store) cue.tr = [c.tears.store, c.tears.flow || 0, c.tears.emotions ?? []];
    out[String(cid)] = cue;
  }
  for (const e of eventsOf(turn, "intraEvents")) {
    const cid = chars[String(e.character ?? "")]?.characterId;
    if (cid === undefined || !cids.has(cid)) continue;
    const t = round(num(e.turnOffsetSec) ?? 0, 2);
    let ev: CampusEvent;
    if (e.type === "char_motion" && typeof e.motionId === "string" && e.motionId) {
      const breathing = num(e.motionBreathing);
      ev = [t, "m", e.motionId, num(e.motionPlayType) ?? 2, e.immediate ? 1 : 0, round(num(e.motionNormalizedTime) ?? 0), breathing === null ? null : round(breathing)];
    } else if (e.type === "char_emotion" && typeof e.emotion === "string" && e.emotion) {
      const tr = num(e.transitionSec);
      ev = [t, "e", e.emotion, tr === null ? -1 : round(tr)];
    } else if (e.type === "char_lip" && num(e.durationSec)) {
      ev = [t, "l", round(num(e.durationSec)!), round(num(e.intervalSec) || LIP_INTERVAL)];
    } else if (e.type === "char_blush") {
      ev = [t, "bl", round(num(e.blush) ?? 0), round(num(e.fadeSec) ?? 0)];
    } else if (e.type === "char_tears") {
      ev = [t, "tr", num(e.store) ?? 0, num(e.flow) ?? 0];
    } else continue;
    ((out[String(cid)] ??= {}).ev ??= []).push(ev);
  }
  return out;
}

/** A line's voice: its clip's id, or [id, start s, end s or null] for the part of a shared recording (line_voice). */
export function lineVoice(turn: DialogueTurn): string | [string, number, number | null] | null {
  const vid = turn.voiceId;
  if (!vid) return null;
  const start = turn.voiceStartSec || 0, end = turn.voiceEndSec;
  if ((turn.voiceTotalParts || 1) <= 1 && !start && end == null) return vid;
  return [vid, round(start), end != null ? round(end) : null];
}

/** A line's story camera, in the story's own space (line_shot). */
export function lineShot(turn: DialogueTurn, cids: ReadonlySet<number>): CampusShot {
  const sb = turn.stateBefore;
  const cam = (sb?.camera ?? {}) as { position?: number[]; rotation?: number[]; fov?: number };
  const c = [...r3(cam.position ?? [0, 0, -10]), ...r3(cam.rotation ?? [0, 0, 0], 2), cam.fov || 10] as CampusShot["c"];
  const chars = sb?.characters ?? {};
  const poses: NonNullable<CampusShot["p"]> = {};
  for (const ch of Object.values(chars)) {
    if (ch && cids.has(ch.characterId) && ch.visible && ch.position) {
      poses[String(ch.characterId)] = [...r3(ch.position), round(Number((ch.rotation ?? [0, 0, 0])[1]), 2)] as [number, number, number, number];
    }
  }
  const dof = (lighting: unknown): CampusShot["d"] => {
    const d = (lighting as { dof?: { enabled?: boolean; focusDistance: number; focalLength: number; aperture: number } } | null)?.dof;
    return d?.enabled ? (r3([d.focusDistance, d.focalLength, d.aperture]) as [number, number, number]) : 0;
  };
  // (in the tool's order: c, p, d, ev)
  const shot = { c, ...(Object.keys(poses).length ? { p: poses } : {}), d: dof(sb?.lighting) } as CampusShot;
  const ev: CampusShotEvent[] = [];
  for (const e of eventsOf(turn, "intraEvents")) {
    const t = round(num(e.turnOffsetSec) ?? 0, 2);
    if (e.type === "camera_move" || e.type === "camera_rotate") {
      const move = e.type === "camera_move";
      const to = (move ? e.position : e.rotation) as number[] | undefined;
      if (!to) continue;
      const x: CampusShotEvent = [t, move ? "m" : "r", r3(to, move ? 3 : 2) as [number, number, number], round(num(e.duration) ?? 0), Math.trunc(num(e.easing) ?? 0)];
      if (e.from != null || num(e.elapsedSec)) {
        ev.push([...x, e.from != null ? (r3(e.from as number[]) as [number, number, number]) : null, round(num(e.elapsedSec) ?? 0)] as CampusShotEvent);
      } else ev.push(x);
    } else if (e.type === "camera_zoom" && num(e.fov)) {
      ev.push([t, "z", num(e.fov)!, round(num(e.duration) ?? 0), e.ease === "linear" ? 1 : 0]);
    } else if (e.type === "light_dof") {
      ev.push([t, "d", dof(e.lighting), round(num(e.duration) ?? 0)]);
    } else if (e.type === "char_rotate" && Array.isArray(e.rotation)) {
      const cid = chars[String(e.character ?? "")]?.characterId;
      if (cid !== undefined && cids.has(cid)) ev.push([t, "t", cid, round(Number(e.rotation[1]), 2)]);
    }
  }
  if (ev.length) shot.ev = ev;
  return shot;
}

/**
 * A step's turns as a talk for its cast (`step.cast`): each line's Japanese, English, speaker, every cast member's cues,
 * its voice and its shot. `p` 0 and `l` the step's first line (a talk's reader link); `times` from the whole part.
 */
export function sceneTalk(turns: readonly DialogueTurn[], step: QuestStep, times = motionTimes(turns)): CampusTalk {
  const cids = new Set(step.cast);
  const lines: CampusLine[] = [];
  for (let i = step.startTurn; i <= step.endTurn; i++) {
    const t = turns[i];
    lines.push([t.textJp, turnEnglishText(t), null, t.characterId ?? undefined, lineCues(t, cids, times), lineVoice(t), lineShot(t, cids)] as CampusLine);
  }
  return { p: 0, l: step.startLine, lines };
}
