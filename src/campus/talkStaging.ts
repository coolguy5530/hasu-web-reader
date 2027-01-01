import { AudioMixer } from "../AudioMixerSingleton";
import { DEFAULT_BREATHING_WEIGHT, playTypeToState, type StoryMotionStart } from "../engine/storyMotion";
import { loadEmotionData } from "../live/storyBlink";
import * as THREE from "three";
import { ChatVoice, listenFrom, loadVoiceClip, voiceUrl } from "./chatVoice";
import type { CampusMember } from "./member";
import type { CampusEvent, CampusTalk } from "./npcs";
import { loadStandingRule, standing } from "./standing";
import { TalkTears } from "./talkTears";
import { VOICE_AUDIBLE_LEVEL, voiceLevel, voicePart, type VoicePart } from "./voiceData";

/** The longest a chat's clock is held for its line's motions or voice to load (s, TalkStaging.ChatHoldLimit): a load that hangs doesn't stop it. */
export const CHAT_HOLD_LIMIT_S = 5;
/**
 * How late a chat's motion may start and still play from its start (s): a chat picked up partway seeks its motions to
 * where they'd be, as the game's skip seeks them (storyMotion.ts elapsedSec), but a frame or two late is on time
 * (a seek skips a playType 0 motion's wait for the old one's @o, and its sounds).
 */
const LATE_S = 0.25;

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
 *
 * The members' own chats on the living campus (#127, beginChat; living.ts stages each within the near level of detail
 * of you, so their motions load only there) are played the same way, on the chat's own clock (the line's time, which
 * living.ts holds at the line's start while its motions and, heard, its voice load: chatHolding). One staged partway
 * through a line picks it up there: its motions that started on the line from that far in, its commands so far run at
 * once. Only the chat whose overheard chip shows is heard (hearChat): its voices load then, and play at the speaker
 * (chatVoice.ts), louder as you near it; the others play silent, mouths still. The members' chats don't cry. The same
 * composed rows apply, at the chat's end or when it leaves the near level of detail.
 */
export class TalkStaging<K = object> {
  /** The talk's blush and tears; its particles go in the stage's scene (`tears.fx`). */
  readonly tears = new TalkTears();
  /** The talk with you on now, and the members' chats staged now (by the living campus's chat). */
  private talk: Stage | null = null;
  private chats = new Map<K, Stage>();

  get active(): boolean {
    return this.talk !== null;
  }

  /**
   * A talk starts, before its first line: its motions and faces start loading, its voices are fetched. `her` is the
   * member talked to (her cid herCid), `you` the player; you're in it where its cues or voices name you.
   */
  begin(talk: CampusTalk, herCid: number, her: CampusMember | null, you: CampusMember | null) {
    this.end();
    const cast = new Map<number, CampusMember>();
    if (her) cast.set(herCid, her);
    if (you) cast.set(you.cid, you);
    this.talk = new Stage(talk, herCid, cast, this.tears);
    this.tears.begin(cast, talk.lines.map((l) => l[4]));
    prefetchVoices(talk);
  }

  /**
   * A story quest's scene starts (quests/sceneStage.ts, M8): its whole cast by cid. On the story's own set (`onSet`) every
   * motion plays, seated ones too (the set's chairs are where the story has them); placed where the story has a 2D
   * picture, only standing ones, as in a talk (standing.ts). A voiced line without a speaker flaps no one's mouth (no
   * fallback "her": the story names none); the voices are fetched as a talk's.
   */
  beginScene(talk: CampusTalk, cast: Map<number, CampusMember>, onSet: boolean) {
    this.end();
    this.talk = new Stage(talk, 0, cast, this.tears, onSet);
    this.tears.begin(cast, talk.lines.map((l) => l[4]));
    prefetchVoices(talk);
  }

  /** A line is shown (call it from the tap or key that shows it, so a phone lets its voice start). */
  line(index: number) {
    this.talk?.showLine(index, 0);
  }

  /** A frame, before the members' (their faces update after the flap is asked for, as StageCanvas orders it). */
  update(dt: number) {
    this.talk?.update(dt);
    for (const s of this.chats.values()) s.update(dt);
  }

