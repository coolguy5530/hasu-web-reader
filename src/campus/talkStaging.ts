import { AudioMixer } from "../AudioMixerSingleton";
import { DEFAULT_BREATHING_WEIGHT, playTypeToState, type StoryMotionStart } from "../engine/storyMotion";
import { loadEmotionData } from "../live/storyBlink";
import { assetUrl } from "../remoteAssets";
import * as THREE from "three";
import type { CampusMember } from "./member";
import type { CampusEvent, CampusTalk } from "./npcs";
import { loadStandingRule, standing } from "./standing";
import { TalkTears } from "./talkTears";

/** The reader's loudness gate for the flap: AudioMixer's level ((dB + 48) / 30) over this (StageCanvas VOICE_AUDIBLE_LEVEL). */
const VOICE_AUDIBLE_LEVEL = 0.08;

const voiceUrl = (id: string) => assetUrl(`/assets/story/voice/${id}.webm`);

/**
 * A talk on the campus walk, played as the story plays its lines (hasu-campus #129, a port of the Unity walk's
 * TalkStaging.cs): each line's cues (CampusCue, from the line's snapshot in the story) put the story's motion and
 * expression on whoever in the talk is on the walk (her, and you where it's an exchange between you), and its voice plays.
 *
 * Motions (storyMotion.ts): one that starts on the line plays as its command does (playType's state, its breathing, a
 * 即時再生 cut to its normalized time); one she has been in since an earlier line (the talk's first, or after a line cut
 * short) comes in where the game's skip seeks it (its `t`; its @l where that isn't known); one she's already in is left
 * alone. One still loading starts when it's in. A line's own commands run at their times from when it's shown; the next
 * line before they've run leaves them to it, whose snapshot has them done (as the reader's skip does).
 *
 * Faces: the story's (StoryEmotion) for the talk only, for those with cues in it and whoever speaks a voiced line; each
 * line's expression over its transition. A speaker the story doesn't show on a line (an off-screen voice: no expression,
 * so no flap in the game) flaps with the lip data of the emotion her face is at (composed, as the next two: rows in
 * docs/data-not-from-the-dump.md). When the talk ends, everyone goes back to standing and to her live face (member.ts).
 *
 * Voices: each line's (AudioMixer, as the reader plays them: the part of a recording the line has, stopped at the next
 * line or the end); while it's audible (the reader's gate) the speaker's story face flaps (voiceActive, the game's
 * PlayABLip). A line's [キャラ口パク開始] flaps a mouth without a voice, closed where the line is left before its end.
 *
 * Blush and tears (#128, talkTears.ts): each line's on whoever it shows, and its commands during the line.
 *
 * A motion the game describes as seated, walking, running or lying isn't played (standing.ts): on the walk everyone
 * stands. She stays in the motion she's in (or standing); her expression, voice, blush and tears go on (composed: a row
 * in docs/data-not-from-the-dump.md).
 */
export class TalkStaging {
  /** The talk's blush and tears; its particles go in the stage's scene (`tears.fx`). */
  readonly tears = new TalkTears();
  private talk: CampusTalk | null = null;
  /** Whether the next line shown is the talk's first (a jump: its blush and tears at once). */
  private firstLine = true;
  /** Bumped by each talk and its end: what loads after is let go. */
  private token = 0;
  private herCid = 0;
  private cast = new Map<number, CampusMember>();
  /** The motion each of the cast is in (or waiting for), the latest asked for (a load that comes in after another's ask is dropped), and the expression she was last given. */
  private motionOf = new Map<CampusMember, string>();
  private asked = new Map<CampusMember, number>();
  private emotionOf = new Map<CampusMember, { e: string; sec: number }>();
  /** The line's timed commands still to run, its clock (s since it was shown), and the voiceless flaps it started (until when). */
  private timed: { at: number; cid: number; ev: CampusEvent }[] = [];
  private lineClock = 0;
  private forced = new Map<CampusMember, number>();
  /** The voiced line's speaker (null: no voice on, or she isn't on the walk). */
  private speaker: CampusMember | null = null;

  get active(): boolean {
    return this.talk !== null;
  }

  /**
   * A talk starts, before its first line: its motions and faces start loading, its voices are fetched. `her` is the
   * member talked to (her cid herCid), `you` the player; you're in it where its cues or voices name you.
   */
  begin(talk: CampusTalk, herCid: number, her: CampusMember | null, you: CampusMember | null) {
    this.end();
    const token = ++this.token;
    this.talk = talk;
    this.herCid = herCid;
    this.firstLine = true;
    void loadStandingRule(); // (in already, unless it failed as the walk came up)
    if (her) this.cast.set(herCid, her);
    if (you) this.cast.set(you.cid, you);
    const cued = new Set<number>();
    for (const line of talk.lines) {
      for (const [k, cue] of Object.entries(line[4] ?? {})) {
        const m = this.cast.get(Number(k));
        if (!m) continue;
        cued.add(Number(k));
        for (const id of [cue.m, ...(cue.ev ?? []).map((e) => (e[1] === "m" ? e[2] : undefined))]) if (id && standing(id)) void m.talkMotion(id);
      }
    }
    // (and whoever speaks a voiced line, cued or not: an off-screen voice in the story)
    for (const line of talk.lines) if (line[5]) cued.add(line[3] ?? herCid);
    for (const cid of cued) {
      const m = this.cast.get(cid);
      if (!m) continue;
      void loadEmotionData(cid).then((data) => {
        if (token !== this.token || !data) return;
        const face = m.startStoryFace(data);
        // (the line's expression, asked for while the face loaded)
        const e = this.emotionOf.get(m);
        if (face && e) face.play(e.e, true, e.sec);
        this.tears.link(m);
      });
    }
    this.tears.begin(this.cast, talk.lines.map((l) => l[4]));
    // the voices, so the lines after the first start as they're shown (decoded where AudioMixer plays decoded clips)
    const urls = new Set(talk.lines.flatMap((l) => (l[5] ? [voiceUrl(typeof l[5] === "string" ? l[5] : l[5][0])] : [])));
    for (const url of urls) {
      if (!AudioMixer.prefetchClip(url)) {
        void fetch(url, { cache: "force-cache" })
          .then((r) => r.arrayBuffer())
          .catch(() => {});
      }
    }
  }

