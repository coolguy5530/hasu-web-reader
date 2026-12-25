/** An Animator's clip on the screen's nodes, as exported by scripts/export_stage_ui.py. */
import type { UiNode } from "./screen";

type Keys = [number, number][];
export interface ClipDef { len: number; loop: number; ev: [number, string][]; c: [string, string, Keys][] }

function at(keys: Keys, t: number): number {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t < keys[i][0]) {
      const [t0, a] = keys[i - 1];
      const [t1, b] = keys[i];
      return a + ((b - a) * (t - t0)) / (t1 - t0);
    }
  }
  return keys[keys.length - 1][1];
}

export class Clip {
  time = 0;
  playing = false;
  private readonly curves: { node: UiNode; what: string; keys: Keys }[];
  private next = 0;

  constructor(root: UiNode, private readonly def: ClipDef, private readonly onEvent: (name: string) => void = () => {}) {
    this.curves = def.c.map(([path, what, keys]) => ({ node: path ? root.find(path) : root, what, keys }));
  }
  get length(): number {
    return this.def.len;
  }
  play(): void {
    this.time = 0;
    this.next = 0;
    this.playing = true;
    this.pose();
    this.events();
  }
  update(dt: number): void {
    if (!this.playing) return;
    this.time += dt;
    if (this.time >= this.def.len) {
      if (this.def.loop) this.time %= this.def.len;
      else {
        this.time = this.def.len;
        this.playing = false;
      }
    }
    this.pose();
    this.events();
  }
  private events(): void {
    while (this.next < this.def.ev.length && this.def.ev[this.next][0] <= this.time) this.onEvent(this.def.ev[this.next++][1]);
  }
  private pose(): void {
    for (const { node, what, keys } of this.curves) {
      const v = at(keys, this.time);
      const c = node.img?.color ?? node.txt?.color;
      switch (what) {
        case "a": node.active = v >= 0.5; break;
        case "e": if (node.img) node.img.on = v >= 0.5; break;
        case "x": node.x = v; break;
        case "y": node.y = v; break;
        case "z": node.z = v; break;
        case "w": node.w = v; break;
        case "h": node.h = v; break;
        case "sx": node.scale[0] = v; break;
        case "sy": node.scale[1] = v; break;
        case "sz": node.scale[2] = v; break;
        case "rx": node.turn[0] = v; break;
        case "ry": node.turn[1] = v; break;
        case "rz": node.turn[2] = v; break;
        case "o": node.alpha = v; break;
        case "f": if (node.img) node.img.fill = v; break;
        case "cr": if (c) c[0] = v; break;
        case "cg": if (c) c[1] = v; break;
        case "cb": if (c) c[2] = v; break;
        case "ca": if (c) c[3] = v; break;
      }
    }
  }
}
