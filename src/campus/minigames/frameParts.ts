import * as THREE from "three";
import type { CameraState } from "../../types/scenario";

/** The minigames' frame's pieces that need nothing of the page (rules.test.mjs checks them): keys, best scores, coordinates. */

/**
 * The game's keys, frame by frame: which are held and which went down this frame, from the keyboard (KeyboardEvent.code)
 * or the HUD's buttons (a tap presses and lifts its key, so every key has a tap: the port plan, item 7).
 */
export class MinigameKeys {
  private heldKeys = new Set<string>();
  private downKeys = new Set<string>();

  press(code: string) {
    if (!this.heldKeys.has(code)) this.downKeys.add(code);
    this.heldKeys.add(code);
  }

  release(code: string) {
    this.heldKeys.delete(code);
  }

  /** Every key up (the window lost focus). */
  clear() {
    this.heldKeys.clear();
    this.downKeys.clear();
  }

  held(...codes: string[]) {
    return codes.some((c) => this.heldKeys.has(c));
  }

  /** Whether one of the keys went down this frame. */
  down(...codes: string[]) {
    return codes.some((c) => this.downKeys.has(c));
  }

  /** A turn asked for this frame: +1 D or →, -1 A or ←. */
  turn() {
    return (this.down("KeyD", "ArrowRight") ? 1 : 0) - (this.down("KeyA", "ArrowLeft") ? 1 : 0);
  }

  /** The frame's over: what went down has been seen. */
  endFrame() {
    this.downKeys.clear();
  }
}

/** Where the best scores are kept (localStorage; a test's own). */
export type ScoreStore = Pick<Storage, "getItem" | "setItem">;

/**
 * A round's score against the best kept under `key` (the Unity walk's SaveBest over PlayerPrefs): the best now, and
 * whether this is it. With none kept the best is 0 (so a round of 0 isn't one), or none at all where lower is better (a
 * time). Storage that's blocked or full keeps nothing: the best is this round's.
 */
export function saveBest(key: string, score: number, lowerIsBetter = false, store?: ScoreStore | null): { best: number; isNew: boolean } {
  let s: ScoreStore | null = null;
  try {
    // (reading localStorage itself throws where the browser blocks it)
    s = store === undefined ? (globalThis.localStorage ?? null) : store;
  } catch {
    s = null;
  }
  const kept = readBest(key, s) ?? (lowerIsBetter ? Infinity : 0);
  if (lowerIsBetter ? score >= kept : score <= kept) return { best: kept, isNew: false };
  try {
    s?.setItem(key, String(score));
  } catch {
    // (full: the best lasts this visit)
  }
  return { best: score, isNew: true };
}

/** The best kept under `key` (localStorage, or a test's store), or null: none, not a number, or storage blocked. */
export function readBest(key: string, store?: ScoreStore | null): number | null {
  try {
    const s = store === undefined ? (globalThis.localStorage ?? null) : store;
    const v = s?.getItem(key);
    return v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
  } catch {
    return null;
  }
}

/** The bearing (rad, as a campus member's yaw: 0 along +z) from one point to another on the level. */
export const bearing = (from: THREE.Vector3, to: THREE.Vector3) => Math.atan2(to.x - from.x, to.z - from.z);

// ---------------------------------------------------------------- the story's coordinates on the page
// The scripts' numbers are Unity's; the story reader draws them in a z-flipped world with the models exported with x
// mirrored (StageCanvas: unityCamPos / unityCamQuat, setUnityEuler, the characters' rootGroup).

/** A script position in the page's frame. */
export const storyPosition = (p: readonly number[], out = new THREE.Vector3()) => out.set(p[0], p[1], -p[2]);

/** A script rotation's yaw as a campus member's (stand.rotation.y): the story's 180 - ry. */
export const storyYaw = (rotation: readonly number[]) => THREE.MathUtils.degToRad(180 - rotation[1]);

/** A model (a prop, a set) placed as a script places it: position, euler angles and scale. */
export function placeAsStory(obj: THREE.Object3D, p: { position: readonly number[]; rotation: readonly number[]; scale: readonly number[] }) {
  const d = THREE.MathUtils.degToRad;
  storyPosition(p.position, obj.position);
  obj.rotation.set(d(p.rotation[0]), d(180 - p.rotation[1]), d(-p.rotation[2]), "YXZ");
  obj.scale.set(p.scale[0], p.scale[1], p.scale[2]);
}

const shotEuler = new THREE.Euler(0, 0, 0, "YXZ");

/** The story camera's shot on a camera: its position, rotation and vertical field of view. */
export function storyShot(camera: THREE.PerspectiveCamera, c: Pick<CameraState, "position" | "rotation" | "fov">) {
  const d = THREE.MathUtils.degToRad;
  storyPosition(c.position, camera.position);
  camera.quaternion.setFromEuler(shotEuler.set(d(-c.rotation[0]), d(-c.rotation[1]), d(c.rotation[2]), "YXZ"));
  if (camera.fov !== c.fov) {
    camera.fov = c.fov;
    camera.updateProjectionMatrix();
  }
}
