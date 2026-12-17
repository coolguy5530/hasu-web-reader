/**
 * The story's DSP bus snapshots: `[スナップショット設定 bathroom|smallhall|largehall]` / `[スナップショット解除]`.
 *
 * In the game these call CriAtomEx.ApplyDspBusSnapshot(name, 0 ms) (BusSnapshotCommand.DoExecute, 5.1.0 RVA
 * 0x412FD4C -> StorySoundManager.SetSnapshot 0x416473C -> SoundManager.SetBusSnapshot 0x418E83C). The snapshots
 * in the game's ACF (School_Sound.acf, exported to busSnapshots.json by scripts/export_bus_snapshots.py) only
 * change bus-link levels: the voice bus (VO_Design_Common) and the story SE buses send to a reverb bus, which
 * returns at a set level. BGM never gets reverb. The switch is instant (0 ms fade), sends and returns both.
 *
 * The reverb buses run CRI's own DSPs (CRIWARE/Reverb, CRIWARE/I3DL2Reverb), whose code isn't portable here; each
 * is played as a ConvolverNode with an impulse response synthesized from the ACF's parameters:
 * - CRIWARE/Reverb [reverb time ms, room size m, pre-delay ms, low cut Hz, high cut Hz]: exponential decay with
 *   that RT60, starting a room's crossing time (size / 343 m/s) after the pre-delay and building up over another,
 *   at unit energy, band-limited by the cut-offs.
 * - CRIWARE/I3DL2Reverb [Room, RoomHF, DecayTime, DecayHFRatio, Reflections, ReflectionsDelay, Reverb, ReverbDelay,
 *   Diffusion, Density, HFReference, then per-channel in/out gains]: the IASIG I3DL2 model (levels in mB, energy):
 *   early reflections at ReflectionsDelay, a late tail from ReflectionsDelay + ReverbDelay decaying at DecayTime
 *   (DecayTime × DecayHFRatio above HFReference), all under the Room level and the RoomHF high cut.
 * How loud CRI's DSPs come out for given parameters isn't in the data: the models above are energy-normalized (unit
 * energy; the I3DL2 levels as energies) and their two channels independent. Against the official recordings (deconvolved
 * with the lines' dry voice clips, docs/story-reader.md "Bus snapshots") bathroom comes out ~2.5 dB and smallhall
 * ~9 dB under the game's; levels matched to the recordings would need the user's go-ahead (CLAUDE.md, docs/followups.md).
 */
import SNAPSHOTS from "./busSnapshots.json";

type EffectBus = keyof typeof SNAPSHOTS.effects;
type Source = "voice" | "se";

const SPEED_OF_SOUND = 343;

/** Seeded PRNG (mulberry32), so an impulse response is the same on every load. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal noise (Box–Muller). */
function gauss(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** One-pole low-pass in place (cutoff Hz). */
function onePoleLowpass(x: Float32Array, cutoff: number, sr: number) {
  const a = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    y += a * (x[i] - y);
    x[i] = y;
  }
}

/** RBJ biquad (Butterworth Q) in place. */
function biquad(x: Float32Array, kind: "lowpass" | "highpass", freq: number, sr: number) {
  const w = (2 * Math.PI * Math.min(freq, sr * 0.45)) / sr;
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const cos = Math.cos(w);
  const b1 = kind === "lowpass" ? 1 - cos : -(1 + cos);
  const b0 = kind === "lowpass" ? b1 / 2 : (1 + cos) / 2;
  const a0 = 1 + alpha;
  const [nb0, nb1, nb2, na1, na2] = [b0 / a0, b1 / a0, b0 / a0, (-2 * cos) / a0, (1 - alpha) / a0];
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = nb0 * x[i] + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
}

function scaleToEnergy(x: Float32Array, from: number, to: number, energy: number) {
  let e = 0;
  for (let i = from; i < to; i++) e += x[i] * x[i];
  const k = e > 0 ? Math.sqrt(energy / e) : 0;
  for (let i = from; i < to; i++) x[i] *= k;
}

const mB = (v: number) => Math.pow(10, v / 2000); // millibels -> amplitude

