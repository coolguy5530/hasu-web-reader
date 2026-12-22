import type * as THREE from "three";
import { assetUrl } from "../remoteAssets";

/**
 * The character viewer's voice lines: a member's story lines with their voices (public/data/story_lines/<cid>.json,
 * scripts/make_story_lines.py: every line she speaks alone in the story, its English where the reader has one, its
 * clip in story/voice/), played with her mouth moving as the story reader moves it.
 *
 * The mouth: story mode's lip-sync is an A/B flap (`Tecotec.EmotionHandler.PlayABLip`, docs/story-reader.md
 * "Expressions, blinking, lip-sync"; storyEmotion.ts): while the voice is audible, every `LipInterval` (0.125 s) the
 * `LipVowel` blend shape (`Face_.Mouth_A` for most) is set to a random entry of `LipWeights` (never the same one twice
 * running) over the expression's mouth, and 0.2 s after the last flap it goes back. Her `Base` LipABData from her
 * `3d/emotions/emotion_<name>.json` (the story's other mouths go with story expressions, which the viewer's face
 * doesn't use). "Audible" is the reader's own gate: the voice's RMS over an AnalyserNode above 0.08
 * (StageCanvas VOICE_AUDIBLE_LEVEL; the game asks CRI's analyser, which the web has no copy of).
 */

/** A line: its part (an index into parts), Japanese, English, and voice (id less `vo_adv_`, and its stretch). */
export type VoiceLine = [part: number, ja: string, en: string | null, voice?: string, from?: number, to?: number];

export const voiceUrl = (voice: string) => assetUrl(`/assets/story/voice/vo_adv_${voice}.webm`);

/** The reader's loudness gate for the flap (StageCanvas VOICE_AUDIBLE_LEVEL). */
const AUDIBLE = 0.08;
/** How long after the last flap the mouth goes back (Tecotec SECONDS_TO_END_LIP_SYNC). */
const LIP_END_S = 0.2;

interface LipAB {
  shape: string;
  weights: number[];
  interval: number;
}

/** The emotion data's file name for a character (StageCanvas's emotionDataUrl names, 3d/emotions/). */
const EMOTION_NAME: Record<number, string> = {
  1021: "kozue", 1022: "tuzuri", 1023: "megumi", 1031: "kaho", 1032: "sayaka", 1033: "rurino",
  1041: "ginko", 1042: "kosuzu", 1043: "hime", 1051: "izumi", 1052: "ceras", 1053: "maika", 1054: "aoi",
};

const lipCache = new Map<number, Promise<LipAB | null>>();
function loadLip(cid: number): Promise<LipAB | null> {
  let p = lipCache.get(cid);
  if (!p) {
    const name = EMOTION_NAME[cid];
    p = !name
      ? Promise.resolve(null)
      : fetch(assetUrl(`/assets/3d/emotions/emotion_${name}.json`))
          .then((r) => (r.ok ? r.json() : null))
          .then((d: { LipABData?: { Name: string; LipVowel: { Name: string }; LipWeights: number[]; LipInterval: number }[] } | null) => {
            const ab = d?.LipABData?.find((x) => x.Name === "Base") ?? d?.LipABData?.[0];
            return ab && ab.LipWeights.length ? { shape: ab.LipVowel.Name, weights: ab.LipWeights, interval: ab.LipInterval } : null;
          })
          .catch(() => null);
    lipCache.set(cid, p);
  }
  return p;
}

/** Her mouth while a voice plays: the A/B flap, set over the face the viewer drew this frame (apply). */
export class VoiceLip {
  private elapsed = Infinity;
  private since = Infinity;
  private last = -1;
  private weight = 0;

  constructor(private ab: LipAB, private level: () => number) {}

  /** A frame: flap while she's audible (every interval a new weight), shut 0.2 s after the last flap. */
  update(dt: number) {
    this.elapsed += dt;
    this.since += dt;
    if (this.level() > AUDIBLE && this.elapsed >= this.ab.interval) {
      this.elapsed = 0;
      let i = this.last;
      if (this.ab.weights.length > 1) while (i === this.last) i = Math.floor(Math.random() * this.ab.weights.length);
      this.last = i;
      this.weight = this.ab.weights[i];
      this.since = 0;
    }
    if (this.since >= LIP_END_S) this.weight = 0;
  }

  get moving(): boolean {
    return this.since < LIP_END_S;
  }

  /** Sets the flap's shape on her face (after FaceRig.apply drew the expression). */
  apply(model: THREE.Object3D) {
    if (!this.moving) return;
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      const i = m.morphTargetDictionary?.[this.ab.shape];
      if (i !== undefined && m.morphTargetInfluences) m.morphTargetInfluences[i] = this.weight / 100;
    });
  }
}

/** Plays one voice line at a time (Web Audio, as the story reader decodes its voices), with its loudness for the lip. */
export class VoicePlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private buffers = new Map<string, Promise<AudioBuffer>>();
  private samples: Float32Array | null = null;
  private token = 0;
  /** The line playing (its voice and stretch), and what's called when it ends or fails. */
  onEnd: (() => void) | null = null;

  private context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.connect(this.ctx.destination);
      this.samples = new Float32Array(this.analyser.fftSize);
    }
    return this.ctx;
  }

  /** The playing voice's loudness now (RMS), 0 when none plays. */
  level = (): number => {
    if (!this.source || !this.analyser || !this.samples) return 0;
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const v of this.samples) sum += v * v;
    return Math.sqrt(sum / this.samples.length);
  };

  /** Plays a line's voice (stopping the last); resolves false where it couldn't (the clip didn't load or decode). */
  async play(voice: string, from?: number, to?: number): Promise<boolean> {
    const ctx = this.context();
    void ctx.resume(); // (inside the tap: a phone's browser starts sound only then)
    this.stop();
    const token = ++this.token;
    const url = voiceUrl(voice);
    let p = this.buffers.get(url);
    if (!p) {
      p = fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.arrayBuffer();
        })
        .then((data) => ctx.decodeAudioData(data));
      p.catch(() => this.buffers.delete(url));
      this.buffers.set(url, p);
      // a few kept for playing again (each line's clip is about 20-100 KB decoded per second)
      for (const k of [...this.buffers.keys()].slice(0, Math.max(0, this.buffers.size - 12))) this.buffers.delete(k);
    }
    let buffer: AudioBuffer;
    try {
      buffer = await p;
    } catch {
      if (token === this.token) this.onEnd?.();
      return false;
    }
    if (token !== this.token) return true; // another line was asked for meanwhile
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.analyser!);
    const start = Math.max(0, from ?? 0);
    const end = to !== undefined && to > start ? Math.min(to, buffer.duration) : buffer.duration;
    src.onended = () => {
      if (this.source !== src) return;
      this.source = null;
      this.onEnd?.();
    };
    this.source = src;
    src.start(0, start, end - start);
    return true;
  }

  get playing(): boolean {
    return !!this.source;
  }

  stop() {
    this.token++;
    const s = this.source;
    this.source = null;
    if (s) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        // not started
      }
      s.disconnect();
    }
  }

  dispose() {
    this.stop();
    void this.ctx?.close();
    this.ctx = null;
  }
}

/** Her mouth for a player: null where her emotion data has no A/B flap (or doesn't load). */
export async function voiceLip(cid: number, player: VoicePlayer): Promise<VoiceLip | null> {
  const ab = await loadLip(cid);
  return ab ? new VoiceLip(ab, player.level) : null;
}
