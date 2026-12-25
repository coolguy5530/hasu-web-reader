/**
 * The hearts on stage: QuestLiveHeart and QuestLiveHeartObject (client 5.1.0), drawn from the engine's batches.
 * Spawn 0x4336178, throw 0x43365B8, flash 0x4336BA8, rank up 0x4335BF0, collect 0x4336D10, lapse 0x433712C, fade out
 * 0x4336A1C; the states 0x4330E70..0x43316CC; which hearts stay, fly past or are only counted: CreateHeartInternal 0x4333D50.
 */
import * as THREE from "three";
import { mm, mmc, type MinMax, type MinMaxColor } from "../../live/particles";
import { assetUrl } from "../../remoteAssets";
import type { HeartBatch } from "../engine/hearts";
import type { Live } from "../engine/live";
import { LOOK, Quads } from "./quads";
import { inOutFlash, jump, mix, outExpo, outQuad } from "./tween";

type P3 = [number, number, number];
interface ParticlesJson {
  size: MinMax;
  rotation: MinMax;
  gravity: MinMax;
  color: MinMaxColor;
  colorOverLife: MinMaxColor;
  sizeOverLife?: { x: MinMax };
  scale: P3;
  shape: { radius: number; scale: P3 };
  material: { tex: string };
}
interface HeartJson {
  sprites: { uv: number[]; size: [number, number]; offset: [number, number] }[];
  aura: ParticlesJson;
  shine: ParticlesJson;
}

/** SaveData.HeartShowLimitCount in a new save: at most 50 hearts stay on stage, 50 of a batch are drawn */
const SHOWN = 50;
/** _heartScoreColors, by rank: the shine of a collected heart */
const RANK_COLOR = [
  [0.21176470816135406, 0.6313725709915161, 0.95686274766922, 1],
  [0.054901961237192154, 0.7137255072593689, 0.239215686917305, 1],
  [0.95686274766922, 0.545098066329956, 0.21176470816135406, 1],
  [0.95686274766922, 0.21176470816135406, 0.4745098054409027, 1],
  [0.7686274647712708, 0.3843137323856354, 0.9450980424880981, 1],
];
const GRAVITY = 9.81;
/** the prefab's sorting orders on QuestLiveStage, over the dancers' (about 70) */
const PARTICLES_ORDER = 100_325;
const HEARTS_ORDER = 100_326;

const enum State { Throw = 1, Wait, Flash, Collect, Lapse }

/** One of the prefab's instances: a place on the stage it keeps for the whole live (Initialize, 0x433578C), and its particles. */
class HeartObject {
  readonly target: P3;
  /** the shine's start colour stays what the last collect made it */
  shine = [1, 1, 1, 1];
  readonly sparks: { at: P3; v: P3; age: number; size: number; color: number[] }[] = [];
  /** the glow, in the heart's own space: each one's age and random number */
  glow: { age: number; r: number }[] = [];
  glowing = false;
  private clock = 0;
  /** seconds since the shine's last burst: Play() does nothing for the second it runs */
  sparkling = 1;

  constructor(random: (a: number, b: number) => number) {
    // GetThrowTargetPosition (0x4335810): the stage floor curves up and back towards the sides
    const x = random(-5.5, 5.5);
    const side = Math.abs(x) / 5.5;
    this.target = [x, random(-1.5, 0.5) + 2 * side * side, 10 * side * side - 15];
  }
  /** Play() on the glow: it goes on with what's left, or starts full (a prewarmed 3 s loop, one a second, as Unity 2022.3 does it) */
  play(first = false): void {
    if (!this.glow.length) this.glow = (first ? [0, 1, 2] : [0, 2]).map((age) => ({ age, r: Math.random() }));
    if (!this.glowing) this.clock = 0;
    this.glowing = true;
  }
  /** Stop(): nothing new, and what's there lives out */
  stop(): void {
    this.glowing = false;
    this.sparkling = 1;
  }
  /** back in the pool, switched off */
  clear(): void {
    this.stop();
    this.glow = [];
    this.sparks.length = 0;
  }
  update(dt: number, gravity: number): void {
    this.sparkling += dt;
    for (const g of this.glow) g.age += dt;
    this.glow = this.glow.filter((g) => g.age < 3);
    if (this.glowing && (this.clock += dt) >= 1) {
      this.clock -= 1;
      if (this.glow.length < 3) this.glow.push({ age: this.clock, r: Math.random() });
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.age += dt;
      s.v[1] -= gravity * dt;
      for (let k = 0; k < 3; k++) s.at[k] += s.v[k] * dt;
      if (s.age >= 1) this.sparks.splice(i, 1);
    }
  }
}

