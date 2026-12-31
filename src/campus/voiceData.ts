/**
 * What the campus walk reads of a story voice without playing it (chatVoice.ts; no DOM here, `chatVoice.test.mjs`): its
 * length from its WebM header, and the reader's level of its decoded samples at a time.
 */

import type { CampusLine } from "./npcs";

/** A line's voice: its clip, and the part of it the line has (from, to; to null: the clip's end). */
export type VoicePart = [string, number, number | null];
export const voicePart = (line: CampusLine | undefined): VoicePart | null => {
  const v = line?.[5];
  return !v ? null : typeof v === "string" ? [v, 0, null] : v;
};

/** The reader's analyser window (AudioMixer's fftSize), in samples. */
export const LEVEL_WINDOW = 1024;
/** The reader's loudness gate for the flap (StageCanvas VOICE_AUDIBLE_LEVEL). */
export const VOICE_AUDIBLE_LEVEL = 0.08;

/** Reads an EBML variable-length integer at `at`: its value (the length marker kept for an id) and its byte count. */
function vint(b: Uint8Array, at: number, keepMarker: boolean): [number, number] | null {
  const first = b[at];
  if (first === undefined || first === 0) return null;
  let n = 1;
  while (n <= 8 && !(first & (0x80 >> (n - 1)))) n++;
  if (at + n > b.length) return null;
  let v = keepMarker ? first : first & (0xff >> n);
  let allOnes = v === (0xff >> n);
  for (let i = 1; i < n; i++) {
    v = v * 256 + b[at + i];
    if (b[at + i] !== 0xff) allOnes = false;
  }
  // (a size of all ones is "unknown": a live stream's segment)
  return [!keepMarker && allOnes ? -1 : v, n];
}

const SEGMENT = 0x18538067, INFO = 0x1549a966, TIMECODE_SCALE = 0x2ad7b1, DURATION = 0x4489, CLUSTER = 0x1f43b675;

/**
 * A WebM's length (s) from its first bytes: the Segment's Info, its Duration (a float in timecode units) by its
 * TimecodeScale (ns, 1,000,000 where it's absent). -1 where they aren't there (ffmpeg writes Info within the first 300
 * bytes of the story's voices).
 */
export function webmSeconds(b: Uint8Array): number {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let scale = 1e6, duration = -1;
  // (into the Segment and its Info; past everything else at their level, stopping at the first Cluster)
  let at = 0, end = b.length;
  while (at < end) {
    const id = vint(b, at, true);
    if (!id) break;
    const size = vint(b, at + id[1], false);
    if (!size) break;
    const body = at + id[1] + size[1];
    if (id[0] === SEGMENT || id[0] === INFO) {
      if (id[0] === INFO && size[0] >= 0) end = Math.min(end, body + size[0]);
      at = body;
      continue;
    }
    if (id[0] === CLUSTER || size[0] < 0 || body + size[0] > b.length) break;
    if (id[0] === TIMECODE_SCALE) {
      let v = 0;
      for (let i = 0; i < size[0]; i++) v = v * 256 + b[body + i];
      if (v > 0) scale = v;
    } else if (id[0] === DURATION) {
      if (size[0] === 8) duration = view.getFloat64(body);
      else if (size[0] === 4) duration = view.getFloat32(body);
    }
    at = body + size[0];
  }
  return duration >= 0 ? (duration * scale) / 1e9 : -1;
}

/** What the gate reads of a decoded clip (an AudioBuffer). */
export interface Samples {
  readonly sampleRate: number;
  readonly length: number;
  readonly numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

/** The reader's level (0–1) of a clip `seconds` into it: its last LEVEL_WINDOW samples' RMS, mixed to mono (0 before or past it). */
export function voiceLevel(clip: Samples, seconds: number): number {
  const end = Math.floor(seconds * clip.sampleRate);
  if (end <= 0 || end > clip.length) return 0;
  const start = Math.max(0, end - LEVEL_WINDOW), ch = clip.numberOfChannels;
  const data = Array.from({ length: ch }, (_, c) => clip.getChannelData(c));
  let sum = 0;
  for (let i = start; i < end; i++) {
    let s = 0;
    for (let c = 0; c < ch; c++) s += data[c][i];
    s /= ch;
    sum += s * s;
  }
  // (the analyser's window is always full: samples before the clip's start are silence)
  const rms = Math.sqrt(sum / LEVEL_WINDOW);
  return Math.min(1, Math.max(0, (20 * Math.log10(rms + 1e-8) + 48) / 30));
}
