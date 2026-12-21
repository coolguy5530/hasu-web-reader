import * as THREE from "three";
import { CharacterState } from "../types/scenario";

/**
 * Humanoid Look-At controller ported from the game's `Tecotec.ModelHandler` and
 * `Tecotec.CharaLookCommand` (`libil2cpp.so`) plus the `SightWeightSettings` component on the
 * story player's `ModelHolder` prefab (`data-inspect/apk/data.unity3d` -> `resources.assets`,
 * `GameObject` "ModelHolder" path_id=35845, `MonoBehaviour` path_id=125774).
 *
 * Game values & methods:
 * - `SightWeightSettings` (`ModelHolder` prefab):
 *     weight = 0.5, bodyWeight = 0.1, headWeight = 0.25, eyesWeight = 0.25, clampWeight = 0.5
 * - `ModelHandler..cctor` (`0x497ADEC`):
 *     LookAtMaxAngle = 90.0f
 * - `ModelHandler.OnCostumeLoaded` (`0x497B62C`):
 *     this.eye = bodyAnimator.GetBoneTransform(HumanBodyBones.LeftEye) (`<Chr>DeA_LEye`)
 * - `ModelHandler.DistanceToEye` (`0x497B1F0`):
 *     this.eye ? (this.eye.position.y - this.transform.position.y) : 0f
 * - `ModelHandler.CalculateLookAtPostionByAngle(float degree)` (`0x497BF48`):
 *     this.transform.position
 *       + Quaternion.AngleAxis(degree, Vector3.up) * this.transform.forward
 *       + new Vector3(0f, this.DistanceToEye, 0f)
 * - `ModelHandler.SetLookAtTarget(Transform target, bool useTransition = true, float duration = 0)` (`0x497D5B0`)
 * - `ModelHandler.SetLookAtAngle(float degree, bool useTransition = true)` (`0x497D780`)
 * - `ModelHandler.Update` (`0x497E500`):
 *     if (lookAtTargetDuration > 0f) {
 *       elapsedTimeFromStartLook += Time.deltaTime;
 *       lookAtRatioForTarget = Mathf.Clamp01(elapsedTimeFromStartLook / lookAtTargetDuration);
 *     }
 * - `ModelHandler.OnIKPass` (`0x497E97C`):
 *   - When `LookAtTarget == null` (angle / direction mode):
 *       animator.SetLookAtWeight(weight=0.5f, bodyWeight=0f, headWeight=0f, eyesWeight=0.25f, clampWeight=0.5f);
 *       animator.SetLookAtPosition(LookAtPositionByAngle);
 *   - When `LookAtTarget != null` (character or world-position target mode):
 *       animator.SetLookAtWeight(weight=0.5f, bodyWeight=0.1f, headWeight=0.25f, eyesWeight=0.25f, clampWeight=0.5f);
 *       animator.SetLookAtPosition(Vector3.Lerp(lastLookAtPosition, setLookAtPosition, Mathf.Clamp01(lookAtRatioForTarget)));
 * - `CharaLookCommand.DoExecute` (`0x4132B3C`):
 *   - "キャラ指定": target = targetModel.EyeBoneTransform, SetLookAtTarget(target, !skip, duration)
 *   - "座標指定":   charaLookTargetObj.localPosition = pos, SetLookAtTarget(charaLookTargetObj, !skip, duration)
 *   - "角度指定":   SetLookAtAngle(degree, !skip)
 *   - "向き指定":   SetLookAtAngle(ratio * 90.0f, !skip)
 *   - otherwise:  SetLookAtTarget(null, !skip, duration)
 */

export const SIGHT_WEIGHT_SETTINGS = {
  weight: 0.5,
  bodyWeight: 0.1,
  headWeight: 0.25,
  eyesWeight: 0.25,
  clampWeight: 0.5,
} as const;

export const LOOK_AT_MAX_ANGLE_DEG = 90.0;

