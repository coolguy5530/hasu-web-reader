/**
 * The story's DSP bus snapshots: `[スナップショット設定 bathroom|smallhall|largehall]` / `[スナップショット解除]`.
 *
 * In the game these call CriAtomEx.ApplyDspBusSnapshot(name, 0 ms) (BusSnapshotCommand.DoExecute, 5.1.0 RVA
 * 0x412FD4C -> StorySoundManager.SetSnapshot 0x416473C -> SoundManager.SetBusSnapshot 0x418E83C). The snapshots
 * in the game's ACF (School_Sound.acf, exported to busSnapshots.json by scripts/export_bus_snapshots.py) only
 * change bus-link levels: the voice bus (VO_Design_Common) and the story SE buses send to a reverb bus, which
 * returns at a set level. BGM never gets reverb. The switch is instant (0 ms fade), sends and returns both.
 *
 * The reverb buses run CRI's own DSPs (CRIWARE/Reverb, CRIWARE/I3DL2Reverb, CRIWARE/I3DL2Reverb2). Their impulse
 * responses were recorded from CRI's code itself, the game's libcri_ware_unity.so run on Android with the ACF
 * (scripts/capture_cri_reverb.py, reverbImpulses.json): the DSPs are linear and time-invariant, and the game's
 * path is exactly dry + send × return × response, so a ConvolverNode with the response is the game's reverb.
 * - "mono" responses are the 2-channel output for the same signal in both inputs (the sum of the two inputs'
 *   responses), fed the bus input downmixed to mono (½(L + R)): exact for mono sources (the voices, which CRI
 *   pans into both channels alike, dry and wet) and for CRIWARE/Reverb, which sums its two inputs.
 * - "stereo" (CRIWARE/I3DL2Reverb2, the SE hall reverb) is a true-stereo pair, the responses to the left and to
 *   the right input, as a 4-channel buffer; a mono SE comes in as the same signal in both, as on CRI's bus.
 */
import SNAPSHOTS from "./busSnapshots.json";
import IMPULSES from "./reverbImpulses.json";
import { assetUrl } from "../remoteAssets";

type EffectBus = keyof typeof SNAPSHOTS.effects;
type Source = "voice" | "se";
type Impulse = (typeof IMPULSES.effects)[EffectBus];

const impulseOf = (bus: EffectBus): Impulse | undefined =>
  (IMPULSES.effects as Record<string, Impulse>)[bus];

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

/** The reverb buses these snapshots send to. */
function reverbBusesFor(names: Iterable<string>): Set<EffectBus> {
  const out = new Set<EffectBus>();
  for (const n of names) {
    const snap = snapshotByName(n);
    if (!snap) continue;
    for (const [bus, level] of Object.entries(sendsOf(snap))) if (level > 0) out.add(bus as EffectBus);
  }
  return out;
}

/** The responses' FLAC bytes, fetched once per page (several buses share a file); a failed fetch is forgotten,
 * so the next part to load tries again. */
const fileCache = new Map<string, Promise<ArrayBuffer>>();
function fetchFile(url: string): Promise<ArrayBuffer> {
  let p = fileCache.get(url);
  if (!p) {
    p = fetch(assetUrl(url)).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.arrayBuffer();
    });
    p.catch(() => fileCache.delete(url));
    fileCache.set(url, p);
  }
  return p;
}

/** Download the responses these snapshots use (before there's an AudioContext to decode them in). */
export function prefetchReverbs(names: Iterable<string>): Promise<void> {
  const files = new Set([...reverbBusesFor(names)].flatMap((bus) => impulseOf(bus)?.files ?? []));
  return Promise.all([...files].map((f) => fetchFile(f).catch(() => {}))).then(() => {});
}

/**
 * Decode a bus's response for this context: mono, the 2-channel file as it is; stereo, the left and right input's
 * files as one 4-channel buffer ([L in -> L out, L in -> R out, R in -> L out, R in -> R out], the ConvolverNode's
 * true-stereo layout). The level (`gain`) goes on the bus's makeup gain.
 */
async function decodeImpulse(ctx: BaseAudioContext, imp: Impulse): Promise<AudioBuffer> {
  const decoded = await Promise.all(
    imp.files.map(async (f) => ctx.decodeAudioData((await fetchFile(f)).slice(0))),
  );
  if (decoded.length === 1) return decoded[0];
  const len = Math.min(...decoded.map((b) => b.length));
  const out = ctx.createBuffer(2 * decoded.length, len, ctx.sampleRate);
  decoded.forEach((b, i) => {
    for (let c = 0; c < 2; c++) out.copyToChannel(b.getChannelData(c).subarray(0, len), 2 * i + c);
  });
  return out;
}

