/**
 * The subset of Unity's Animator (Mecanim) that the story's tears controllers use (tears_controller_<chr>, exported by
 * scripts/export_tears.py as story-tears/1): override layers at weight 1, states with a clip, a 1D blend tree or a
 * normalized direct blend tree (or none), transitions on bool / float / trigger conditions and exit times, fixed or
 * normalized durations, Write Defaults on. Pure logic, no three.js: storyTears.ts applies the values. The rules were
 * measured on Unity 2022.3.62f2 driving the game's own prefab (TearsAnimatorProbe, docs/story-reader.md "Tears";
 * scripts/check_story_tears.ts replays the probe's script against its frames):
 * - a state without a motion writes nothing: the layers under it show through (the Flow layers' Idle);
 * - a state with a motion overrides only the properties its own clips animate (in a layer above, the rest show the
 *   layers under it, though Write Defaults is on); a blend tree's weights short of 1 fill with the prefab value, and in a
 *   crossfade a property only one side animates takes the prefab value for the other side's share;
 * - a GameObject's active flag blends like a number and is on while the result is above 0 (a 0.5 s crossfade switches
 *   the pooled tears on in its first frame and off after its last);
 * - a clip of no length lasts 1 s (exit times count in it), the base layer weighs 1 whatever the controller stores;
 * - a transition starts in the frame its conditions hold, with its destination at weight 0 that frame; a trigger is
 *   used up by the transition it starts.
 */

export type CurveValues = number | number[] | number[][];
/** [node index, property, values]: a number / vector when constant, else samples at RATE over the clip */
export type Curve = [number, string, CurveValues];
export interface ClipJson { name: string; length: number; loop: boolean; curves: Curve[] }
export type MotionJson =
  | { clip: number }
  | { blend: "1d"; param: string; children: [number, MotionJson | null][] }
  | { blend: "direct"; normalized: boolean; children: [string, MotionJson | null][] }
  | null;
export interface TransitionJson {
  to: number;
  conds: [string, number, number][];
  dur: number;
  fixed: boolean;
  exit: number | null;
  offset: number;
}
export interface StateJson { name: string; speed: number; speedParam: string | null; motion: MotionJson; transitions: TransitionJson[] }
export interface LayerJson { name: string; weight: number; default: number; states: StateJson[] }
export interface ParamJson { name: string; type: number; default: number | boolean }
export interface ControllerJson {
  params: ParamJson[];
  layers: LayerJson[];
  clips: ClipJson[];
  nodes: string[];
  /** "node|prop" -> the prefab's value */
  defaults: Record<string, number | number[]>;
}

export const RATE = 60;
const P_FLOAT = 1, P_TRIGGER = 9;

/** A clip of no length (one key) lasts 1 s in a state. */
const clipDuration = (c: ClipJson) => (c.length > 0 ? c.length : 1);

/** A prepared curve's value at a time in seconds (clamped, or wrapped for a looping clip). */
function sample(pc: PreparedCurve, t: number, clip: ClipJson, out: number[]): number[] {
  out.length = 0;
  const v = pc.values;
  if (typeof v === "number") out.push(v);
  else if (!pc.samples) for (const x of v as number[]) out.push(x);
  else if (pc.n === 1 && typeof v[0] === "number") out.push(lerpSamples(v as number[], t, clip, pc.prop === "a"));
  else for (const comp of v as number[][]) out.push(lerpSamples(comp, t, clip));
  return out;
}

/** Linear between the 60 Hz samples; an active flag (a stepped curve) holds the sample at or before t. */
function lerpSamples(arr: number[], t: number, clip: ClipJson, step = false): number {
  const len = clip.length;
  let tt = t;
  if (clip.loop && len > 0) tt = ((t % len) + len) % len;
  else tt = Math.min(Math.max(t, 0), len);
  const f = tt * RATE + (step ? 1e-4 : 0);
  const i = Math.min(Math.floor(f), arr.length - 1);
  if (step) return arr[i];
  const j = Math.min(i + 1, arr.length - 1);
  return arr[i] + (arr[j] - arr[i]) * (f - i);
}