/*
 * Unity's humanoid look-at (Animator.SetLookAtWeight / SetLookAtPosition in OnAnimatorIK), measured on a story costume
 * (Kaho's 3d_costume_1001103101, its own Avatar) in Unity 2022.3.62f2 with the game's bundles: LookAtOracleProbe,
 * 2026-12-15, 1,200 samples (targets all round the head at 0.5-4 m, a neutral and a leaning pose, weights varied one at
 * a time). What it does, all of it reproduced here:
 * - A chain, in order Spine, Chest, UpperChest, Neck, Head, then each eye. Each bone pivots on its own joint and turns
 *   the Head's current forward (an eye: its own) toward the target, about the shortest-arc axis, by the tan law
 *   tan(turn / 2) = stepWeight × tan(angle / 2) (the rotation's quaternion with its vector part scaled; `e50` and `ew50`
 *   alike: weight × eyesWeight is what counts).
 * - Step weights: Spine and Chest w·body / 2, UpperChest w·body, Neck w·head / 2, the eyes w·eyes; the Head bone's own is a
 *   nonlinear function of w·head (headStepWeight), negative at the game's 0.125: it turns back a little against the neck.
 * - clampWeight acts once, on the target seen from the head: the target moves onto the clamped direction
 *   (clampedLookAngle), so a target straight behind gets no turn at all. The reader used to clamp each bone's own angle
 *   at 90°, which tilted the eyes up or down by ~11° for targets behind (103-ep1-part1 line 55, looking at a point 2 m
 *   behind Kaho: eye pitch +14.4° against Unity's +4.0°).
 * Left out: Unity turns the spine about its own (muscle) axes, which tilt with the posture; the shortest-arc axis here
 * leaves the gaze 0.4° off Unity's on average for targets in front (max 1.2°), 1.2° behind (max 2.1°), up to ~7° for
 * targets 0.5 m from the face (2026-12-15, .inspect-tmp/unity-bundles/lookat_score.py).
 */

/** The game's clampWeight 0.5 (SIGHT_WEIGHT_SETTINGS, the only one it uses): the turned-to angle for a target `theta`
 * (radians) off the head's forward (Unity, eyes alone at weight 1: full up to ~100°, ~103° at 110°, then down to 0
 * straight behind). Other clamp weights weren't measured. */
const CLAMP_05: [number, number][] = [
  [0, 0], [90, 90], [101.15, 99.71], [110.99, 102.68], [120.8, 99.27], [130.58, 89.58], [140.35, 74.11],
  [150.1, 54.55], [159.84, 33.94], [169.55, 15.44], [180, 0],
];
export function clampedLookAngle(theta: number): number {
  const deg = THREE.MathUtils.radToDeg(theta);
  for (let i = 1; i < CLAMP_05.length; i++) {
    const [a0, e0] = CLAMP_05[i - 1], [a1, e1] = CLAMP_05[i];
    if (deg <= a1) return THREE.MathUtils.degToRad(e0 + ((e1 - e0) * (deg - a0)) / (a1 - a0));
  }
  return 0;
}

/** The Head bone's own step weight for w × headWeight (Unity: 1 -> 1, 0.5 -> 0.432, 0.25 -> 0.058, 0.125 -> -0.019). */
const HEAD_STEP: [number, number][] = [[0, 0], [0.125, -0.019], [0.25, 0.058], [0.5, 0.432], [1, 1]];
export function headStepWeight(headWeight: number): number {
  for (let i = 1; i < HEAD_STEP.length; i++) {
    const [h0, w0] = HEAD_STEP[i - 1], [h1, w1] = HEAD_STEP[i];
    if (headWeight <= h1) return w0 + ((w1 - w0) * (headWeight - h0)) / (h1 - h0);
  }
  return 1;
}

/** A character target is resolved by name every frame: it may load after the command runs, or be
 * re-spawned with a new costume (a new eye bone). */
