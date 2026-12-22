import * as THREE from "three";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";

/**
 * Edit pose: her joints bent by hand on top of what she plays (a story motion, a performance, or the frame she's
 * paused on). The bends are rotations in each joint's own frame, after the motion's: an additive action on her
 * AnimationMixer (`PoseLayer`), so the mixer stays what poses her bones (CLAUDE.md, "Don't reinvent Unity, glTF or
 * three.js"); the handles are three's TransformControls (rotate), as Unity's and Blender's rotation gizmos, on the
 * joint picked from dots drawn over her or from the window's list.
 *
 * A pose is only the joints that were bent: humanoid bone name to its rotation (degrees, Euler XYZ in the joint's own
 * axes). Links write it as `<code><x>,<y>,<z>` per joint joined by `_` (`hd10,0,-5_la0,0,45`), with the codes below.
 */

export type Pose = Record<string, [number, number, number]>;

/** The joints that can be bent: the avatars' humanoid bones (no fingers: the avatars map none), with link codes. */
export const JOINTS: { human: string; code: string; label: string; group: string }[] = [
  { human: "Head", code: "hd", label: "Head", group: "Head" },
  { human: "Neck", code: "nk", label: "Neck", group: "Head" },
  { human: "UpperChest", code: "uc", label: "Upper chest", group: "Body" },
  { human: "Chest", code: "ch", label: "Chest", group: "Body" },
  { human: "Spine", code: "sp", label: "Spine", group: "Body" },
  { human: "Hips", code: "hp", label: "Hips", group: "Body" },
  { human: "RightShoulder", code: "rs", label: "Shoulder", group: "Right arm" },
  { human: "RightUpperArm", code: "ra", label: "Arm", group: "Right arm" },
  { human: "RightLowerArm", code: "re", label: "Elbow", group: "Right arm" },
  { human: "RightHand", code: "rh", label: "Hand", group: "Right arm" },
  { human: "LeftShoulder", code: "ls", label: "Shoulder", group: "Left arm" },
  { human: "LeftUpperArm", code: "la", label: "Arm", group: "Left arm" },
  { human: "LeftLowerArm", code: "le", label: "Elbow", group: "Left arm" },
  { human: "LeftHand", code: "lh", label: "Hand", group: "Left arm" },
  { human: "RightUpperLeg", code: "rg", label: "Leg", group: "Right leg" },
  { human: "RightLowerLeg", code: "rk", label: "Knee", group: "Right leg" },
  { human: "RightFoot", code: "rf", label: "Foot", group: "Right leg" },
  { human: "LeftUpperLeg", code: "lg", label: "Leg", group: "Left leg" },
  { human: "LeftLowerLeg", code: "lk", label: "Knee", group: "Left leg" },
  { human: "LeftFoot", code: "lf", label: "Foot", group: "Left leg" },
];
const BY_CODE = new Map(JOINTS.map((j) => [j.code, j.human]));
const BY_HUMAN = new Map(JOINTS.map((j) => [j.human, j]));

export const jointLabel = (human: string) => {
  const j = BY_HUMAN.get(human);
  return !j ? human : j.group.includes(" ") ? `${j.group.split(" ")[0]} ${j.label.toLowerCase()}` : j.label;
};

const round1 = (v: number) => Math.round(v * 10) / 10;
/** -180 < a <= 180, one decimal. */
const wrap = (a: number) => round1(((((a + 180) % 360) + 360) % 360) - 180) || 0;

/** A pose with the joints that are back to zero left out. */
export function cleanPose(pose: Pose): Pose {
  const out: Pose = {};
  for (const [h, r] of Object.entries(pose)) {
    const v = r.map(wrap) as [number, number, number];
    if (BY_HUMAN.has(h) && v.some((x) => x !== 0)) out[h] = v;
  }
  return out;
}

export function samePose(a: Pose, b: Pose): boolean {
  return encodePose(a) === encodePose(b);
}

/** A link's pose code (empty for none). */
export function encodePose(pose: Pose): string {
  const clean = cleanPose(pose);
  return JOINTS.filter((j) => clean[j.human]).map((j) => j.code + clean[j.human].join(",")).join("_");
}