  /** The talk's over: its voice stops, everyone goes back to standing and her live face. */
  end() {
    if (!this.talk) return;
    // (the tears first, while her face is still the talk's: they let go of it)
    this.tears.end();
    this.talk.end();
    this.talk = null;
  }

  /** A frame after the members are posed and before the picture: the tears follow her face, their particles for `camera`. */
  afterMembers(dt: number) {
    this.tears.update(dt);
  }

  draw(camera: THREE.Camera) {
    this.tears.draw(camera);
    // (the heard chat's voice from where you see it)
    for (const s of this.chats.values()) {
      if (s.volume <= 0) continue;
      listenFrom(camera);
      break;
    }
  }

  // ------------------------------------------------------------------ the members' own chats (#127)

  /** Whether a chat is staged, and those that are. */
  staged(key: K): boolean {
    return this.chats.has(key);
  }
  stagedChats(): K[] {
    return [...this.chats.keys()];
  }

  /**
   * A chat between `a` and `b` (`b`'s the cid a line without a speaker is said by) staged from line `line`, `clock` s
   * into it: its motions start loading and both faces go to the story's.
   */
  beginChat(key: K, a: CampusMember, b: CampusMember, talk: CampusTalk, line: number, clock: number) {
    if (line < 0 || line >= talk.lines.length) return;
    this.endChat(key);
    const stage = new Stage(talk, b.cid, new Map([[a.cid, a], [b.cid, b]]), null);
    this.chats.set(key, stage);
    stage.showLine(line, clock);
    console.info(`[campus] staging ${a.cid} and ${b.cid}'s chat from line ${line + 1} of ${talk.lines.length}, ${clock.toFixed(1)} s in`);
  }

  /** A staged chat's line `line` (a new one is shown) and its clock (s since it was shown); a held one goes on. */
  chatAt(key: K, line: number, clock: number) {
    const s = this.chats.get(key);
    if (!s) return;
    s.held = false;
    if (line !== s.line && line >= 0 && line < s.talk.lines.length) s.showLine(line, clock);
    s.lineClock = clock;
  }

  /** The campus's clock stops (a list, a show, a minigame): the chats wait where they are, their voices stopped. */
  holdChats() {
    for (const s of this.chats.values()) s.hold();
  }

  /** Whether a staged chat's clock should wait: its line's motions or (heard) voice still loading, for at most CHAT_HOLD_LIMIT_S. */
  chatHolding(key: K): boolean {
    return this.chats.get(key)?.holding ?? false;
  }

  /** The one chat heard (null: none) at `volume` (0–1); the others silent. */
  hearChat(key: K | null, volume: number) {
    for (const [k, s] of this.chats) {
      s.volume = k === key ? Math.min(1, Math.max(0, volume)) : 0;
      // (a chat's voices load once it's heard: those no one hears aren't decoded)
      if (s.volume > 0) s.loadVoices();
    }
  }

  /** A staged chat over (or out of the near level of detail): both back to standing and their live faces. */
  endChat(key: K) {
    const s = this.chats.get(key);
    if (!s) return;
    this.chats.delete(key);
    s.end();
  }

  /** The page is going: the talk and every chat over, the tears' meshes freed. */
  dispose() {
    this.end();
    for (const k of [...this.chats.keys()]) this.endChat(k);
    this.tears.dispose();
  }
}

/** A talk's voices, so the lines after the first start as they're shown (decoded where AudioMixer plays decoded clips). */
function prefetchVoices(talk: CampusTalk) {
  const urls = new Set(talk.lines.flatMap((l) => voicePart(l)?.[0] ?? []).map(voiceUrl));
  for (const url of urls) {
    if (!AudioMixer.prefetchClip(url)) {
      void fetch(url, { cache: "force-cache" })
        .then((r) => r.arrayBuffer())
        .catch(() => {});
    }
  }
}

/**
 * One talk or chat being played (TalkStaging.Stage): who's in it, what each is in, its line, clock and voice. A talk with
 * you (`tears` given) keeps its own clock and plays its voice on AudioMixer; a chat's clock is the living campus's
 * (lineClock, set each frame) and its voice its own (chatVoice.ts), heard at `volume`.
 */