/** A curve with its key, and whether its values are samples or a constant (number or vector). */
interface PreparedCurve { key: string; prop: string; values: CurveValues; samples: boolean; n: number }

function prepareCurve(c: Curve, clip: ClipJson): PreparedCurve {
  const [node, prop, values] = c;
  const frames = clip.length > 0 ? Math.round(clip.length * RATE) + 1 : 1;
  let samples = false;
  let n = 1;
  if (typeof values === "number") n = 1;
  else if (typeof values[0] === "number") {
    const arr = values as number[];
    // one number's samples, or a constant vector (p/q/s/e have 3-4 components)
    const vector = prop === "p" || prop === "s" || prop === "e" || prop === "q";
    samples = !vector && arr.length === frames && frames > 1;
    n = samples ? 1 : arr.length;
  } else {
    samples = true;
    n = (values as number[][]).length;
  }
  return { key: `${node}|${prop}`, prop, values, samples, n };
}

/** Accumulated weighted values of the properties one layer writes this frame. */
class Accum {
  sums = new Map<string, number[]>();
  weights = new Map<string, number>();
  add(key: string, prop: string, v: ArrayLike<number>, w: number) {
    if (w <= 0) return;
    let s = this.sums.get(key);
    if (!s) {
      s = new Array(v.length).fill(0);
      this.sums.set(key, s);
      this.weights.set(key, 0);
    }
    let sign = 1;
    if (prop === "q" && this.weights.get(key)! > 0) {
      // quaternions add in one hemisphere
      const d = s[0] * v[0] + s[1] * v[1] + s[2] * v[2] + s[3] * v[3];
      if (d < 0) sign = -1;
    }
    for (let i = 0; i < v.length; i++) s[i] += sign * v[i] * w;
    this.weights.set(key, this.weights.get(key)! + w);
  }
}

interface LayerState {
  state: number;
  time: number;
  /** the state the running transition goes to, its time, and the transition's progress and length (s) */
  next: number;
  nextTime: number;
  progress: number;
  duration: number;
}

export class TearsAnimator {
  readonly params = new Map<string, number>();
  private paramType = new Map<string, number>();
  private layers: LayerState[];
  private prepared: PreparedCurve[][];
  private tmp: number[] = [];
  /** The latest values: "node|prop" -> value (numbers; an active flag as 0 / 1). */
  readonly values = new Map<string, number[]>();

  constructor(readonly data: ControllerJson) {
    for (const p of data.params) {
      this.paramType.set(p.name, p.type);
      this.params.set(p.name, typeof p.default === "boolean" ? (p.default ? 1 : 0) : p.default);
    }
    this.prepared = data.clips.map((c) => c.curves.map((cv) => prepareCurve(cv, c)));
    this.layers = data.layers.map((l) => ({ state: l.default, time: 0, next: -1, nextTime: 0, progress: 0, duration: 0 }));
    this.evaluate();
  }

  setBool(name: string, v: boolean) {
    if (this.paramType.has(name)) this.params.set(name, v ? 1 : 0);
  }
  setFloat(name: string, v: number) {
    if (this.paramType.get(name) === P_FLOAT) this.params.set(name, v);
  }
  getFloat(name: string) {
    return this.params.get(name) ?? 0;
  }
  setTrigger(name: string) {
    if (this.paramType.get(name) === P_TRIGGER) this.params.set(name, 1);
  }
  resetTrigger(name: string) {
    if (this.paramType.get(name) === P_TRIGGER) this.params.set(name, 0);
  }
  paramNames(type?: number): string[] {
    return [...this.paramType].filter(([, t]) => type === undefined || t === type).map(([n]) => n);
  }

  /** Back to every layer's default state at its start, parameters kept (Animator.Rebind's state reset). */
  resetStates() {
    this.layers = this.data.layers.map((l) => ({ state: l.default, time: 0, next: -1, nextTime: 0, progress: 0, duration: 0 }));
  }