export function parsePose(code: string | null | undefined): Pose {
  const pose: Pose = {};
  for (const part of (code ?? "").split("_")) {
    const m = /^([a-z]{2})(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)$/.exec(part);
    const human = m && BY_CODE.get(m[1]);
    if (!human) continue;
    const v = [Number(m[2]), Number(m[3]), Number(m[4])];
    if (v.every(Number.isFinite)) pose[human] = v as [number, number, number];
  }
  return cleanPose(pose);
}

const toQuat = (r: [number, number, number], q = new THREE.Quaternion()) =>
  q.setFromEuler(new THREE.Euler(...r.map(THREE.MathUtils.degToRad) as [number, number, number], "XYZ"));

/**
 * A pose on one model: an additive action on its mixer whose tracks hold each bent joint's rotation (a delta, as
 * makeClipAdditive's output is), so the mixer writes the motion's rotation times the bend. Story motions are played
 * by the mixer (storyMotionClock), so the bend rides on them; a performance is written by the humanoid solver outside
 * it, so `overSolver` hands the solver's pose to the mixer as the pose to add to (an action that starts saves its
 * bones' current values as the ones it blends from: AnimationMixer's own saveOriginalState).
 */
export class PoseLayer {
  private action: THREE.AnimationAction | null = null;
  private clip: THREE.AnimationClip | null = null;
  private joints = "";
  private tracks = new Map<string, THREE.QuaternionKeyframeTrack>();

  constructor(private mixer: THREE.AnimationMixer, private bone: (human: string) => THREE.Object3D | null) {}

  get empty(): boolean {
    return !this.action;
  }