class Stage {
  readonly talk: CampusTalk;
  private readonly chat: boolean;
  private readonly herCid: number;
  private readonly cast: Map<number, CampusMember>;
  private readonly tears: TalkTears | null;
  /** Whether the next line shown is the talk's first (a jump: its blush and tears at once). */
  private firstLine = true;
  private ended = false;
  /** The motion each of the cast is in (or waiting for), the latest asked for (a load that comes in after another's ask is dropped), those still loading, and the expression she was last given. */
  private motionOf = new Map<CampusMember, string>();
  private asked = new Map<CampusMember, number>();
  private waiting = new Set<CampusMember>();
  private emotionOf = new Map<CampusMember, { e: string; sec: number }>();
  /** The line's timed commands still to run, and the voiceless flaps it started (until when). */
  private timed: { at: number; cid: number; ev: CampusEvent }[] = [];
  private forced = new Map<CampusMember, number>();
  /** The line shown (-1 before the first) and how long since (s). */
  line = -1;
  lineClock = 0;
  /** The voiced line's speaker (null: no voice on, or she isn't on the walk). */
  private speaker: CampusMember | null = null;
  /** A chat's: how long its clock has been held on this line (s), and whether the line has begun (its loads in, or given up on). */
  private heldFor = 0;
  private begun = false;
  /** A chat's voices by id once asked for (null: didn't load), its line's part, how far into it (s) and its source. */
  private voicesAsked = false;
  private voices = new Map<string, AudioBuffer | null>();
  private voice: VoicePart | null = null;
  private voiceClock = 0;
  private voicePlaying = false;
  private source: ChatVoice | null = null;
  /** How loud a chat is heard (0: not), and whether its clock is stopped (holdChats: until the next chatAt). */
  volume = 0;
  held = false;

  /** Whether a story motion plays: every one in a quest's scene, on its own set; else only standing ones (standing.ts). */
  private readonly plays: (id: string) => boolean;

  constructor(talk: CampusTalk, herCid: number, cast: Map<number, CampusMember>, tears: TalkTears | null, allMotions = false) {
    this.plays = allMotions ? () => true : standing;
    this.talk = talk;
    this.herCid = herCid;
    this.cast = cast;
    this.tears = tears;
    this.chat = tears === null;
    void loadStandingRule(); // (in already, unless it failed as the walk came up)
    const cued = new Set<number>();
    for (const line of talk.lines) {
      for (const [k, cue] of Object.entries(line[4] ?? {})) {
        const m = cast.get(Number(k));
        if (!m) continue;
        cued.add(Number(k));
        for (const id of [cue.m, ...(cue.ev ?? []).map((e) => (e[1] === "m" ? e[2] : undefined))]) if (id && this.plays(id)) void m.talkMotion(id);
      }
    }
    // (and whoever speaks a voiced line, cued or not: an off-screen voice in the story)
    for (const line of talk.lines) if (line[5]) cued.add(line[3] ?? herCid);
    for (const cid of cued) {
      const m = cast.get(cid);
      if (!m) continue;
      void loadEmotionData(cid).then((data) => {
        if (this.ended || !data) return;
        const face = m.startStoryFace(data);
        // (the line's expression, asked for while the face loaded)
        const e = this.emotionOf.get(m);
        if (face && e) face.play(e.e, true, e.sec);
        this.tears?.link(m);
      });
    }
  }

  /**
   * Whether a chat's clock waits, at its line's start, for the line's motions and (heard) its voice to load; once it has
   * begun, a command's motion still loading doesn't hold it (the voice is under way).
   */
  get holding(): boolean {
    if (!this.chat || this.begun || this.heldFor >= CHAT_HOLD_LIMIT_S) return false;
    return this.waiting.size > 0 || (this.voicesAsked && !!this.voice && !this.voicePlaying && !this.voices.has(this.voice[0]));
  }