type LookTarget = { kind: "char"; name: string } | { kind: "point"; point: THREE.Vector3 };

export type ResolveCharEye = (charName: string) => THREE.Object3D | null;

interface LookBone {
  bone: THREE.Object3D;
  /** Rest forward direction (+Z in model space) expressed in this bone's local space */
  localForward: THREE.Vector3;
  /** Its step weight as a share of its part's weight (`w × bodyWeight`, `w × headWeight`, `w × eyesWeight`); the Head
   * bone's own step is `headStepWeight` instead */
  share: number;
  /** Saved post-AnimationMixer rotation so look-at is layered cleanly each frame without accumulating */
  savedQuat: THREE.Quaternion;
  hasSaved: boolean;
}

const _tmpVecA = new THREE.Vector3();
const _tmpVecB = new THREE.Vector3();
const _tmpVecC = new THREE.Vector3();
const _tmpVecD = new THREE.Vector3();
const _tmpVecE = new THREE.Vector3();
const _tmpVecF = new THREE.Vector3();
const _tmpQuatA = new THREE.Quaternion();
const _tmpQuatB = new THREE.Quaternion();

/** Find a bone on the animated body rig (preferring `<Chr>DeA_<suffix>` over the face rig). */
function findBodyBone(root: THREE.Object3D, suffix: string): THREE.Object3D | null {
  let fallback: THREE.Object3D | null = null;
  let found: THREE.Object3D | null = null;
  root.traverse((node) => {
    if (found) return;
    if (node.name.endsWith(`DeA_${suffix}`)) {
      found = node;
    } else if (!fallback && node.name.endsWith(`_${suffix}`)) {
      fallback = node;
    }
  });
  return found ?? fallback;
}

/** Where a character stood when a gaze by angle was set (Unity coordinates), if she has moved or turned since. */
type GazeFrom = { position: number[]; rotation: number[] };

export class StoryLookAt {
  private readonly rootGroup: THREE.Object3D;
  private readonly eyeBone: THREE.Object3D | null;
  private readonly restEyeHeight: number;
  private readonly spineBones: LookBone[] = [];
  private readonly headBones: LookBone[] = [];
  /** the Head: the chain turns its forward toward the target (and takes its own step, headStepWeight) */
  private readonly headBone: LookBone | null;
  private readonly eyeBones: LookBone[] = [];

  private target: LookTarget | null = null;
  private angleDeg = 0;
  private readonly lookAtPositionByAngle = new THREE.Vector3();
  private readonly lastLookAtPosition = new THREE.Vector3();
  private readonly setLookAtPosition = new THREE.Vector3();
  private elapsedTimeFromStartLook = 0;
  private lookAtRatioForTarget = 1;
  private lookAtTargetDuration = 0;
  private lastCmdKey: string | null = null;
  /** an angle's point set on a jump: its height waits for her first posed frame (apply) */
  private pendingAngle: { degree: number; from?: GazeFrom } | null = null;
  private resolveCharEye: ResolveCharEye = () => null;

