// The chats' voices read without playing them (voiceData.ts): a WebM's length from its header, the reader's level:
//   node --experimental-strip-types --test src/campus/chatVoice.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { LEVEL_WINDOW, VOICE_AUDIBLE_LEVEL, voiceLevel, webmSeconds } from "./voiceData.ts";

/** An EBML element: its id's bytes (marker kept), a size as a 1-byte vint (or the 8-byte "unknown"), its body. */
const el = (id, body, unknown = false) => [...id, ...(unknown ? [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff] : [0x80 | body.length]), ...body];
const f64 = (v) => [...new Uint8Array(new Float64Array([v]).buffer)].reverse();
const f32 = (v) => [...new Uint8Array(new Float32Array([v]).buffer)].reverse();

/** A voice's head as ffmpeg writes the story's: the EBML header, a Segment of unknown size, a SeekHead and a Void, then Info. */
function head(info) {
  const ebml = el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], [...Buffer.from("webm")]));
  const seek = el([0x11, 0x4d, 0x9b, 0x74], [0x4d, 0xbb, 0x80]);
  const avoid = el([0xec], new Array(20).fill(0));
  const tracks = el([0x16, 0x54, 0xae, 0x6b], [0xae, 0x80]);
  const cluster = el([0x1f, 0x43, 0xb6, 0x75], [0xe7, 0x81, 0x00]);
  const segment = el([0x18, 0x53, 0x80, 0x67], [...seek, ...avoid, ...el([0x15, 0x49, 0xa9, 0x66], info), ...tracks, ...cluster], true);
  return new Uint8Array([...ebml, ...segment]);
}

test("a WebM's length from its Info: Duration by TimecodeScale", () => {
  const app = el([0x4d, 0x80], [...Buffer.from("Lavf63.16.100")]);
  // 951 ms at the default 1 ms scale, written out (as the story's voices have it)
  assert.equal(webmSeconds(head([...el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]), ...app, ...el([0x44, 0x89], f64(951))])), 0.951);
  // a float32 Duration, the scale left out
  assert.ok(Math.abs(webmSeconds(head([...app, ...el([0x44, 0x89], f32(2500))])) - 2.5) < 1e-6);
  // a 1 µs scale
  assert.equal(webmSeconds(head([...el([0x2a, 0xd7, 0xb1], [0x03, 0xe8]), ...el([0x44, 0x89], f64(1.5e6))])), 1.5);
  // none: -1; and cut short before it
  assert.equal(webmSeconds(head([...app])), -1);
  assert.equal(webmSeconds(head([...el([0x44, 0x89], f64(951))]).subarray(0, 40)), -1);
  assert.equal(webmSeconds(new Uint8Array(0)), -1);
});

/** A mono clip at 48 kHz: silence, then a tone at `amp` from `from` s for `dur` s. */
function clip(amp, from, dur, seconds = 2) {
  const rate = 48000, data = new Float32Array(rate * seconds);
  for (let i = Math.floor(from * rate); i < (from + dur) * rate; i++) data[i] = amp * Math.sin(i / 7);
  return { sampleRate: rate, length: data.length, numberOfChannels: 1, getChannelData: () => data };
}

test("the reader's level: the RMS of the last 1024 samples, (dB + 48) / 30", () => {
  const c = clip(0.5, 0.5, 0.5);
  assert.equal(voiceLevel(c, 0.25), 0, "silence");
  // a sine at 0.5 is an RMS of 0.354: −9 dB, so 1 (clamped)
  assert.equal(voiceLevel(c, 0.75), 1);
  assert.ok(voiceLevel(c, 0.75) > VOICE_AUDIBLE_LEVEL);
  // quiet (0.005 is −49 dB RMS): under the gate
  assert.ok(voiceLevel(clip(0.005, 0, 2), 1) < VOICE_AUDIBLE_LEVEL);
  // half a window in: the window's other half is silence
  const at = 0.5 + LEVEL_WINDOW / 2 / 48000;
  const rms = Math.sqrt(0.125 / 2);
  assert.ok(Math.abs(voiceLevel(c, at) - Math.min(1, (20 * Math.log10(rms) + 48) / 30)) < 0.01);
  assert.equal(voiceLevel(c, 0), 0, "before its start");
  assert.equal(voiceLevel(c, 3), 0, "past its end");
});
