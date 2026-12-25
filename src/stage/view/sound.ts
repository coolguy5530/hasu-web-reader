/**
 * The live's sound (scripts/export_stage_sound.py): the song, which its timeline plays from 0 and which is the live's
 * clock here, and the `se_quest_*` effects (SoundManager.PlaySe).
 */
import { assetUrl } from "../../remoteAssets";

interface SoundJson {
  se: Record<string, number>;
  song: Record<string, number>;
  /** each sheet's AcbVolume */
  vol: Record<string, number>;
}
const base = "/assets/idol-stage/sound";
/** what the picture so far plays */
const EFFECTS = ["heartpop", "heartget", "countdown", "start", "livefinish", "result", "tap", "mentaldown"].map((n) => `se_quest_${n}_0001`);

export class StageSound {
  private readonly ctx = new AudioContext({ latencyHint: "interactive" });
  private readonly effects = new Map<string, AudioBuffer>();
  private readonly seOut: GainNode;
  private readonly songOut: GainNode;
  private song: AudioBuffer | null = null;
  private playing: AudioBufferSourceNode | null = null;
  private from = 0;

  private constructor(private readonly json: SoundJson, private readonly soundId: number) {
    this.seOut = new GainNode(this.ctx, { gain: json.vol.se ?? 1 });
    this.songOut = new GainNode(this.ctx, { gain: json.vol[soundId] ?? 1 });
    this.seOut.connect(this.ctx.destination);
    this.songOut.connect(this.ctx.destination);
  }

  /** `soundId`: Musics.SoundId */
  static async load(soundId: number): Promise<StageSound> {
    const get = async (url: string) => {
      const r = await fetch(assetUrl(url));
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r;
    };
    const s = new StageSound((await (await get(`${base}/sound.json`)).json()) as SoundJson, soundId);
    const decode = async (name: string) => s.ctx.decodeAudioData(await (await get(`${base}/${name}.webm`)).arrayBuffer());
    await Promise.all([
      decode(`bgm_live_${soundId}`).then((b) => { s.song = b; }),
      ...EFFECTS.map((name) => decode(name).then((b) => s.effects.set(name, b))),
    ]);
    // an iPhone's silent switch is for apps' beeps, not for a song someone started
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) session.type = "playback";
    return s;
  }

  async close(): Promise<void> {
    this.stop();
    await this.ctx.close();
  }
  /** Call it from a tap, or the browser keeps everything silent. */
  async unlock(): Promise<void> {
    await this.ctx.resume();
  }
  start(): void {
    this.stop();
    this.playing = new AudioBufferSourceNode(this.ctx, { buffer: this.song });
    this.playing.connect(this.songOut);
    this.from = this.ctx.currentTime + 0.05;
    this.playing.start(this.from);
  }
  stop(): void {
    this.playing?.stop();
    this.playing?.disconnect();
    this.playing = null;
  }
  /** Jump on in the song (for src/stage/tools). */
  skip(to: number): void {
    this.playing?.stop();
    this.playing = new AudioBufferSourceNode(this.ctx, { buffer: this.song });
    this.playing.connect(this.songOut);
    this.from = this.ctx.currentTime - to;
    this.playing.start(0, to);
  }
  /** Hold everything where it is, clock and all, and go on again. */
  pause(on: boolean): void {
    void (on ? this.ctx.suspend() : this.ctx.resume());
  }
  /** Song time as heard, in seconds (0 until it starts). */
  get time(): number {
    if (!this.playing) return 0;
    return Math.max(0, this.ctx.currentTime - this.from - (this.ctx.outputLatency || this.ctx.baseLatency || 0));
  }

  /** Fetch sounds that will be wanted. A cue's name can go on after an "@" (SoundManager.GetCueNameOffset). */
  async ready(names: Iterable<string>): Promise<void> {
    await Promise.all([...new Set(names)].map(async (name) => {
      if (this.effects.has(name)) return;
      const file = name in this.json.se ? name : Object.keys(this.json.se).find((k) => k.startsWith(`${name}@`));
      if (!file) return;
      const r = await fetch(assetUrl(`${base}/${file}.webm`));
      if (r.ok) this.effects.set(name, await this.ctx.decodeAudioData(await r.arrayBuffer()));
    }));
  }

  effect(name: string): void {
    const buffer = this.effects.get(name);
    if (this.ctx.state !== "running") return;
    if (!buffer) return void this.ready([name]).then(() => this.effects.has(name) && this.effect(name));
    const n = new AudioBufferSourceNode(this.ctx, { buffer });
    n.connect(this.seOut);
    n.start();
  }
}