  /** A chat's voices start loading (once); one that comes in after the chat has ended is let go. */
  loadVoices() {
    if (this.voicesAsked || this.ended) return;
    this.voicesAsked = true;
    for (const id of new Set(this.talk.lines.flatMap((l) => voicePart(l)?.[0] ?? []))) {
      void loadVoiceClip(id).then((clip) => {
        if (!this.ended) this.voices.set(id, clip);
      });
    }
  }

  /** Line `index` shown, `into` s ago (a chat staged partway through it; 0 as it's shown). */
  showLine(index: number, into: number) {
    const line = this.talk.lines[index];
    if (!line) return;
    this.line = index;
    this.heldFor = 0;
    this.begun = false;
    // (a [キャラ口パク開始] still running stops with its line: CharaLipCommand.DoSkip)
    this.closeForced();
    this.timed = [];
    this.lineClock = into;
    const voice = voicePart(line);
    this.speaker = voice ? (this.cast.get(line[3] ?? this.herCid) ?? null) : null;
    if (this.chat) {
      this.stopChatVoice();
      this.voice = voice;
    } else if (voice) AudioMixer.playVoice(voiceUrl(voice[0]), { startSec: voice[1], endSec: voice[2] });
    else AudioMixer.stopVoice();
    const jump = this.firstLine;
    this.firstLine = false;
    // (how far into the line: a chat picked up partway seeks to there)
    const late = into > LATE_S ? into : 0;
    for (const [k, cue] of Object.entries(line[4] ?? {})) {
      const cid = Number(k);
      const m = this.cast.get(cid);
      if (!m) continue;
      if (cue.m && this.plays(cue.m)) {
        const state = playTypeToState(cue.p ?? 2);
        const breathing = cue.b ?? DEFAULT_BREATHING_WEIGHT;
        if (cue.s) {
          const cut = cue.n !== undefined;
          this.play(m, cue.m, { state, blend: !cut, normalizedTime: cue.n, breathing, elapsedSec: !cut && late ? late : undefined });
        }
        // one under way: where the game's skip seeks it, else (not known) its @l
        else if (this.motionOf.get(m) !== cue.m)
          this.play(m, cue.m, cue.t !== undefined ? { state, blend: true, elapsedSec: cue.t + into, breathing } : { state: "loop", blend: true, breathing });
      }
      if (cue.e) this.express(m, cue.e, cue.et ?? -1);
      // (only for one the line shows: a hidden one's cue has only her commands, and her blush and tears stay)
      if (this.tears && (cue.m || cue.e || cue.bl || cue.tr)) this.tears.line(m, cue, jump);
      for (const ev of cue.ev ?? []) this.timed.push({ at: ev[0], cid, ev });
    }
    this.timed.sort((a, b) => a.at - b.at);
    // (a chat's voice once its motions are asked for: it waits with the clock while they load)
    if (this.chat) this.startChatVoice();
  }

  /** A chat's clock stops: its voice too, to start again from where the clock is when it goes on. */
  hold() {
    if (this.held) return;
    this.held = true;
    this.source?.stop();
    this.voicePlaying = false;
  }

  update(dt: number) {
    if (this.held) return;
    if (this.holding) this.heldFor += dt;
    else this.begun = true;
    if (this.chat) this.updateChatVoice(dt);
    else {
      const face = this.speaker?.storyFace;
      if (face && AudioMixer.getLipSync().level > VOICE_AUDIBLE_LEVEL) {
        if (!face.canFlap) face.takeLipOfTarget(); // (an off-screen voice in the story: composed)
        face.voiceActive();
      }
      // (a chat's clock is the living campus's, set each frame: chatAt)
      this.lineClock += dt;
    }
    while (this.timed.length && this.timed[0].at <= this.lineClock) {
      const { at, cid, ev } = this.timed.shift()!;
      const m = this.cast.get(cid);
      if (!m) continue;
      // (how long ago it ran: a chat staged partway through its line runs what it missed at once, from there)
      const late = this.chat ? this.lineClock - at : 0;
      if (ev[1] === "m") {
        const [, , id, playType, immediate, nt, breathing] = ev;
        if (!this.plays(id)) continue;
        this.play(m, id, {
          state: playTypeToState(playType),
          blend: !immediate,
          normalizedTime: immediate ? (nt ?? 0) : undefined,
          elapsedSec: !immediate && late > LATE_S ? late : undefined,
          breathing: breathing ?? DEFAULT_BREATHING_WEIGHT,
        });
      } else if (ev[1] === "e") this.express(m, ev[2], ev[3]);
      else if (ev[1] === "l") {
        if (ev[2] <= late) continue;
        m.storyFace?.playABLip(ev[2] - late, ev[3]);
        this.forced.set(m, at + ev[2]);
      } else if (ev[1] === "bl") this.tears?.blush(m, ev[2], ev[3]);
      else if (ev[1] === "tr") this.tears?.command(m, ev[2], ev[3]);
    }
  }

