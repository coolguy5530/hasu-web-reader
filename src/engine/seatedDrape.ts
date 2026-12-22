import * as THREE from "three";

/**
 * The character viewer's seatedDrape (an approved exception, docs/data-not-from-the-dump.md): when a thigh comes up, the
 * cloth that would lie on a seated lap drapes over it instead of standing out as the game's does. This is the part both
 * cloth systems share: which thigh is up. The UTJ springs (`createUtjSpringBonesFromJson`) and MagicaCloth (`cloth.ts`)
 * each decide what draping means for their own constraints.
 *
 * A thigh's angle (degrees) off its rest direction in the model's frame (down) turns its drape on past DRAPE_ON and off
 * under DRAPE_OFF (in between it keeps what it was), and its weight eases there at DRAPE_RATE a second of simulated
 * time. Seated thighs are about 84°, a run's knee drive about 45° (in the hips' frame, which a run pitches forward, it
 * passed 65°: hence the model's frame). Easing (0.4 s either way) lets the cloth come back gradually when she stands up
 * or a kick passes through.
 */
const DRAPE_ON = 75;
const DRAPE_OFF = 60;
const DRAPE_RATE = 2.5;

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _s = new THREE.Vector3();
const _dir = new THREE.Vector3();

/** Her thighs and knees: each side's `_LUpLeg` / `_LLeg` (`_R…`), null if a side is missing. */
export function findLegs(model: THREE.Object3D): { up: THREE.Object3D; knee: THREE.Object3D }[] | null {
  const found = new Map<string, THREE.Object3D>();
  model.traverse((o) => {
    const m = /_([LR])(UpLeg|Leg)$/.exec(o.name);
    if (m && !found.has(m[1] + m[2])) found.set(m[1] + m[2], o);
  });
  const legs = (["L", "R"] as const).map((s) => ({ up: found.get(`${s}UpLeg`), knee: found.get(`${s}Leg`) }));
  if (legs.some((l) => !l.up || !l.knee)) return null;
  return legs as { up: THREE.Object3D; knee: THREE.Object3D }[];
}

/**
 * Which thigh lifts a piece of cloth at `x` (in the model's frame) whose thighs start at `upX` (left, right): 0 the
 * left, 1 the right, 2 either for one down the middle (within a quarter of the hips' half width of their centre).
 */
export function thighSide(x: number, upX: readonly number[]): 0 | 1 | 2 {
  const mid = (upX[0] + upX[1]) / 2, half = Math.abs(upX[0] - upX[1]) / 2;
  const off = x - mid;
  return Math.abs(off) < 0.25 * half ? 2 : Math.sign(off) === Math.sign(upX[0] - upX[1]) ? 0 : 1;
}

/**
 * Which of her thighs are up (`target`, 0 or 1 each, L then R), read from the pose on screen by `aim()`. Build it at
 * rest: the thighs' directions then are their rest. The weights that ease towards the targets are each user's own
 * (DrapeWeights), as each cloth steps on its own clock.
 */
export class ThighLift {
  readonly legs: { up: THREE.Object3D; knee: THREE.Object3D }[];
  readonly target = [0, 0];
  private readonly rest: THREE.Vector3[];

  constructor(private readonly model: THREE.Object3D, legs: { up: THREE.Object3D; knee: THREE.Object3D }[]) {
    this.legs = legs;
    model.updateMatrixWorld(true);
    const inv = this.modelInverse();
    this.rest = legs.map((l) => this.thigh(l, inv, new THREE.Vector3()));
  }

  static of(model: THREE.Object3D): ThighLift | null {
    const legs = findLegs(model);
    return legs ? new ThighLift(model, legs) : null;
  }

  /** A thigh's direction in the model's frame (world matrices up to date; `inv`: the model's inverse world rotation). */
  private thigh(l: { up: THREE.Object3D; knee: THREE.Object3D }, inv: THREE.Quaternion, out: THREE.Vector3): THREE.Vector3 {
    return out.setFromMatrixPosition(l.knee.matrixWorld).sub(_v.setFromMatrixPosition(l.up.matrixWorld)).applyQuaternion(inv).normalize();
  }

  private modelInverse(): THREE.Quaternion {
    this.model.matrixWorld.decompose(_w, _q, _s);
    return _q.invert();
  }

  /** Each thigh's target from the pose on screen (world matrices up to date). */
  aim(): void {
    const inv = this.modelInverse();
    this.legs.forEach((l, i) => {
      const deg = THREE.MathUtils.RAD2DEG * Math.acos(THREE.MathUtils.clamp(this.thigh(l, inv, _dir).dot(this.rest[i]), -1, 1));
      if (deg >= DRAPE_ON) this.target[i] = 1;
      else if (deg <= DRAPE_OFF) this.target[i] = 0;
    });
  }
}

/** One cloth's drape weights (L, R), easing towards a ThighLift's targets over its simulation steps. */
export class DrapeWeights {
  readonly weight = [0, 0];
  constructor(readonly lift: ThighLift) {}
  /** Straight to the targets (a restart: a jump or the play bar scrubbed shows the drape at once). */
  snap(): void {
    this.weight[0] = this.lift.target[0];
    this.weight[1] = this.lift.target[1];
  }
  /** Towards the targets over one step of `dt` seconds. */
  ease(dt: number): void {
    const step = DRAPE_RATE * dt;
    for (let i = 0; i < 2; i++) {
      const t = this.lift.target[i];
      this.weight[i] = t > this.weight[i] ? Math.min(t, this.weight[i] + step) : Math.max(t, this.weight[i] - step);
    }
  }
  /** The weight for a side: 0 left, 1 right, 2 down the middle (either thigh lifts it). */
  of(side: number): number {
    return side === 2 ? Math.max(this.weight[0], this.weight[1]) : this.weight[side] ?? 0;
  }
}