  constructor(rootGroup: THREE.Object3D, modelScene: THREE.Object3D) {
    this.rootGroup = rootGroup;
    modelScene.updateMatrixWorld(true);

    const modelWorldPos = modelScene.getWorldPosition(new THREE.Vector3());
    const modelWorldQuat = modelScene.getWorldQuaternion(new THREE.Quaternion());
    // In the GLB bind pose, the character faces +Z in modelScene space.
    const modelForwardWorld = new THREE.Vector3(0, 0, 1).applyQuaternion(modelWorldQuat).normalize();

    const makeLookBone = (suffix: string, share: number): LookBone | null => {
      const bone = findBodyBone(modelScene, suffix);
      if (!bone) return null;
      const boneWorldQuat = bone.getWorldQuaternion(new THREE.Quaternion());
      const localForward = modelForwardWorld
        .clone()
        .applyQuaternion(boneWorldQuat.invert())
        .normalize();
      return {
        bone,
        localForward,
        share,
        savedQuat: bone.quaternion.clone(),
        hasSaved: false,
      };
    };

    // Humanoid Spine -> Chest -> UpperChest: half, half and all of w × bodyWeight (measured, see apply)
    const spineSpecs: Array<[string, number]> = [
      ["Spine_01", 0.5],
      ["Spine_02", 0.5],
      ["Spine_03", 1],
    ];
    for (const [suffix, share] of spineSpecs) {
      const lb = makeLookBone(suffix, share);
      if (lb) this.spineBones.push(lb);
    }

    // Humanoid Neck (half of w × headWeight), then the Head (its own step, headStepWeight)
    const neck = makeLookBone("Neck", 0.5);
    if (neck) this.headBones.push(neck);
    this.headBone = makeLookBone("Head", 1);

    // Humanoid LeftEye & RightEye (each all of w × eyesWeight)
    for (const suffix of ["LEye", "REye"]) {
      const lb = makeLookBone(suffix, 1.0);
      if (lb) this.eyeBones.push(lb);
    }

    // ModelHandler.OnCostumeLoaded: this.eye = bodyAnimator.GetBoneTransform(HumanBodyBones.LeftEye)
    this.eyeBone = findBodyBone(modelScene, "LEye");
    if (this.eyeBone) {
      const eyeWorldPos = this.eyeBone.getWorldPosition(new THREE.Vector3());
      this.restEyeHeight = eyeWorldPos.y - modelWorldPos.y;
    } else {
      this.restEyeHeight = 1.38;
    }

    this.calculateLookAtPositionByAngle(0, this.lookAtPositionByAngle);
    this.lastLookAtPosition.copy(this.lookAtPositionByAngle);
  }

  /** `ModelHandler.EyeBoneTransform` (`<Chr>DeA_LEye`), used when another character targets this one. */
  getEyeBoneTransform(): THREE.Object3D | null {
    return this.eyeBone;
  }

  /** `ModelHandler.DistanceToEye` (`0x497B1F0`): `this.eye.position.y - this.transform.position.y`. */
  private distanceToEye(): number {
    if (!this.eyeBone) return 0;
    this.eyeBone.updateWorldMatrix(true, false);
    const dy = this.eyeBone.getWorldPosition(_tmpVecA).y - this.rootGroup.position.y;
    return Number.isFinite(dy) && dy > 0.1 ? dy : this.restEyeHeight;
  }

  /**
   * `ModelHandler.CalculateLookAtPostionByAngle(float degree)` (`0x497BF48`) in Three.js world space.
   *
   * In Unity:
   *   `transform.position + Quaternion.AngleAxis(degree, Vector3.up) * transform.forward + (0, DistanceToEye, 0)`
   * With Three.js coordinates `(x, y, -z)` and `rootGroup.rotation.y = π - ry_unity`, a clockwise
   * Unity yaw of `+degree` around `+Y` corresponds to `yaw_three = rootGroup.rotation.y - degToRad(degree)`.
   */
  private calculateLookAtPositionByAngle(degree: number, out: THREE.Vector3, from?: GazeFrom): THREE.Vector3 {
    // (`from`: where she stood when the gaze was set, in Unity coordinates, if she has moved or turned since)
    const rootYaw = from ? Math.PI - THREE.MathUtils.degToRad(from.rotation[1]) : this.rootGroup.rotation.y;
    const yaw = rootYaw - THREE.MathUtils.degToRad(degree);
    const [x, y, z] = from ? [from.position[0], from.position[1], -from.position[2]] : this.rootGroup.position.toArray();
    // (her eye height as she stands now: in order that's the pose she had when the command ran, the line's own motion
    // starting after it)
    return out.set(x + Math.sin(yaw), y + this.distanceToEye(), z + Math.cos(yaw));
  }