  /** It's over: its voice stops, everyone goes back to standing and her live face. */
  end() {
    if (this.ended) return;
    this.ended = true;
    if (this.chat) {
      this.stopChatVoice();
      this.source?.dispose();
      this.voices.clear();
    } else AudioMixer.stopVoice();
    this.closeForced();
    for (const m of this.cast.values()) {
      m.endAct();
      m.endStoryFace();
    }
    this.speaker = null;
    this.timed = [];
  }

  /** A chat's line's voice from where its clock is, once its clip is in (and not while the clock waits for its motions). */
  private startChatVoice() {
    const v = this.voice;
    if (!v || this.voicePlaying || this.holding) return;
    const clip = this.voices.get(v[0]);
    if (!clip) return;
    const into = this.lineClock;
    const end = v[2] !== null ? Math.min(v[2], clip.duration) : clip.duration;
    if (v[1] + into >= end) {
      this.voice = null;
      return;
    }
    (this.source ??= new ChatVoice()).play(clip, v[1] + into, end);
    this.voiceClock = into;
    this.voicePlaying = true;
    this.placeVoice();
  }

  private stopChatVoice() {
    this.source?.stop();
    this.voicePlaying = false;
    this.voice = null;
  }

  /**
   * A chat's voice on its own clock (the game's time, which a recording fixes): at its speaker, as loud as it's heard;
   * her mouth flaps while it's audible and heard; it stops at its part's end.
   */
  private updateChatVoice(dt: number) {
    const v = this.voice;
    if (!v) return;
    if (!this.voicePlaying) return this.startChatVoice();
    this.voiceClock += dt;
    const clip = this.voices.get(v[0])!;
    const at = v[1] + this.voiceClock;
    if (at >= (v[2] !== null ? Math.min(v[2], clip.duration) : clip.duration)) return this.stopChatVoice();
    this.source!.volume = this.volume;
    this.placeVoice();
    const face = this.speaker?.storyFace;
    if (face && this.volume > 0 && voiceLevel(clip, at) > VOICE_AUDIBLE_LEVEL) {
      if (!face.canFlap) face.takeLipOfTarget(); // (an off-screen voice in the story: composed)
      face.voiceActive();
    }
  }

  /** The voice where its speaker's head is. */
  private placeVoice() {
    const m = this.speaker;
    if (m) this.source?.place(m.position.x, m.position.y + m.headHeight(), m.position.z);
  }

  private closeForced() {
    for (const [m, until] of this.forced) if (this.lineClock < until) m.storyFace?.closeABLip();
    this.forced.clear();
  }

  private express(m: CampusMember, emotion: string, sec: number) {
    if (this.emotionOf.get(m)?.e === emotion) return;
    this.emotionOf.set(m, { e: emotion, sec });
    this.tears?.expressed(m, emotion);
    m.storyFace?.play(emotion, true, sec);
  }

  private play(m: CampusMember, id: string, start: StoryMotionStart) {
    this.motionOf.set(m, id);
    const ask = (this.asked.get(m) ?? 0) + 1;
    this.asked.set(m, ask);
    this.waiting.add(m);
    void m.talkMotion(id).then((clips) => {
      if (this.ended || this.asked.get(m) !== ask) return;
      this.waiting.delete(m);
      if (clips) m.act(clips, id, start);
    });
  }
}
