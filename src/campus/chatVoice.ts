import { AudioMixer } from "../AudioMixerSingleton";
import { assetUrl } from "../remoteAssets";
import type * as THREE from "three";
import type { CampusLine } from "./npcs";
import { voicePart, webmSeconds } from "./voiceData";

/**
 * The members' chats' voices (the Unity walk's CampusVoice and TalkStaging's chat sources, #127): a voice's length read
 * from its file without decoding it (the chats pace their lines by it, living.ts lineSeconds), and the heard chat's voice
 * played at its speaker, at a loudness the living campus gives (no roll-off of its own), into the mixer's voice gain (the
 * user's volume and mute). Whether it's audible is read from the decoded clip at the line's own clock, as the reader's
 * analyser hears its voice (AudioMixer.getLipSync: the RMS of the last 1024 samples as (dB + 48) / 30): the flap follows
 * the chat's time, not the sound card's.
 */

export const voiceUrl = (id: string) => assetUrl(`/assets/story/voice/${id}.webm`);

/** A voice that didn't fetch is tried again this long after (ms). */
const RETRY_MS = 20000;

// ------------------------------------------------------------------ lengths

const lengths = new Map<string, number | "loading">();

/** A voice's length (s), or -1 where it isn't known (not fetched yet, or without a length in it). */
export function voiceSeconds(id: string): number {
  const s = lengths.get(id);
  return typeof s === "number" ? s : -1;
}

/** The first bytes of a voice, where its length is (a server that ignores the range sends it all: its head is read). */
const HEAD_BYTES = 4096;

/** Fetch a voice's head for its length, if it isn't in or coming. */
export function wantVoiceSeconds(id: string) {
  if (lengths.has(id)) return;
  lengths.set(id, "loading");
  void fetch(voiceUrl(id), { headers: { Range: `bytes=0-${HEAD_BYTES - 1}` } })
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.arrayBuffer();
    })
    .then(
      (buf) => {
        // (a clip decoded meanwhile has said already)
        if (voiceSeconds(id) < 0) lengths.set(id, webmSeconds(new Uint8Array(buf, 0, Math.min(buf.byteLength, HEAD_BYTES))));
      },
      // (a fetch that failed on a patchy link: tried again when next wanted, a little later)
      () => {
        lengths.set(id, -1);
        setTimeout(() => lengths.get(id) === -1 && lengths.delete(id), RETRY_MS);
      },
    );
}

/** Fetch a talk's voices for their lengths (a chat as it starts: CampusVoice.Seconds reads each line's as it comes). */
export function wantTalkVoices(talk: { lines: CampusLine[] }) {
  for (const l of talk.lines) {
    const v = voicePart(l);
    if (v) wantVoiceSeconds(v[0]);
  }
}

// ------------------------------------------------------------------ playing

/** A voice decoded on the mixer's context (null: no Web Audio, or it didn't fetch or decode). */
export async function loadVoiceClip(id: string): Promise<AudioBuffer | null> {
  const bus = AudioMixer.voiceBus();
  if (!bus) return null;
  try {
    const r = await fetch(voiceUrl(id), { cache: "force-cache" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const clip = await bus.ctx.decodeAudioData(await r.arrayBuffer());
    // (its length for the chat's pace, where its head didn't give one)
    if (voiceSeconds(id) < 0) lengths.set(id, clip.duration);
    return clip;
  } catch (e) {
    console.warn(`[campus] the chat voice ${id} didn't load:`, e);
    return null;
  }
}

/** One chat's voice: where its speaker is, as loud as it's heard. */
export class ChatVoice {
  private gain: GainNode | null = null;
  private panner: PannerNode | null = null;
  private node: AudioBufferSourceNode | null = null;

  /** Play `clip` from `from` to `to` s (in the clip). */
  play(clip: AudioBuffer, from: number, to: number) {
    this.stop();
    const bus = AudioMixer.voiceBus();
    if (!bus) return;
    if (!this.gain || !this.panner) {
      this.gain = bus.ctx.createGain();
      this.gain.gain.value = 0;
      // (placed in the scene for its direction; its loudness is the living campus's, so no roll-off of its own)
      this.panner = new PannerNode(bus.ctx, { panningModel: "equalpower", distanceModel: "linear", rolloffFactor: 0 });
      this.gain.connect(this.panner).connect(bus.input);
    }
    const node = bus.ctx.createBufferSource();
    node.buffer = clip;
    node.connect(this.gain);
    node.start(0, from, Math.max(0, to - from));
    this.node = node;
  }

  stop() {
    if (!this.node) return;
    try {
      this.node.stop();
    } catch {
      // (already ended)
    }
    this.node.disconnect();
    this.node = null;
  }

  set volume(v: number) {
    if (this.gain) this.gain.gain.value = v;
  }

  place(x: number, y: number, z: number) {
    const p = this.panner;
    if (!p) return;
    p.positionX.value = x;
    p.positionY.value = y;
    p.positionZ.value = z;
  }

  dispose() {
    this.stop();
    this.gain?.disconnect();
    this.panner?.disconnect();
    this.gain = this.panner = null;
  }
}

/** The chats' voices heard from the camera. */
export function listenFrom(camera: THREE.Camera) {
  const bus = AudioMixer.voiceBus();
  if (!bus) return;
  const l = bus.ctx.listener, e = camera.matrixWorld.elements;
  if (l.positionX) {
    l.positionX.value = e[12];
    l.positionY.value = e[13];
    l.positionZ.value = e[14];
    // (the camera looks down its -z, its up its +y)
    l.forwardX.value = -e[8];
    l.forwardY.value = -e[9];
    l.forwardZ.value = -e[10];
    l.upX.value = e[4];
    l.upY.value = e[5];
    l.upZ.value = e[6];
  } else {
    // (a browser without the listener's AudioParams: its older setters)
    l.setPosition(e[12], e[13], e[14]);
    l.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6]);
  }
}