  private sampleTargetWorldPosition(target: LookTarget, out: THREE.Vector3): THREE.Vector3 {
    if (target.kind === "point") {
      return out.copy(target.point);
    }
    const eye = this.resolveCharEye(target.name);
    // Until the target character has loaded, keep looking where we were.
    if (!eye) return out.copy(this.lastLookAtPosition);
    eye.updateWorldMatrix(true, false);
    return eye.getWorldPosition(out);
  }

  /** `ModelHandler.SetLookAtTarget(Transform target, bool useTransition = true, float duration = 0)` (`0x497D5B0`). */
  setLookAtTarget(target: LookTarget | null, useTransition = true, duration = 0): void {
    if (target === null && this.target !== null) {
      this.angleDeg = 0;
      this.calculateLookAtPositionByAngle(0, this.lookAtPositionByAngle);
      this.lastLookAtPosition.copy(this.setLookAtPosition);
    } else if (target !== null && this.target === null) {
      this.calculateLookAtPositionByAngle(0, this.lastLookAtPosition);
    } else {
      this.lastLookAtPosition.copy(this.setLookAtPosition);
    }

    this.target = target;
    this.elapsedTimeFromStartLook = 0;
    this.lookAtRatioForTarget = 0;
    this.lookAtTargetDuration = duration;

    if (target !== null) {
      this.sampleTargetWorldPosition(target, this.setLookAtPosition);
    } else {
      this.setLookAtPosition.set(0, 0, 0);
    }

    if (duration <= 0 || !useTransition) {
      this.lookAtRatioForTarget = 1;
      if (!useTransition) {
        this.elapsedTimeFromStartLook = duration;
      }
    }
  }

  /**
   * `ModelHandler.SetLookAtAngle(float degree, bool useTransition = true)` (`0x497D780`). The game
   * never reads `useTransition` here, and `OnIKPass` aims straight at `LookAtPositionByAngle`, so an
   * angle look-at changes in one frame in the game too.
   */
  setLookAtAngle(degree: number, useTransition = true, from?: GazeFrom): void {
    this.setLookAtTarget(null, false, 0);
    this.angleDeg = degree;
    if (this.lastLookAtPosition.distanceToSquared(this.lookAtPositionByAngle) >= 1e-10) {
      this.lookAtRatioForTarget = 1;
    }
    this.lastLookAtPosition.copy(this.lookAtPositionByAngle);
    this.calculateLookAtPositionByAngle(degree, this.lookAtPositionByAngle, from);
    // (`useTransition` false: a jump, a line opened directly, the model maybe just loaded in its standing rest pose:
    // the height comes from her first posed frame, the line's own pose, rather than the rest pose; read in order it's
    // the pose she has now, as the game's is when the command runs)
    this.pendingAngle = useTransition ? null : { degree, from };
  }

  /**
   * Execute a `[キャラ視線変更]` command (`CharaLookCommand.DoExecute` `0x4132B3C`) from either a
   * turn snapshot or a mid-line event.
   */
  applyCommand(
    lookAt: CharacterState["lookAt"] | undefined,
    useTransition: boolean,
    resolveCharEye: ResolveCharEye
  ): void {
    if (!lookAt) return;
    this.resolveCharEye = resolveCharEye;
    const mode = lookAt.mode || "angle";
    const val = lookAt.value;
    const dur = Number(lookAt.duration ?? 0);
    // (the command that set it, `line`: the same gaze given again is worked out again, as the game's is; a snapshot
    // carrying the gaze on to the next line isn't)
    const cmdKey = `${mode}:${JSON.stringify(val)}:${dur}:${lookAt.line ?? ""}`;
    if (this.lastCmdKey === cmdKey) return;
    this.lastCmdKey = cmdKey;

    if (mode === "向き指定") {
      const ratio = typeof val === "number" ? val : 0;
      this.setLookAtAngle(ratio * LOOK_AT_MAX_ANGLE_DEG, useTransition, lookAt.from);
    } else if (mode === "角度指定" || mode === "angle") {
      const deg = typeof val === "number" ? val : 0;
      this.setLookAtAngle(deg, useTransition, lookAt.from);
    } else if (mode === "座標指定" && Array.isArray(val) && val.length >= 3) {
      // Convert Unity (x, y, z) -> Three.js (x, y, -z)
      const pt = new THREE.Vector3(Number(val[0]) || 0, Number(val[1]) || 0, -(Number(val[2]) || 0));
      this.setLookAtTarget({ kind: "point", point: pt }, useTransition, dur);
    } else if (mode === "キャラ指定" && typeof val === "string" && val) {
      this.setLookAtTarget({ kind: "char", name: val }, useTransition, dur);
    } else {
      this.setLookAtTarget(null, useTransition, dur);
    }
  }