interface ReverbBus {
  send: GainNode;
  convolver: ConvolverNode | null;
  /** the decoded response, once it's here */
  impulse: AudioBuffer | null;
  /** the response's level: `gain` undoes the FLACs' peak normalization; decodeAudioData resamples to the context's
   * rate keeping the waveform, and as a filter's taps a response at another rate needs the ratio of the rates on top
   * (or it would come out 0.7 dB quiet at 44.1 kHz) */
  makeup: GainNode;
  ret: GainNode;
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
  /** decoded responses by file list (the voice and SE CRIWARE/Reverb buses share one); a failed one stays until the
   * next part's prepare(), so snapshot commands don't retry it each time */
  private decoded = new Map<string, Promise<AudioBuffer>>();
  private failed = new Set<string>();

  constructor(private ctx: BaseAudioContext, voiceOut: AudioNode, seOut: AudioNode) {
    this.voiceInput = ctx.createGain();
    this.seInput = ctx.createGain();
    for (const name of Object.keys(SNAPSHOTS.effects) as EffectBus[]) {
      const source: Source = SNAPSHOTS.effects[name].returnTo === "VO_Master" ? "voice" : "se";
      const imp = impulseOf(name);
      const send = ctx.createGain();
      const makeup = ctx.createGain();
      const ret = ctx.createGain();
      send.gain.value = 0;
      ret.gain.value = 0;
      makeup.gain.value = imp ? (imp.gain * IMPULSES.sampleRate) / ctx.sampleRate : 0;
      // "mono" responses take ½(L + R), "stereo" ones both channels (a mono source as the same in both)
      send.channelCount = imp?.input === "stereo" ? 2 : 1;
      send.channelCountMode = "explicit";
      send.channelInterpretation = "speakers";
      (source === "voice" ? this.voiceInput : this.seInput).connect(send);
      makeup.connect(ret);
      ret.connect(source === "voice" ? voiceOut : seOut);
      this.buses.set(name, { send, convolver: null, impulse: null, makeup, ret });
    }
    this.apply(null);
  }

  /** The bus's response for this context, decoding it once (its convolver is made when it arrives). */
  private load(name: EffectBus, bus: ReverbBus): Promise<void> {
    const imp = impulseOf(name);
    if (bus.impulse || !imp) return Promise.resolve();
    const key = imp.files.join("|");
    let buf = this.decoded.get(key);
    if (!buf) {
      buf = decodeImpulse(this.ctx, imp);
      buf.catch((e) => {
        this.failed.add(key);
        console.warn(`[busSnapshot] no reverb for ${name}:`, e);
      });
      this.decoded.set(key, buf);
    }
    return buf.then(
      (b) => {
        bus.impulse = b;
        this.convolver(name, bus, false);
      },
      () => {},
    );
  }

  /** The bus's convolver, with a fresh one (no tail) when `fresh`; starts loading the response if it isn't here yet. */
  private convolver(name: EffectBus, bus: ReverbBus, fresh: boolean) {
    if (bus.convolver && !fresh) return;
    if (!bus.impulse) {
      void this.load(name, bus);
      return;
    }
    bus.convolver?.disconnect();
    bus.convolver = this.ctx.createConvolver();
    bus.convolver.normalize = false;
    bus.convolver.buffer = bus.impulse;
    bus.send.connect(bus.convolver);
    bus.convolver.connect(bus.makeup);
  }

  /** Load and build the reverbs these snapshots use ahead of their first command (a part that has them loaded); one
   * that failed before is tried again. Resolves when they're built (or have failed). */
  public prepare(names: Iterable<string>): Promise<void> {
    const loads: Promise<void>[] = [];
    for (const name of reverbBusesFor(names)) {
      const bus = this.buses.get(name);
      const imp = impulseOf(name);
      if (!bus || !imp || bus.impulse) continue;
      const key = imp.files.join("|");
      if (this.failed.delete(key)) this.decoded.delete(key);
      loads.push(this.load(name, bus));
    }
    return Promise.all(loads).then(() => {});
  }
  /**
   * Apply a snapshot by name (null: スナップショット解除) at once, as the game's 0 ms fade; unknown names are ignored, as
   * the ACF has no such snapshot. `cutTails` drops what the reverbs still ring with (a jump to another line, not the
   * script's own change: with no snapshot every return is 1.0, so a tail would come back louder, as it does in the game
   * only when the script itself resets mid-sound). `at`: when, on the context's clock (an offline render schedules it).
   */
  public apply(name: string | null, cutTails = false, at = this.ctx.currentTime) {
    const snap = snapshotByName(name);
    if (!snap) return;
    const sends = sendsOf(snap);
    const now = at;
    for (const [busName, bus] of this.buses) {
      const send = sends[busName] ?? 0;
      if (send > 0 || (cutTails && bus.convolver)) this.convolver(busName, bus, cutTails && Boolean(bus.convolver));
      bus.send.gain.setValueAtTime(send, now);
      bus.ret.gain.setValueAtTime(snap.returns[busName as keyof typeof snap.returns] ?? 0, now);
    }
  }
}
