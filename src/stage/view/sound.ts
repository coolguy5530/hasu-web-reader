/**
 * The live's sound (scripts/export_stage_sound.py): the song, which its timeline plays from 0 and which is the live's
 * clock here, and the `se_quest_*` effects (SoundManager.PlaySe).
 */
import { assetUrl } from "../../remoteAssets";
import { BgmLoop } from "../../engine/bgmLoop";

interface SoundJson {
  se: Record<string, number>;
  song: Record<string, number>;
  /** each sheet's AcbVolume */
  vol: Record<string, number>;
  /** the result's music: its length and loop, seconds */
  result?: { seconds: number; loop?: [number, number] };
}
const base = "/assets/live/idol-stage/sound";
export const RESULT_MUSIC = "bgm_quest_result_0001";
/** what the picture so far plays */
const EFFECTS = ["heartpop", "heartget", "countdown", "start", "livefinish", "result", "tap", "mentaldown"].map((n) => `se_quest_${n}_0001`);

export class StageSound {
  private readonly ctx = new AudioContext({ latencyHint: "interactive" });
  private readonly effects = new Map<string, AudioBuffer>();
  private readonly seOut: GainNode;
  private readonly songOut: GainNode;
  private readonly voiceOut: GainNode;
  private song: AudioBuffer | null = null;
  private playing: AudioBufferSourceNode | null = null;
  private from = 0;

  private constructor(private readonly json: SoundJson, private readonly soundId: number) {
    this.seOut = new GainNode(this.ctx, { gain: json.vol.se ?? 1 });
    this.songOut = new GainNode(this.ctx, { gain: json.vol[soundId] ?? 1 });
    this.voiceOut = new GainNode(this.ctx, { gain: json.vol.voice ?? 1 });
    this.voiceOut.connect(this.ctx.destination);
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
    try {
      await Promise.all([
        decode(`bgm_live_${soundId}`).then((b) => { s.song = b; }),
        ...EFFECTS.map((name) => decode(name).then((b) => s.effects.set(name, b))),
      ]);
    } catch (e) {
      void s.ctx.close(); // a browser allows only so many
      throw e;
    }
    // an iPhone's silent switch is for apps' beeps, not for a song someone started
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) session.type = "playback";
    return s;
  }

  async close(): Promise<void> {
    this.stop();
    void this.menu?.close();
    await this.ctx.close();
  }
  /** Call it from a tap, or the browser keeps everything silent. */
  async unlock(): Promise<void> {
    await this.ctx.resume();
  }
  /** the live's own popups while it's held: that holds all of `ctx`, so they have a context of their own */
  private menu: AudioContext | null = null;
  press(name: string): void {
    const buffer = this.effects.get(name);
    if (!buffer) return void this.ready([name]).then(() => this.effects.has(name) && this.press(name));
    this.menu ??= new AudioContext({ latencyHint: "interactive" });
    void this.menu.resume();
    const n = new AudioBufferSourceNode(this.menu, { buffer });
    n.connect(new GainNode(this.menu, { gain: this.json.vol.se ?? 1 })).connect(this.menu.destination);
    n.start();
  }
  start(): void {
    this.stop();
    this.playing = new AudioBufferSourceNode(this.ctx, { buffer: this.song });
    this.playing.connect(this.songOut);
    this.from = this.ctx.currentTime + 0.05;
    this.playing.start(this.from);
  }
  stop(): void {
    this.hush();
    this.playing?.stop();
    this.playing?.disconnect();
    this.playing = null;
    this.music?.destroy();
    this.music = null;
    this.musicTurn++;
  }

  private music: BgmLoop | null = null;
  /** bumped by stop(): music still loading when the live stops or starts over doesn't start after it */
  private musicTurn = 0;
  /** The result's music as the result comes up (SoundDefine.GetCueBGMQuestResultNameAddress(1)): from its start, then round its loop. */
  resultMusic(): void {
    if (!this.awake(() => this.resultMusic())) return;
    const turn = this.musicTurn;
    void this.line(RESULT_MUSIC).then((buffer) => {
      if (!buffer || this.music || turn !== this.musicTurn) return;
      this.music = new BgmLoop(this.ctx, this.ctx.destination, buffer, this.json.result?.loop ?? null);
      this.music.volume = this.json.vol.result ?? 1;
      this.music.play();
    });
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
    if (on) {
      this.waking = null;
      void this.ctx.suspend();
      return;
    }
    const w = (this.waking = this.ctx.resume());
    void w.then(() => {
      if (this.waking === w) this.waking = null;
    }, () => {});
  }
  /** going on again, which takes a moment: what's to sound meanwhile waits for it */
  private waking: Promise<void> | null = null;
  /** true when it can sound now; else `then` is called once it can, if it's on its way */
  private awake(then: () => void): boolean {
    if (this.ctx.state === "running") return true;
    const w = this.waking;
    void w?.then(() => this.waking === null && this.ctx.state === "running" && then(), () => {});
    return false;
  }
  /** Song time as heard, in seconds (0 until it starts). */
  get time(): number {
    if (!this.playing) return 0;
    return Math.max(0, this.ctx.currentTime - this.from - (this.ctx.outputLatency || this.ctx.baseLatency || 0));
  }

  private voice: AudioBufferSourceNode | null = null;
  /** the line being said and when it started, on the audio clock */
  private said: { cue: string; at: number } | null = null;
  private readonly voices = new Map<string, Promise<AudioBuffer | null>>();
  /** A singer's line (their own bank's), or a card's: `card/<series>/<cue>`, as the card pages have them. */
  line(cue: string): Promise<AudioBuffer | null> {
    let v = this.voices.get(cue);
    if (!v) {
      const url = cue.startsWith("card/") ? `/assets/gacha/card-voice/${cue.slice(5)}.webm` : `${base}/${cue}.webm`;
      v = fetch(assetUrl(url)).then(async (r) => (r.ok ? this.ctx.decodeAudioData(await r.arrayBuffer()) : null)).catch(() => null);
      this.voices.set(cue, v);
    }
    return v;
  }
  get speaking(): boolean {
    return !!this.voice;
  }
  /** The line being said and how far into it, as heard (its subtitles); held while the live is paused, as the clock is. */
  saying(): { cue: string; at: number; t: number } | null {
    if (!this.voice || !this.said) return null;
    return { cue: this.said.cue, at: this.said.at, t: Math.max(0, this.ctx.currentTime - this.said.at - (this.ctx.outputLatency || this.ctx.baseLatency || 0)) };
  }
  speak(cue: string): void {
    if (!this.awake(() => this.speak(cue))) return;
    const n = new AudioBufferSourceNode(this.ctx);
    this.voice = n;
    const done = () => {
      if (this.voice !== n) return;
      this.voice = null;
      this.said = null;
    };
    n.onended = done;
    void this.line(cue).then((buffer) => {
      if (!buffer || this.voice !== n) return done();
      n.buffer = buffer;
      n.connect(this.voiceOut);
      n.start();
      this.said = { cue, at: this.ctx.currentTime };
    });
  }
  hush(): void {
    this.voice?.disconnect();
    this.voice = null;
    this.said = null;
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
    if (!this.awake(() => this.effect(name))) return;
    if (!buffer) return void this.ready([name]).then(() => this.effects.has(name) && this.effect(name));
    const n = new AudioBufferSourceNode(this.ctx, { buffer });
    n.connect(this.seOut);
    n.start();
  }
}
