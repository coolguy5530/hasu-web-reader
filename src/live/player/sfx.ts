/**
 * The site's synthesized sound effects (`gd` in /tmp/idol-live-house/index.pretty.js): short oscillator
 * sweeps, no audio files. Its BGM sequencer is left out (the live has its own audio), and so is the
 * crowd bump (no crowd here). Off until enabled; the context starts on the first sound after a gesture.
 */
import type { Sfx } from "./state";

const SWEEPS: Record<Sfx, { type: OscillatorType; from: number; to: number; ramp: number; gain: number; length: number }> = {
  jump: { type: "sine", from: 190, to: 620, ramp: 0.16, gain: 0.24, length: 0.18 }, // playMasaiJump
  land: { type: "triangle", from: 110, to: 38, ramp: 0.1, gain: 0.22, length: 0.11 }, // playLandThud
  roll: { type: "sawtooth", from: 320, to: 95, ramp: 0.22, gain: 0.16, length: 0.24 }, // playRollStart
  kougai: { type: "sine", from: 880, to: 1760, ramp: 0.18, gain: 0.14, length: 0.22 }, // playKougaiSpark
};
/** The site's master (0.42) × sfx (0.75) gain. */
const VOLUME = 0.42 * 0.75;

export class PlayerSfx {
  enabled = false;
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;

  play(s: Sfx) {
    if (!this.enabled) return;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.out = this.ctx.createGain();
      this.out.gain.value = VOLUME;
      this.out.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    const w = SWEEPS[s];
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = w.type;
    osc.frequency.setValueAtTime(w.from, t);
    osc.frequency.exponentialRampToValueAtTime(w.to, t + w.ramp);
    g.gain.setValueAtTime(w.gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + w.length);
    osc.connect(g);
    g.connect(this.out!);
    osc.start(t);
    osc.stop(t + w.length + 0.01);
  }

  dispose() {
    void this.ctx?.close();
    this.ctx = null;
  }
}
