/**
 * A cut-in on its timeline (scripts/export_stage_effects.py lays it out): things switched on and off, moved and coloured, particles
 * started, Spine models danced. It's drawn among the live's own screen's things, in the UI camera's world.
 */
import { startClips } from "./dance";
import { loadDancer, SpineMesh, type DancerModel } from "./spine";
import type { CutinTime } from "./ui/data";
import { Screen, type UiNode, type World } from "./ui/screen";

type Key = [number, number | string | null];
const HERE: World = { p: [0, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1], m: [1, 0, 0, 0, 1, 0, 0, 0, 1] };

/** the last key at or before `t` */
function before(keys: [number, unknown][], t: number): number {
  let lo = -1;
  let hi = keys.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  return lo;
}

function move(n: UiNode, what: string, v: number | string | null): void {
  if (what === "sp") {
    if (n.spr) n.spr.sprite = v ? n.screen.picture(v as string) : null;
    return;
  }
  const x = v as number;
  switch (what) {
    case "x": n.x = x; break;
    case "y": n.y = x; break;
    case "z": n.z = x; break;
    case "sx": n.scale[0] = x; break;
    case "sy": n.scale[1] = x; break;
    case "sz": n.scale[2] = x; break;
    case "rx": n.turn[0] = x; break;
    case "ry": n.turn[1] = x; break;
    case "rz": n.turn[2] = x; break;
    case "w": n.w = x; break;
    case "h": n.h = x; break;
    case "cr": if (n.spr) n.spr.color[0] = x; break;
    case "cg": if (n.spr) n.spr.color[1] = x; break;
    case "cb": if (n.spr) n.spr.color[2] = x; break;
    case "ca": if (n.spr) n.spr.color[3] = x; break;
    case "cut": if (n.hole) n.hole.cut = x; break;
    case "psa": if (n.ps) n.ps.startAlpha = x; break;
    case "psr": if (n.ps) n.ps.startTurn = x; break;
    default: throw new Error(`a cut-in moves ${what}`);
  }
}

export class Cutin {
  readonly root: UiNode;
  readonly length: number;
  time = 0;
  private readonly data: CutinTime;
  private readonly dancers: { spine: SpineMesh; track: number; clips: CutinTime["spine"][number]["clips"]; next: number }[] = [];
  private started: boolean[] = [];
  /** the systems a timeline plays, and whether each was on: outside that they start by themselves, if they're to */
  private readonly timed: UiNode[];
  private lit: boolean[] = [];

  /** `model`: the used card's own dancer, for a skill's */
  private constructor(readonly screen: Screen, models: Map<string, DancerModel>) {
    this.data = screen.json.time!;
    this.length = this.data.len;
    this.root = screen.nodes[0];
    for (const n of screen.nodes) {
      const { sp3 } = n.def;
      if (!sp3) continue;
      const mesh = new SpineMesh(models.get(sp3.k)!, sp3.skin);
      n.spine = { mesh, order: sp3.o };
      if (sp3.still) mesh.state.setAnimation(0, sp3.still[0], !!sp3.still[1]);
    }
    this.timed = [...new Set(this.data.ps.map(([n]) => screen.nodes[n]))].filter((n) => n.ps);
    for (const n of this.timed) n.ps!.timed = true;
  }

  static async load(name: string): Promise<Cutin> {
    const screen = await Screen.cutin(name);
    const keys = [...new Set(screen.json.nodes.flatMap((n) => (n.sp3 ? [n.sp3.k] : [])))];
    const models = new Map(await Promise.all(keys.map(async (k) => [k, await loadDancer(k)] as const)));
    return new Cutin(screen, models);
  }

  /** From the start. `dancer`: the used card's own, for a skill's cut-in. */
  play(dancer: SpineMesh | null = null): void {
    this.time = 0;
    this.started = this.data.ps.map(() => false);
    this.lit = this.timed.map(() => false);
    for (const n of this.screen.nodes) {
      n.shown = false;
      n.ps?.clear();
      n.active = !n.def.off;
      n.rest();
    }
    this.dancers.length = 0;
    for (const { n, track, clips } of this.data.spine) {
      const spine = n === null ? dancer : this.screen.nodes[n].spine?.mesh;
      if (!spine) continue;
      if (n !== null) {
        spine.state.clearTracks();
        spine.skeleton.setToSetupPose();
      }
      // TimelineMultiTrackSpineAnimation.Play(1): a card's own dancer's timeline goes on track 2, over its mask on 1
      this.dancers.push({ spine, track: n === null ? 2 : track, clips, next: 0 });
    }
    this.pose(0);
  }

  /** ParticleSystem.Play on something: its own and all under it, which are placed first. */
  fire(n: UiNode): void {
    this.fired = [...n.all()].filter((x) => x.ps && !x.ps.carried);
    for (const x of this.fired) x.shown = true;
  }
  private fired: UiNode[] = [];

  /** Not started: nothing of its timeline's is there yet. */
  wait(): void {
    for (const c of this.root.children) c.active = false;
  }

  /** Where it hangs: `parent`'s place, or the UI camera's own. */
  update(dt: number, parent: World = HERE): void {
    this.time += dt;
    this.pose(dt);
    this.root.place(parent);
    this.data.ps.forEach(([n, from, to], i) => {
      const { ps } = this.screen.nodes[n];
      if (!ps) return;
      if (!this.started[i] && this.time >= from && this.time < to && this.screen.nodes[n].activeInTree) {
        this.started[i] = true;
        ps.start();
        this.lit[this.timed.indexOf(this.screen.nodes[n])] = true;
      }
    });
    this.timed.forEach((n, i) => {
      const on = n.activeInTree;
      if (on && !this.lit[i] && n.ps!.sys.awake) n.ps!.start();
      this.lit[i] = on;
    });
    for (const n of this.fired.splice(0)) if (n.activeInTree) n.ps!.start();
    this.screen.update(dt);
  }
  get over(): boolean {
    return this.time >= this.length;
  }

  private pose(dt: number): void {
    const { nodes } = this.screen;
    const t = this.time;
    for (const [n, steps] of this.data.on) {
      const k = before(steps, t);
      nodes[n].active = k < 0 ? !nodes[n].def.off : !!steps[k][1];
    }
    for (const [n, what, keys] of this.data.move) {
      const k = before(keys as Key[], t);
      if (k < 0) continue; // its own timeline hasn't started
      const [t0, v0] = keys[k];
      const next = keys[k + 1];
      if (typeof v0 !== "number" || !next || typeof next[1] !== "number") move(nodes[n], what, v0);
      else move(nodes[n], what, v0 + ((next[1] - v0) * (t - t0)) / (next[0] - t0));
    }
    for (const d of this.dancers) {
      d.spine.state.update(dt);
      d.next = startClips(d.spine, d.clips, d.next, t, d.track);
      d.spine.update(0);
    }
  }
  dispose(): void {
    for (const n of this.screen.nodes) n.spine?.mesh.dispose();
    this.screen.batch.mesh.geometry.dispose();
  }
}