class Heart {
  state = State.Throw;
  position: P3;
  scale = 1;
  alpha = 0;
  rank: number;
  /** its object is back in the pool: nothing to draw */
  gone = false;
  private t = 0;
  private entrance: { seconds: number; fade: number; opacity: number; from: P3; power: number; big: number; float: number } | null;
  private rankUp: { from: P3; t: number } | null = null;
  private flash: { from: number; to: number; t: number } | null = null;
  private exit: { kind: "collect" | "lapse" | "fade"; t: number; seconds: number; from: P3; power: number; scale: number; alpha: number } | null = null;
  private recover: { t: number; delay: number; seconds: number; from: number } | null = null;

  constructor(
    readonly batch: HeartBatch,
    readonly object: HeartObject,
    /** eHeartShowState: it stays, or it's thrown and fades (there are 50 on stage already) */
    readonly stays: boolean,
    rank: number,
    private readonly cooldown: number,
    private readonly random: (a: number, b: number) => number,
  ) {
    this.rank = rank;
    const { target } = object;
    const float = batch.life * 2;
    if (batch.beat) {
      // PlaySpawnAnimation: up to its place unseen, then it appears; dimmer while collecting is on cooldown
      const opacity = cooldown > 0 ? 0.35 : 1;
      const from: P3 = [target[0], target[1] - random(0.8, 1.2), target[2]];
      this.entrance = { seconds: random(0.9, 1.1) * 0.5, fade: opacity * 0.5, opacity, from, power: 0, big: 1, float };
    } else {
      // PlayThrowAnimation: from beside the camera, three times the size, in an arc
      const from: P3 = [target[0] + random(-1, 1), random(-1, 1) - 5, -30];
      this.entrance = { seconds: random(0.9, 1.1) * 0.8, fade: 0.5, opacity: 1, from, power: random(1, 3), big: 3, float };
    }
    this.position = [...this.entrance.from];
    this.scale = this.entrance.big;
    this.burst(batch.beat ? 2 : 4);
    object.play(true); // both systems play on awake
  }

  /** The shine: born on a sphere round the heart and off outwards, in the world (checked in Unity 2022.3) */
  private burst(n: number): void {
    const { shine } = this.object;
    if (this.object.sparkling < 1) return;
    this.object.sparkling = 0;
    for (let i = 0; i < n; i++) {
      const z = this.random(-1, 1);
      const a = this.random(0, Math.PI * 2);
      const f = Math.sqrt(1 - z * z);
      const d: P3 = [f * Math.cos(a), f * Math.sin(a), z];
      const scale = HeartsView.shape.scale * this.scale;
      const out = HeartsView.shape.radius * scale;
      this.object.sparks.push({
        at: [this.position[0] + d[0] * out, this.position[1] + d[1] * out, this.position[2] + d[2] * out],
        v: [d[0] * scale, d[1] * scale, d[2] * scale], age: 0, size: HeartsView.shape.size(), color: shine,
      });
    }
  }

  private arrive(): void {
    if (this.state !== State.Throw) return;
    this.state = State.Wait;
    if (!this.stays) {
      this.exit = { kind: "fade", t: 0, seconds: 0.2, from: this.position, power: 0, scale: this.scale, alpha: this.alpha };
      return;
    }
    this.object.play();
    if (this.cooldown > 0) {
      const e = this.entrance!;
      this.recover = { t: 0, delay: Math.max(0, this.cooldown - e.fade), seconds: Math.max(0.5 - e.fade, 0), from: this.alpha };
    }
  }

  /** A newer batch came: hearts that were only passing fade early */
  hurry(): void {
    if (!this.stays) this.arrive();
  }
  collect(at: P3): void {
    if (this.state !== State.Throw && this.state !== State.Wait && this.state !== State.Flash) return this.vanish();
    this.entrance = null;
    this.state = State.Collect;
    if (!this.stays) return this.vanish();
    this.object.play();
    this.object.shine = RANK_COLOR[Math.min(this.rank, 4)];
    this.burst(this.batch.beat ? 2 : 4);
    this.chimeAt = this.random(0.7, 1);
    this.exit = { kind: "collect", t: 0, seconds: this.random(0.9, 1.1), from: [...this.position], power: this.random(0.5, 1), scale: this.scale, alpha: this.alpha };
    this.to = at;
  }
  private to: P3 = [0, 0, 0];
  /** when in the flight se_quest_heartget_0001 plays, 0..1; past it once it has */
  private chimeAt = Infinity;
  onChime: (() => void) | null = null;
  lapse(): void {
    if (this.state !== State.Throw && this.state !== State.Wait && this.state !== State.Flash) return this.vanish();
    this.entrance = null;
    this.state = State.Lapse;
    if (!this.stays) return this.vanish();
    this.object.play();
    this.exit = { kind: "lapse", t: 0, seconds: 0.5, from: this.position, power: 0, scale: this.scale, alpha: this.alpha };
  }
  private vanish(): void {
    this.gone = true;
    this.object.clear();
  }