  /**
   * Restore pre-look-at bone rotations before `AnimationMixer.update(dt)` runs so animations do not
   * blend against or accumulate previous frames' look-at offsets.
   */
  restore(): void {
    for (const group of [this.spineBones, this.headBones, this.headBone ? [this.headBone] : [], this.eyeBones]) {
      for (const lb of group) {
        if (lb.hasSaved) {
          lb.bone.quaternion.copy(lb.savedQuat);
        }
      }
    }
  }

  /**
   * Save the bones' rotations as the animated pose restore() returns to: after each mixer update (apply), or after a
   * pose posed outside the render loop (a skip's seek), which last frame's saved pose would otherwise undo.
   */
  savePose(): void {
    for (const group of [this.spineBones, this.headBones, this.headBone ? [this.headBone] : [], this.eyeBones]) {
      for (const lb of group) {
        lb.savedQuat.copy(lb.bone.quaternion);
        lb.hasSaved = true;
      }
    }
  }

  /**
   * Advance target transition (`ModelHandler.Update` `0x497E500`) and apply humanoid look-at
   * (`ModelHandler.OnIKPass` `0x497E97C`) on top of the current animated pose.
   * Call after `updateStoryMotion(char, dt)` and before `char.copyFaceBones?.()`.
   */
  apply(dt: number): void {
    // Save post-mixer bone rotations so next frame's restore() returns cleanly to the animated pose
    this.savePose();
    if (this.pendingAngle && this.target === null) {
      this.calculateLookAtPositionByAngle(this.pendingAngle.degree, this.lookAtPositionByAngle, this.pendingAngle.from);
    }
    this.pendingAngle = null;

    // ModelHandler.Update: advance target interpolation timer
    if (this.lookAtTargetDuration > 0 && dt > 0) {
      this.elapsedTimeFromStartLook += dt;
      this.lookAtRatioForTarget = THREE.MathUtils.clamp(
        this.elapsedTimeFromStartLook / this.lookAtTargetDuration,
        0,
        1
      );
    }

    const s = SIGHT_WEIGHT_SETTINGS;
    let bodyWeight = 0;
    let headWeight = 0;
    let eyesWeight = s.eyesWeight;
    const targetWorldPos = _tmpVecC;

    if (this.target === null) {
      // Angle mode (OnIKPass when LookAtTarget == null): only eyes move, toward the point SetLookAtAngle fixed (not
      // worked out again as she moves or turns: until 2026-12-21 it was, every frame, #326)
      targetWorldPos.copy(this.lookAtPositionByAngle);
    } else {
      // Target mode (OnIKPass when LookAtTarget != null): body, head, and eyes move
      bodyWeight = s.bodyWeight;
      headWeight = s.headWeight;
      this.sampleTargetWorldPosition(this.target, this.setLookAtPosition);
      targetWorldPos.lerpVectors(
        this.lastLookAtPosition,
        this.setLookAtPosition,
        THREE.MathUtils.clamp(this.lookAtRatioForTarget, 0, 1)
      );
    }

    this.rootGroup.updateMatrixWorld(true);
    // the reference the chain aims: the Head (a rig without one: the left eye, and only the eyes turn)
    const ref = this.headBone ?? this.eyeBones[0];
    if (!ref) return;
    const clamped = this.clampTarget(ref, targetWorldPos, s.clampWeight, _tmpVecF);
    if (!clamped) return;
    const w = s.weight;
    if (this.headBone) {
      for (const lb of this.spineBones) this.lookStep(lb, w * bodyWeight * lb.share, this.headBone, clamped);
      for (const lb of this.headBones) this.lookStep(lb, w * headWeight * lb.share, this.headBone, clamped);
      this.lookStep(this.headBone, headStepWeight(w * headWeight), this.headBone, clamped);
    }
    for (const lb of this.eyeBones) this.lookStep(lb, w * eyesWeight * lb.share, lb, clamped);
    // the steps updated only the chain's own matrices; now everything under it (face rig, hair, props)
    (this.spineBones[0] ?? this.headBones[0] ?? this.headBone ?? ref).bone.updateMatrixWorld(true);
  }