  /** A line is shown (call it from the tap or key that shows it, so a phone lets its voice start). */
  line(index: number) {
    const talk = this.talk;
    const line = talk?.lines[index];
    if (!line) return;
    // (a [キャラ口パク開始] still running stops with its line: CharaLipCommand.DoSkip)
    this.closeForced();
    this.timed = [];
    this.lineClock = 0;
    const voice = line[5];
    this.speaker = voice ? (this.cast.get(line[3] ?? this.herCid) ?? null) : null;
    if (voice) {
      const [id, from, to] = typeof voice === "string" ? [voice, 0, null] : voice;
      AudioMixer.playVoice(voiceUrl(id), { startSec: from, endSec: to });
    } else AudioMixer.stopVoice();
    const jump = this.firstLine;
    this.firstLine = false;
    for (const [k, cue] of Object.entries(line[4] ?? {})) {
      const cid = Number(k);
      const m = this.cast.get(cid);
      if (!m) continue;
      if (cue.m && standing(cue.m)) {
        const state = playTypeToState(cue.p ?? 2);
        const breathing = cue.b ?? DEFAULT_BREATHING_WEIGHT;
        if (cue.s) this.play(m, cue.m, { state, blend: cue.n === undefined, normalizedTime: cue.n, breathing });
        // one under way: where the game's skip seeks it, else (not known) its @l
        else if (this.motionOf.get(m) !== cue.m)
          this.play(m, cue.m, cue.t !== undefined ? { state, blend: true, elapsedSec: cue.t, breathing } : { state: "loop", blend: true, breathing });
      }
      if (cue.e) this.express(m, cue.e, cue.et ?? -1);
      // (only for one the line shows: a hidden one's cue has only her commands, and her blush and tears stay)
      if (cue.m || cue.e || cue.bl || cue.tr) this.tears.line(m, cue, jump);
      for (const ev of cue.ev ?? []) this.timed.push({ at: ev[0], cid, ev });
    }
    this.timed.sort((a, b) => a.at - b.at);
  }

  /** A frame, before the members' (their faces update after the flap is asked for, as StageCanvas orders it). */
  update(dt: number) {
    if (!this.talk) return;
    const face = this.speaker?.storyFace;
    if (face && AudioMixer.getLipSync().level > VOICE_AUDIBLE_LEVEL) {
      if (!face.canFlap) face.takeLipOfTarget(); // (an off-screen voice in the story: composed)
      face.voiceActive();
    }
    this.lineClock += dt;
    while (this.timed.length && this.timed[0].at <= this.lineClock) {
      const { at, cid, ev } = this.timed.shift()!;
      const m = this.cast.get(cid);
      if (!m) continue;
      if (ev[1] === "m") {
        const [, , id, playType, immediate, nt, breathing] = ev;
        if (!standing(id)) continue;
        this.play(m, id, {
          state: playTypeToState(playType),
          blend: !immediate,
          normalizedTime: immediate ? (nt ?? 0) : undefined,
          breathing: breathing ?? DEFAULT_BREATHING_WEIGHT,
        });
      } else if (ev[1] === "e") this.express(m, ev[2], ev[3]);
      else if (ev[1] === "l") {
        m.storyFace?.playABLip(ev[2], ev[3]);
        this.forced.set(m, at + ev[2]);
      } else if (ev[1] === "bl") this.tears.blush(m, ev[2], ev[3]);
      else if (ev[1] === "tr") this.tears.command(m, ev[2], ev[3]);
    }
  }

  /** The talk's over: its voice stops, everyone goes back to standing and her live face. */
  end() {
    if (!this.talk) return;
    this.token++;
    AudioMixer.stopVoice();
    this.closeForced();
    this.tears.end();
    for (const m of this.cast.values()) {
      m.endAct();
      m.endStoryFace();
    }
    this.talk = null;
    this.speaker = null;
    this.cast.clear();
    this.motionOf.clear();
    this.asked.clear();
    this.emotionOf.clear();
    this.timed = [];
  }

  /** A frame after the members are posed and before the picture: the tears follow her face, their particles for `camera`. */
  afterMembers(dt: number) {
    this.tears.update(dt);
  }

  draw(camera: THREE.Camera) {
    this.tears.draw(camera);
  }

  private closeForced() {
    for (const [m, until] of this.forced) if (this.lineClock < until) m.storyFace?.closeABLip();
    this.forced.clear();
  }

  private express(m: CampusMember, emotion: string, sec: number) {
    if (this.emotionOf.get(m)?.e === emotion) return;
    this.emotionOf.set(m, { e: emotion, sec });
    this.tears.expressed(m, emotion);
    m.storyFace?.play(emotion, true, sec);
  }

  private play(m: CampusMember, id: string, start: StoryMotionStart) {
    this.motionOf.set(m, id);
    const ask = (this.asked.get(m) ?? 0) + 1;
    this.asked.set(m, ask);
    const token = this.token;
    void m.talkMotion(id).then((clips) => {
      if (clips && token === this.token && this.asked.get(m) === ask) m.act(clips, id, start);
    });
  }
}