/** CRIWARE/Reverb: [reverb time ms, room size m, pre-delay ms, low cut Hz, high cut Hz]. */
export function criReverbImpulse(params: number[], sr: number, seed: number): Float32Array {
  const [reverbMs, roomM, preDelayMs, lowCut, highCut] = params;
  const rt60 = reverbMs / 1000;
  // the first reflection comes a room's crossing (size / 343 m/s) after the pre-delay, and the tail builds up over
  // another crossing
  const build = Math.max(1, Math.round((roomM / SPEED_OF_SOUND) * sr));
  const start = Math.round((preDelayMs / 1000) * sr) + build;
  const len = start + Math.ceil(rt60 * 1.2 * sr); // to -72 dB
  const x = new Float32Array(len);
  const rand = rng(seed);
  const k = -6.907755 / (rt60 * sr); // ln(10^-3) per sample: amplitude falls 60 dB over rt60
  for (let i = start; i < len; i++) {
    const n = i - start;
    x[i] = gauss(rand) * Math.exp(k * n) * Math.min(1, n / build);
  }
  // unit energy before the cut-offs: white, that's a gain of 1 at every frequency whatever the sample rate,
  // and the cut-offs then take away what's outside them
  scaleToEnergy(x, 0, len, 1);
  if (highCut > 0 && highCut < sr / 2) biquad(x, "lowpass", highCut, sr);
  if (lowCut > 0) biquad(x, "highpass", lowCut, sr);
  return x;
}

/** CRIWARE/I3DL2Reverb: the I3DL2 parameter set (levels in mB, times in s). */
export function i3dl2Impulse(params: number[], sr: number, seed: number): Float32Array {
  const [room, roomHF, decay, hfRatio, reflections, reflDelay, reverb, revDelay, , density, hfRef] = params;
  const lateStart = Math.round((reflDelay + revDelay) * sr);
  const len = lateStart + Math.ceil(decay * 1.2 * sr);
  const x = new Float32Array(len);
  const rand = rng(seed);
  // early reflections: a cluster between ReflectionsDelay and the late tail's start
  const r0 = Math.round(reflDelay * sr);
  const taps = Math.max(4, Math.round(12 * (density / 100)));
  for (let i = 0; i < taps; i++) {
    const at = r0 + Math.floor(rand() * Math.max(1, lateStart - r0));
    x[at] += rand() < 0.5 ? -1 : 1;
  }
  scaleToEnergy(x, 0, lateStart, Math.pow(mB(room) * mB(reflections), 2));
  // late tail: decays at DecayTime below HFReference and DecayTime × DecayHFRatio above it
  const late = new Float32Array(len - lateStart);
  for (let i = 0; i < late.length; i++) late[i] = gauss(rand);
  const low = late.slice();
  onePoleLowpass(low, hfRef, sr);
  const kLo = -6.907755 / (decay * sr);
  const kHi = -6.907755 / (decay * hfRatio * sr);
  // the level is the energy below HFReference (where it decays at DecayTime): unit-variance noise under that
  // envelope, scaled to it, is the same gain whatever the sample rate
  const r = Math.exp(2 * kLo);
  const envEnergy = (1 - Math.pow(r, late.length)) / (1 - r); // Σ exp(2·kLo·i)
  const level = (mB(room) * mB(reverb)) / Math.sqrt(envEnergy);
  for (let i = 0; i < late.length; i++) {
    const hi = late[i] - low[i];
    late[i] = level * (low[i] * Math.exp(kLo * i) + hi * Math.exp(kHi * i));
  }
  x.set(late, lateStart);
  // RoomHF: the level at HFReference relative to low frequencies, as a one-pole high cut
  const g = mB(roomHF);
  if (g < 1) onePoleLowpass(x, hfRef / Math.sqrt(1 / (g * g) - 1), sr);
  return x;
}

/** The model for each DSP the ACF names (I3DL2Reverb2 is a second I3DL2 instance: the SE bus's, same parameters). */
const MODELS: Record<string, (params: number[], sr: number, seed: number) => Float32Array> = {
  "CRIWARE/Reverb": criReverbImpulse,
  "CRIWARE/I3DL2Reverb": i3dl2Impulse,
  "CRIWARE/I3DL2Reverb2": i3dl2Impulse,
};

function impulseFor(ctx: BaseAudioContext, bus: EffectBus): AudioBuffer | null {
  const fx = SNAPSHOTS.effects[bus];
  const model = MODELS[fx.dsp];
  if (!model) return null;
  // two independent channels: a mono voice comes out of the reverb wide, as a stereo reverb's does
  const left = model(fx.params, ctx.sampleRate, 0x5eed1);
  const right = model(fx.params, ctx.sampleRate, 0x5eed2);
  const buf = ctx.createBuffer(2, left.length, ctx.sampleRate);
  buf.copyToChannel(left, 0);
  buf.copyToChannel(right, 1);
  return buf;
}