  /** A state's length in seconds at speed 1: its motion's (the longest clip in a blend tree; 1 s for none). */
  private motionDuration(m: MotionJson): number {
    if (!m) return 1;
    if ("clip" in m) return clipDuration(this.data.clips[m.clip]);
    let d = 0;
    for (const [, child] of m.children) if (child) d = Math.max(d, this.motionDuration(child));
    return d || 1;
  }
  private motionLoops(m: MotionJson): boolean {
    if (!m) return true;
    if ("clip" in m) return this.data.clips[m.clip].loop;
    return m.children.some(([, c]) => c && this.motionLoops(c));
  }
  private speedOf(s: StateJson) {
    return s.speed * (s.speedParam ? this.params.get(s.speedParam) ?? 1 : 1);
  }

  private conditionsHold(t: TransitionJson): boolean {
    for (const [name, mode, th] of t.conds) {
      const v = this.params.get(name) ?? 0;
      const ok =
        mode === 1 ? v !== 0 : mode === 2 ? v === 0 : mode === 3 ? v > th : mode === 4 ? v < th : mode === 6 ? v === th : mode === 7 ? v !== th : false;
      if (!ok) return false;
    }
    return true;
  }

  /** Advance every layer by dt seconds, then evaluate the values. */
  update(dt: number) {
    this.data.layers.forEach((layer, li) => this.updateLayer(layer, this.layers[li], dt));
    this.evaluate();
  }

  private updateLayer(layer: LayerJson, ls: LayerState, dt: number) {
    const cur = layer.states[ls.state];
    if (ls.next >= 0) {
      const nxt = layer.states[ls.next];
      ls.time += dt * this.speedOf(cur);
      ls.nextTime += dt * this.speedOf(nxt);
      ls.progress = ls.duration > 0 ? ls.progress + dt / ls.duration : 1;
      if (ls.progress >= 1) {
        ls.state = ls.next;
        ls.time = ls.nextTime;
        ls.next = -1;
        ls.progress = 0;
      }
      return;
    }
    const dur = this.motionDuration(cur.motion);
    const prevNorm = ls.time / dur;
    ls.time += dt * this.speedOf(cur);
    const norm = ls.time / dur;
    const loops = this.motionLoops(cur.motion);
    for (const t of cur.transitions) {
      if (t.exit !== null) {
        let reached: boolean;
        if (loops && t.exit < 1) {
          // every loop, when the normalized time passes the exit time's fraction
          const a = prevNorm - Math.floor(prevNorm), b = norm - Math.floor(prevNorm);
          reached = (a < t.exit && b >= t.exit) || b >= 1 + t.exit;
        } else reached = norm > t.exit + 1e-4; // past it: a non-looping clip's last frame (norm 1) doesn't leave yet
        if (!reached) continue;
      }
      if (!this.conditionsHold(t)) continue;
      for (const [name] of t.conds) if (this.paramType.get(name) === P_TRIGGER) this.params.set(name, 0);
      const dst = layer.states[t.to];
      const dstDur = this.motionDuration(dst.motion);
      const seconds = t.fixed ? t.dur : t.dur * dur;
      // the destination starts at its offset, plus the time the source ran past its exit time if it got there in this
      // frame (not when the conditions came true long after it)
      const over =
        t.exit !== null && !(loops && t.exit < 1) && prevNorm <= t.exit + 1e-4 ? Math.max(0, (norm - t.exit) * dur) : 0;
      if (seconds <= 0) {
        ls.state = t.to;
        ls.time = t.offset * dstDur + over;
        ls.next = -1;
      } else {
        ls.next = t.to;
        ls.nextTime = t.offset * dstDur + over;
        ls.progress = 0;
        ls.duration = seconds;
      }
      break;
    }
  }