  update(dt: number, rank: number, gravity: number): void {
    if (this.stays && (this.state === State.Throw || this.state === State.Wait) && this.batch.life < 3) {
      this.state = State.Flash;
      this.object.stop();
      this.flash = { from: this.alpha, to: Math.abs(this.alpha - 1), t: 0 };
    }
    if (this.state >= State.Throw && this.state <= State.Flash && this.rank !== rank) {
      this.rank = rank;
      if (this.state !== State.Throw) this.rankUp = { from: [...this.position], t: 0 };
    }
    this.object.update(dt, gravity);

    // the tweens in the order the game starts them: a later one has the last word on what both move
    const e = this.entrance;
    if (e) {
      const before = this.t;
      this.t += dt;
      const { target } = this.object;
      const { beat } = this.batch;
      const shown = beat ? e.seconds + e.fade : e.seconds;
      if (this.t < shown) {
        const t = this.t / e.seconds;
        this.position = beat
          ? [target[0], mix(e.from[1], target[1], outExpo(t)), target[2]]
          : jump(e.from, target, e.power, t);
        this.scale = mix(e.big, 1, outQuad(t));
        this.alpha = beat ? e.opacity * outQuad((this.t - e.seconds) / e.fade) : outQuad(this.t / e.fade);
      } else {
        if (before < shown) {
          this.alpha = e.opacity;
          this.position = [...target];
          this.arrive();
        }
        // sinking 0.2 a second over twice its life, and swelling: there and back every second
        const t = Math.min(1, (this.t - shown) / e.float);
        this.position = [target[0], target[1] - 0.2 * e.float * t, target[2]];
        this.scale = mix(1, 0.9, inOutFlash(t, e.float * 2));
      }
    }
    const c = this.recover;
    if (c && (c.t += dt) >= c.delay && this.state === State.Wait) this.alpha = mix(c.from, 1, c.seconds ? outQuad((c.t - c.delay) / c.seconds) : 1);
    const u = this.rankUp;
    if (u) {
      u.t += dt;
      this.position = jump(u.from, u.from, 1, u.t / 0.5);
      if (u.t >= 0.5) this.rankUp = null;
    }
    const f = this.flash;
    if (f) {
      f.t += dt;
      this.alpha = mix(f.from, f.to, outQuad(f.t / 0.2));
      if (f.t >= 0.2) this.flash = this.state === State.Flash ? { from: f.to, to: Math.abs(f.to - 1), t: 0 } : null;
    }
    const x = this.exit;
    if (!x) return;
    x.t += dt;
    const t = x.t / x.seconds;
    if (x.kind === "collect") {
      if (t >= this.chimeAt) {
        this.chimeAt = Infinity;
        this.onChime?.();
      }
      this.position = jump(x.from, this.to, x.power, t);
      this.scale = mix(x.scale, 0.5, outQuad((t - 0.5) * 2));
    } else if (x.kind === "lapse") this.scale = mix(x.scale, 0, outQuad(t));
    else this.alpha = mix(x.alpha, 0, outQuad(t));
    if (t >= 1) this.vanish();
  }
}

export class HeartsView {
  /** the shine's emitter, from the prefab */
  static shape = { radius: 0, scale: 1, size: () => 1 };
  readonly object = new THREE.Group();
  private hearts: Heart[] = [];
  private readonly pool: HeartObject[] = [];
  private readonly sprites: Quads;
  private readonly aura: Quads;
  private readonly shine: Quads;
  /** where collected hearts go, in the world (Unity's x, y, z) */
  private goal: P3 = [0, 10, 0];
  private live: Live | null = null;

  /** plays a sound effect */
  onSound: (cue: string) => void = () => {};

  private constructor(private readonly data: HeartJson, maps: Record<"sprites" | "aura" | "shine", THREE.Texture>) {
    this.aura = new Quads(maps.aura, LOOK.additive, PARTICLES_ORDER);
    this.shine = new Quads(maps.shine, LOOK.additive, PARTICLES_ORDER);
    this.sprites = new Quads(maps.sprites, LOOK.premultiply, HEARTS_ORDER);
    this.object.add(this.aura.mesh, this.shine.mesh, this.sprites.mesh);
    const { shape, scale, size } = data.shine;
    HeartsView.shape = { radius: shape.radius * shape.scale[0], scale: scale[0], size: () => mm(size, 0, Math.random()) };
    for (let i = 0; i < SHOWN; i++) this.pool.push(new HeartObject(this.random));
  }