  set(pose: Pose) {
    const joints = Object.keys(pose).filter((h) => this.bone(h)).sort();
    const key = joints.join(",");
    if (key !== this.joints) {
      this.drop();
      this.joints = key;
      if (!joints.length) return;
      const tracks = joints.map((h) => {
        const t = new THREE.QuaternionKeyframeTrack(`${this.bone(h)!.name}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]);
        this.tracks.set(h, t);
        return t;
      });
      this.clip = new THREE.AnimationClip("edit-pose", 1, tracks, THREE.AdditiveAnimationBlendMode);
      this.action = this.mixer.clipAction(this.clip);
      this.action.blendMode = THREE.AdditiveAnimationBlendMode;
      this.action.setLoop(THREE.LoopRepeat, Infinity);
    }
    // the tracks' values are what the action's interpolants read: changed in place
    const q = new THREE.Quaternion();
    for (const [h, t] of this.tracks) {
      toQuat(pose[h], q);
      t.values.set([q.x, q.y, q.z, q.w, q.x, q.y, q.z, q.w]);
    }
    this.replay();
  }

  /** Back on the mixer after its actions were stopped (a story motion starting stops them all). */
  replay() {
    if (this.action && !this.action.isScheduled()) this.action.play();
  }

  /** Before a performance's solver writes her pose: the action lets go of its bones. */
  beforeSolver() {
    this.action?.stop();
  }

  /** After it: the action takes the solver's pose as the one to bend, and bends it. */
  overSolver() {
    if (!this.action) return;
    this.action.play();
    this.mixer.update(0);
  }

  drop() {
    if (this.action) {
      this.action.stop();
      this.mixer.uncacheAction(this.clip!);
      this.mixer.uncacheClip(this.clip!);
    }
    this.action = null;
    this.clip = null;
    this.joints = "";
    this.tracks.clear();
  }
}

/** The joint dots' size on screen and how far off one is caught (CSS px). */
const DOT = { px: 14, pxSelected: 20, grab: 16, grabTouch: 26 };
const DOT_COLOUR = new THREE.Color("#ffffff");
const DOT_BENT = new THREE.Color("#65defc");
const DOT_PICKED = new THREE.Color("#938aff");

function dotTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.beginPath();
  g.arc(32, 32, 26, 0, Math.PI * 2);
  g.fillStyle = "#ffffff";
  g.fill();
  g.lineWidth = 8;
  g.strokeStyle = "rgba(27,34,48,0.85)";
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Edit pose's handles over the chosen member: a dot on each joint (tap or click one to pick it; bent ones in the
 * accent colour) and the rotate gizmo on the picked one, in its own axes. `onBend` hears the picked joint's new
 * rotation as the gizmo turns it.
 */
export class PoseHandles {
  readonly gizmo: TransformControls;
  private proxy = new THREE.Object3D();
  private dots: THREE.Points;
  private picked: THREE.Points;
  private positions: Float32Array;
  private colours: Float32Array;
  /**
   * At the start of a gizmo drag: the picked joint's rotation without its bend, its rotation, and the gizmo's (world).
   */
  private start: { base: THREE.Quaternion; local: THREE.Quaternion; gizmo: THREE.Quaternion } | null = null;
  private target: { bone: (h: string) => THREE.Object3D | null; pose: Pose } | null = null;
  joint: string | null = null;
  onBend: ((human: string, rotation: [number, number, number]) => void) | null = null;
  onDragging: ((on: boolean) => void) | null = null;

  constructor(private scene: THREE.Scene, private camera: THREE.Camera, private canvas: HTMLCanvasElement, touch: boolean, private pixelRatio: () => number) {
    this.gizmo = new TransformControls(camera, canvas);
    this.gizmo.setMode("rotate");
    this.gizmo.setSpace("local");
    this.gizmo.setSize(touch ? 1.5 : 1);
    this.gizmo.enabled = false;
    scene.add(this.proxy);
    const helper = this.gizmo.getHelper();
    helper.visible = false;
    scene.add(helper);
    this.gizmo.addEventListener("dragging-changed", (e) => {
      const on = !!(e as unknown as { value: boolean }).value;
      this.start = on ? this.startOfDrag() : null;
      this.onDragging?.(on);
    });
    this.gizmo.addEventListener("objectChange", () => this.bent());

    this.positions = new Float32Array(JOINTS.length * 3);
    this.colours = new Float32Array(JOINTS.length * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(this.colours, 3));
    const material = (size: number) => new THREE.PointsMaterial({
      size, sizeAttenuation: false, map: dotTexture(), vertexColors: true, transparent: true, alphaTest: 0.1,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.dots = new THREE.Points(geo, material(DOT.px));
    this.dots.renderOrder = 1000;
    this.dots.frustumCulled = false;
    this.dots.visible = false;
    scene.add(this.dots);
    // the picked joint drawn again, bigger, over the rest
    const one = new THREE.BufferGeometry();
    one.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
    one.setAttribute("color", new THREE.BufferAttribute(new Float32Array([DOT_PICKED.r, DOT_PICKED.g, DOT_PICKED.b]), 3));
    this.picked = new THREE.Points(one, material(DOT.pxSelected));
    this.picked.renderOrder = 1001;
    this.picked.frustumCulled = false;
    this.picked.visible = false;
    scene.add(this.picked);
  }

  get dragging(): boolean {
    return this.gizmo.dragging;
  }

  /** What it draws (left out of the selection outline's silhouette). */
  get objects(): THREE.Object3D[] {
    return [this.gizmo.getHelper(), this.dots, this.picked];
  }

  /** The member whose joints are shown (null: Edit pose off), and her pose now. */
  show(target: { bone: (h: string) => THREE.Object3D | null; pose: Pose } | null) {
    this.target = target;
    this.pick(this.joint);
  }

  /** The joint the gizmo goes on (kept while Edit pose is off, for the next time). */
  pick(human: string | null) {
    this.joint = human;
    const on = !!human && !!this.target?.bone(human);
    this.gizmo.enabled = on;
    if (on && this.gizmo.object !== this.proxy) this.gizmo.attach(this.proxy);
    else if (!on && this.gizmo.object) this.gizmo.detach();
  }

  /** Each frame after she's posed: the dots and the gizmo on her joints (none in a picture). */
  update(hidden: boolean) {
    const t = this.target;
    const on = !!t && !hidden;
    this.dots.visible = on;
    this.picked.visible = on && !!this.joint;
    this.gizmo.getHelper().visible = on && !!this.joint && !!t?.bone(this.joint!);
    if (!t || !on) return;
    const p = new THREE.Vector3();
    const ratio = this.pixelRatio();
    (this.dots.material as THREE.PointsMaterial).size = DOT.px * ratio;
    (this.picked.material as THREE.PointsMaterial).size = DOT.pxSelected * ratio;
    JOINTS.forEach((j, i) => {
      const b = t.bone(j.human);
      if (b) b.getWorldPosition(p);
      else p.set(0, -1e4, 0); // (off screen)
      this.positions.set([p.x, p.y, p.z], i * 3);
      const c = t.pose[j.human] ? DOT_BENT : DOT_COLOUR;
      this.colours.set([c.r, c.g, c.b], i * 3);
    });
    this.dots.geometry.attributes.position.needsUpdate = true;
    this.dots.geometry.attributes.color.needsUpdate = true;
    const b = this.joint ? t.bone(this.joint) : null;
    if (b) {
      b.getWorldPosition(p);
      (this.picked.geometry.attributes.position as THREE.BufferAttribute).setXYZ(0, p.x, p.y, p.z);
      this.picked.geometry.attributes.position.needsUpdate = true;
      if (!this.gizmo.dragging) {
        this.proxy.position.copy(p);
        b.getWorldQuaternion(this.proxy.quaternion);
        this.proxy.updateMatrixWorld();
      }
    }
  }

  /** The joint whose dot is under a point on the canvas (CSS px from its corner), if any. */
  jointAt(x: number, y: number, touch: boolean): string | null {
    const t = this.target;
    if (!t) return null;
    const r = this.canvas.getBoundingClientRect();
    const p = new THREE.Vector3();
    let best: { h: string; d: number } | null = null;
    for (const j of JOINTS) {
      const b = t.bone(j.human);
      if (!b) continue;
      b.getWorldPosition(p).project(this.camera);
      if (p.z > 1) continue;
      const sx = ((p.x + 1) / 2) * r.width;
      const sy = ((1 - p.y) / 2) * r.height;
      const d = Math.hypot(sx - x, sy - y);
      if (d <= (touch ? DOT.grabTouch : DOT.grab) && (!best || d < best.d)) best = { h: j.human, d };
    }
    return best?.h ?? null;
  }

  /** Whether the gizmo's rings are under a point (NDC), as its own pointerdown will find them. */
  overGizmo(ndc: { x: number; y: number }): boolean {
    if (!this.gizmo.enabled || !this.gizmo.object) return false;
    this.gizmo.pointerHover({ x: ndc.x, y: ndc.y, button: 0 } as unknown as PointerEvent); // (it reads x, y and button)
    return this.gizmo.axis !== null;
  }

  /** The picked joint's rotation and its rotation without its bend (the mixer wrote motion × bend), and the gizmo's. */
  private startOfDrag(): PoseHandles["start"] {
    const t = this.target;
    const b = this.joint && t ? t.bone(this.joint) : null;
    if (!b || !this.joint) return null;
    const bend = t!.pose[this.joint];
    return {
      base: b.quaternion.clone().multiply(bend ? toQuat(bend).invert() : new THREE.Quaternion()),
      local: b.quaternion.clone(),
      gizmo: this.proxy.quaternion.clone(),
    };
  }

  /**
   * The gizmo turned: the same turn (world) on her joint, as a turn in its parent's frame (the parent's world rotation
   * may hold a mirror, which conjugating keeps right), after which its bend is the joint's new rotation less the motion's.
   */
  private bent() {
    const t = this.target;
    const b = this.joint && t ? t.bone(this.joint) : null;
    const s = this.start;
    if (!b || !b.parent || !s || !this.joint) return;
    const turn = new THREE.Matrix4().makeRotationFromQuaternion(this.proxy.quaternion.clone().multiply(s.gizmo.clone().invert()));
    b.parent.updateWorldMatrix(true, false);
    const frame = new THREE.Matrix4().extractRotation(b.parent.matrixWorld);
    const inParent = frame.clone().invert().multiply(turn).multiply(frame);
    const local = new THREE.Quaternion().setFromRotationMatrix(inParent).multiply(s.local);
    const bend = s.base.clone().invert().multiply(local);
    const e = new THREE.Euler().setFromQuaternion(bend, "XYZ");
    this.onBend?.(this.joint, [e.x, e.y, e.z].map((v) => wrap(THREE.MathUtils.radToDeg(v))) as [number, number, number]);
  }

  dispose() {
    this.gizmo.detach();
    this.gizmo.dispose();
    this.scene.remove(this.gizmo.getHelper(), this.proxy, this.dots, this.picked);
    for (const pts of [this.dots, this.picked]) {
      pts.geometry.dispose();
      const m = pts.material as THREE.PointsMaterial;
      m.map?.dispose();
      m.dispose();
    }
  }
}