  /** Weighted clips of a motion at a state time (seconds), added to `acc` scaled by `w`. */
  private addMotion(m: MotionJson, time: number, w: number, acc: Accum, stateDur: number) {
    if (!m || w <= 0) return;
    if ("clip" in m) {
      const clip = this.data.clips[m.clip];
      // the clip runs at the state's normalized time (a blend tree's children are synchronised)
      const t = (time / stateDur) * clipDuration(clip);
      const tc = clip.length > 0 ? t : 0;
      for (const pc of this.prepared[m.clip]) {
        acc.add(pc.key, pc.prop, sample(pc, tc, clip, this.tmp), w);
      }
      return;
    }
    if (m.blend === "1d") {
      const x = this.params.get(m.param) ?? 0;
      const ch = m.children;
      if (x <= ch[0][0]) this.addMotion(ch[0][1], time, w, acc, stateDur);
      else if (x >= ch[ch.length - 1][0]) this.addMotion(ch[ch.length - 1][1], time, w, acc, stateDur);
      else
        for (let i = 0; i < ch.length - 1; i++) {
          const [a, ma] = ch[i], [b, mb] = ch[i + 1];
          if (x >= a && x <= b) {
            const f = b > a ? (x - a) / (b - a) : 0;
            this.addMotion(ma, time, w * (1 - f), acc, stateDur);
            this.addMotion(mb, time, w * f, acc, stateDur);
            break;
          }
        }
      return;
    }
    let total = 0;
    for (const [p] of m.children) total += Math.max(0, this.params.get(p) ?? 0);
    for (const [p, child] of m.children) {
      let cw = Math.max(0, this.params.get(p) ?? 0);
      if (m.normalized) cw = total > 0 ? cw / total : 0;
      this.addMotion(child, time, w * cw, acc, stateDur);
    }
  }

  private evaluate() {
    const out = this.values;
    out.clear();
    this.data.layers.forEach((layer, li) => {
      const ls = this.layers[li];
      const acc = new Accum();
      const parts: [StateJson, number, number][] = [];
      const cur = layer.states[ls.state];
      if (ls.next >= 0) {
        const p = Math.min(Math.max(ls.progress, 0), 1);
        parts.push([cur, ls.time, 1 - p], [layer.states[ls.next], ls.nextTime, p]);
      } else parts.push([cur, ls.time, 1]);
      let written = false;
      for (const [st, time, w] of parts) {
        if (!st.motion) continue; // writes nothing
        written = true;
        const own = new Accum();
        this.addMotion(st.motion, time, 1, own, this.motionDuration(st.motion));
        for (const [k, sv] of own.sums) {
          const prop = k.slice(k.indexOf("|") + 1);
          const ow = own.weights.get(k)!;
          const v = sv.slice();
          // a blend tree's weights may not sum to 1 (none set): the rest is the default
          if (ow < 1 - 1e-6) {
            const d = this.data.defaults[k];
            const dv = typeof d === "number" ? [d] : d;
            const sign = prop === "q" && dv ? Math.sign(dv[0] * v[0] + dv[1] * v[1] + dv[2] * v[2] + dv[3] * v[3]) || 1 : 1;
            if (dv) for (let i = 0; i < v.length; i++) v[i] += sign * dv[i] * (1 - ow);
          }
          acc.add(k, prop, v, w);
        }
      }
      const emptySide = parts.some(([st]) => !st.motion);
      if (!written) return;
      for (const [k, s] of acc.sums) {
        const w = acc.weights.get(k)!;
        if (w <= 0) continue;
        const prop = k.slice(k.indexOf("|") + 1);
        let v = s.map((x) => x / w);
        if (parts.length > 1 && w < 1 - 1e-6) {
          // a property only one side of a crossfade animates: the other side's share is the default value (Write
          // Defaults), or what the layers under it show where that side has no motion at all
          const below = out.get(k);
          const d = this.data.defaults[k];
          const fill = emptySide && below ? below : typeof d === "number" ? [d] : d;
          if (fill) v = v.map((x, i) => x * w + (fill[i] ?? 0) * (1 - w));
        }
        if (prop === "q") {
          const n = Math.hypot(v[0], v[1], v[2], v[3]) || 1;
          v = v.map((x) => x / n);
        }
        out.set(k, v);
      }
    });
  }

  /** The active flag of a "node|a" value: on while the blended value is above 0. */
  static active(v: number[] | undefined): boolean | undefined {
    return v === undefined ? undefined : v[0] > 1e-6;
  }
}