  /**
   * clampWeight, once, on the target seen from `ref`: moved onto the clamped direction at its distance (out). Null when
   * nothing should turn: the target on the reference itself, or straight behind it (the clamp leaves 0 and no axis).
   */
  private clampTarget(ref: LookBone, target: THREE.Vector3, clampWeight: number, out: THREE.Vector3): THREE.Vector3 | null {
    const refPos = ref.bone.getWorldPosition(_tmpVecA);
    const refFwd = _tmpVecB.copy(ref.localForward).applyQuaternion(ref.bone.getWorldQuaternion(_tmpQuatA)).normalize();
    const toTarget = _tmpVecD.subVectors(target, refPos);
    const dist = toTarget.length();
    if (dist < 1e-6) return null;
    if (clampWeight <= 0) return out.copy(target);
    const theta = refFwd.angleTo(toTarget);
    const axis = _tmpVecE.crossVectors(refFwd, toTarget);
    if (axis.lengthSq() < 1e-12 * dist * dist) return theta > Math.PI / 2 ? null : out.copy(target);
    axis.normalize();
    return out.copy(refFwd).applyAxisAngle(axis, clampedLookAngle(theta)).multiplyScalar(dist).add(refPos);
  }

  /**
   * One bone of Unity's look-at chain: it turns `aim` (the Head, or the eye itself) toward the target by the tan law,
   * tan(turn / 2) = weight × tan(angle / 2), about the shortest-arc axis, pivoting on its own joint.
   */
  private lookStep(lb: LookBone, weight: number, aim: LookBone, target: THREE.Vector3): void {
    if (Math.abs(weight) < 1e-6) return;
    const aimPos = aim.bone.getWorldPosition(_tmpVecA);
    const aimFwd = _tmpVecB.copy(aim.localForward).applyQuaternion(aim.bone.getWorldQuaternion(_tmpQuatA)).normalize();
    const dir = _tmpVecC.subVectors(target, aimPos);
    if (dir.lengthSq() < 1e-12) return;
    const axis = _tmpVecD.crossVectors(aimFwd, dir);
    if (axis.lengthSq() < 1e-12) return;
    axis.normalize();
    const turn = 2 * Math.atan(weight * Math.tan(aimFwd.angleTo(dir) / 2));
    // world rotation about `axis`, applied to the bone: local = parentWorld⁻¹ · R · boneWorld
    const world = lb.bone.getWorldQuaternion(_tmpQuatA);
    world.premultiply(_tmpQuatB.setFromAxisAngle(axis, turn));
    const parentWorld = lb.bone.parent ? lb.bone.parent.getWorldQuaternion(_tmpQuatB) : _tmpQuatB.identity();
    lb.bone.quaternion.copy(parentWorld.invert().multiply(world));
    lb.bone.updateWorldMatrix(false, false);
  }
}