  static async load(): Promise<HeartsView> {
    const base = "/assets/live/idol-stage/heart";
    const r = await fetch(assetUrl(`${base}/heart.json`));
    if (!r.ok) throw new Error(`no hearts: ${r.status}`);
    const data = (await r.json()) as HeartJson;
    const loader = new THREE.TextureLoader();
    const map = async (name: string) => {
      const t = await loader.loadAsync(assetUrl(`${base}/${name}.webp`));
      t.colorSpace = THREE.NoColorSpace;
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      return t;
    };
    const [sprites, aura, shine] = await Promise.all([map("sprites"), map(data.aura.material.tex), map(data.shine.material.tex)]);
    return new HeartsView(data, { sprites, aura, shine });
  }

  private random = (a: number, b: number): number => a + (b - a) * Math.random();

  /** Follow a live's hearts from here on. */
  bind(live: Live): void {
    this.live = live;
    this.hearts = [];
    live.on.heartsMade.subscribe((b) => this.make(b));
    live.on.heartsTaken.subscribe(() => {
      for (const h of this.hearts) if (!h.gone) h.collect(this.goal);
    });
    live.on.heartsLapsed.subscribe((b) => {
      for (const h of this.hearts) if (h.batch === b && !h.gone) h.lapse();
    });
    live.on.heartsTrimmed.subscribe(() => {
      for (const b of new Set(this.hearts.map((h) => h.batch))) {
        // (a batch's passing hearts come last in the game's list, so they go before the ones that stay)
        const there = this.hearts.filter((h) => h.batch === b && h.stays && h.state >= State.Throw && h.state <= State.Flash);
        for (const h of there.slice(b.single)) h.lapse();
      }
    });
  }

  private make(b: HeartBatch): void {
    for (const h of this.hearts) if (h.state === State.Throw) h.hurry();
    const staying = this.hearts.filter((h) => h.stays && h.state >= State.Throw && h.state <= State.Flash).length;
    const stay = Math.min(b.single, Math.max(0, SHOWN - staying));
    const { heartRank, hearts } = this.live!;
    for (let i = 0; i < b.single; i++) {
      const object = this.pool.shift() ?? new HeartObject(this.random);
      const h = new Heart(b, object, i < stay, heartRank, hearts.cooldown, this.random);
      h.onChime = () => this.onSound("se_quest_heartget_0001");
      this.hearts.push(h);
    }
    this.onSound("se_quest_heartpop_0001");
  }

  /** `width` × `height`: the picture's size, for where the score board is (UICanvas: 1080 × 1920, all of it always in view) */
  fit(camera: THREE.PerspectiveCamera, width: number, height: number): void {
    const unit = Math.min(width / 1080, height / 1920);
    // the middle of ScoreGauge/BoardBackground (223 high, at the top), and 50 of the screen's pixels up (Initialize, 0x43317DC)
    const y = (223 / 2) * unit - 50 * unit;
    const tall = 2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    this.goal = [0, (0.5 - y / height) * tall, 0];
  }

  update(dt: number): void {
    const { aura, shine, sprites, data } = this;
    const gravity = mm(data.shine.gravity, 0, 0) * GRAVITY;
    const rank = this.live?.heartRank ?? 0;
    for (const h of this.hearts) if (!h.gone) h.update(dt, rank, gravity);
    for (const h of this.hearts) if (h.gone) this.pool.push(h.object);
    this.hearts = this.hearts.filter((h) => !h.gone);

    aura.begin();
    shine.begin();
    sprites.begin();
    const color = [1, 1, 1, 1];
    const base = [1, 1, 1, 1];
    // back to front, as Unity sorts one order
    for (const h of [...this.hearts].sort((a, b) => b.position[2] - a.position[2])) {
      const { object } = h;
      mmc(data.aura.color, 0, 0, base);
      for (const g of object.glow) {
        const a = g.age / 3;
        mmc(data.aura.colorOverLife, a, g.r, color);
        const size = mm(data.aura.size, 0, g.r) * mm(data.aura.sizeOverLife!.x, a, g.r) * data.aura.scale[0] * h.scale;
        aura.add(h.position, size, size, mm(data.aura.rotation, 0, g.r), color.map((v, i) => v * base[i]));
      }
      for (const s of object.sparks) {
        mmc(data.shine.colorOverLife, s.age, 0, color);
        const size = s.size * data.shine.scale[0] * h.scale;
        shine.add(s.at, size, size, mm(data.shine.rotation, 0, 0), color.map((v, i) => v * s.color[i]));
      }
      const { uv, size, offset } = data.sprites[Math.min(h.rank, data.sprites.length - 1)];
      const at: P3 = [h.position[0] + offset[0] * h.scale, h.position[1] + offset[1] * h.scale, h.position[2]];
      sprites.add(at, size[0] * h.scale, size[1] * h.scale, 0, [1, 1, 1, Math.min(1, Math.max(0, h.alpha))], uv);
    }
    aura.end();
    shine.end();
    sprites.end();
  }
}