interface ReverbBus {
  send: GainNode;
  convolver: ConvolverNode | null;
  impulse: AudioBuffer | null;
  ret: GainNode;
}

type Snapshot = (typeof SNAPSHOTS.snapshots)["none"];
const snapshotByName = (name: string | null): Snapshot | undefined =>
  (SNAPSHOTS.snapshots as Record<string, Snapshot>)[name ?? "none"];

/** Send levels into each reverb bus under a snapshot. */
function sendsOf(snap: Snapshot): Record<string, number> {
  return {
    ...snap.sends[SNAPSHOTS.voiceBus as "VO_Design_Common"],
    ...snap.sends[SNAPSHOTS.seBus as "SE_Design_Other"],
  };
}

/**
 * The reverb buses for one AudioContext. `voiceInput` / `seInput` take the dry voice and SE (they don't pass the
 * dry signal on; the caller keeps its own dry path), and the reverb comes out into `voiceOut` / `seOut`, the same
 * nodes the dry signal goes to, so the user's volumes scale it with the dry sound, as VO_Master / SE_Master do.
 */
export class BusSnapshotFx {
  public readonly voiceInput: GainNode;
  public readonly seInput: GainNode;
  private buses = new Map<EffectBus, ReverbBus>();

  constructor(private ctx: AudioContext, voiceOut: AudioNode, seOut: AudioNode) {
    this.voiceInput = ctx.createGain();
    this.seInput = ctx.createGain();
    for (const name of Object.keys(SNAPSHOTS.effects) as EffectBus[]) {
      const source: Source = SNAPSHOTS.effects[name].returnTo === "VO_Master" ? "voice" : "se";
      const send = ctx.createGain();
      const ret = ctx.createGain();
      send.gain.value = 0;
      ret.gain.value = 0;
      (source === "voice" ? this.voiceInput : this.seInput).connect(send);
      ret.connect(source === "voice" ? voiceOut : seOut);
      this.buses.set(name, { send, convolver: null, impulse: null, ret });
    }
    this.apply(null);
  }

  /** The bus's convolver, with a fresh one (no tail) when `fresh`; null for a DSP without a model. */
  private convolver(name: EffectBus, bus: ReverbBus, fresh: boolean): ConvolverNode | null {
    if (bus.convolver && !fresh) return bus.convolver;
    // the impulse responses are 1.8–2.4 s of stereo noise each, made once
    bus.impulse ??= impulseFor(this.ctx, name);
    if (!bus.impulse) return null;
    bus.convolver?.disconnect();
    bus.convolver = this.ctx.createConvolver();
    bus.convolver.normalize = false;
    bus.convolver.buffer = bus.impulse;
    bus.send.connect(bus.convolver);
    bus.convolver.connect(bus.ret);
    return bus.convolver;
  }

  /** Build the reverbs these snapshots use ahead of their first command (a part that has them loaded). */
  public prepare(names: Iterable<string>) {
    for (const n of names) {
      const snap = snapshotByName(n);
      if (!snap) continue;
      for (const [name, level] of Object.entries(sendsOf(snap))) {
        const bus = this.buses.get(name as EffectBus);
        if (bus && level > 0) this.convolver(name as EffectBus, bus, false);
      }
    }
  }

  /**
   * Apply a snapshot by name (null: スナップショット解除) at once, as the game's 0 ms fade; unknown names are ignored, as
   * the ACF has no such snapshot. `cutTails` drops what the reverbs still ring with (a jump to another line, not the
   * script's own change: with no snapshot every return is 1.0, so a tail would come back louder, as it does in the game
   * only when the script itself resets mid-sound).
   */
  public apply(name: string | null, cutTails = false) {
    const snap = snapshotByName(name);
    if (!snap) return;
    const sends = sendsOf(snap);
    const now = this.ctx.currentTime;
    for (const [busName, bus] of this.buses) {
      const send = sends[busName] ?? 0;
      if (send > 0 || (cutTails && bus.convolver)) this.convolver(busName, bus, cutTails && Boolean(bus.convolver));
      bus.send.gain.setValueAtTime(send, now);
      bus.ret.gain.setValueAtTime(snap.returns[busName as keyof typeof snap.returns] ?? 0, now);
    }
  }
}
