import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { CostumeKit } from "../../live/costumeKit";
import type { CampusMember } from "../member";
import type { CameraState, ScenarioData } from "../../types/scenario";
import { StoryScene } from "./storyScene.ts";

/**
 * The minigames' frame (hasu-campus M10, #36; a port of the Unity walk's CampusMinigame.cs): a minigame is a place of its
 * own that the walk enters by its place id (registerMinigame), and every minigame is treated alike. Entering builds it
 * (its set and cast, in a scene of its own: `build`), brings her into it and starts it (`begin`: she's held, the game
 * takes the keys); leaving tidies it (`cleanup`: her hand props and motion, the cast, the set) and gives her back to the
 * walk where she was. Esc leaves it.
 *
 * What the Unity walk did with its engine, done here as a page does it: the game draws its own scene with its own camera
 * (Unity took the walk's camera and gave it back; the walk's is left alone here), its bundles go with its scene
 * (`dispose`), and the best score is kept in localStorage (PlayerPrefs).
 */

/** What a minigame needs from the walk (CampusStage gives it). */
export interface MinigameHost {
  readonly renderer: THREE.WebGLRenderer;
  readonly loader: GLTFLoader;
  readonly kit: CostumeKit;
  /** Her, the member you walk as. */
  readonly player: CampusMember;
  /** Whether something over the game has the keys (a menu or list open, a talk): the game's are off. */
  menuOpen(): boolean;
  /** Back to the campus (Esc, or Back on the result). */
  leave(): void;
}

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

/** A minigame: its place's scene and camera, built, started, stepped and tidied by MinigamePlace. */
export abstract class CampusMinigame {
  readonly scene = new THREE.Scene();
  /** The game's camera (the story's are 10° shots, CameraState.fov). */
  readonly camera = new THREE.PerspectiveCamera(10, 1, 0.05, 500);
  protected host!: MinigameHost;

  /** Whether a round is under way (or its result is shown). */
  abstract get running(): boolean;
  /** Build the place (its set, its cast); false if it can't be. */
  protected abstract build(): Promise<boolean>;
  /** Start, with her in the place's scene. */
  abstract begin(): void;
  /** A frame of the game: dt (s) and its keys (none while something over it has them). */
  abstract update(dt: number, keys: MinigameKeys | null): void;
  /**
   * Done here (she's going back): her hand props and motion, the HUD, and the cast freed and out of the scene
   * (CampusMember.dispose: the costume kit shares their textures, which `dispose` mustn't free).
   */
  abstract cleanup(): void;

  /** Draw a frame (the game's scene through its camera). */
  render(renderer: THREE.WebGLRenderer) {
    renderer.render(this.scene, this.camera);
  }

  /** Let the place's set and cast go. */
  dispose() {
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry?.dispose();
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
        m.dispose();
      }
    });
    this.scene.clear();
  }

  /** Built for the walk (MinigamePlace.enter). */
  async load(host: MinigameHost): Promise<boolean> {
    this.host = host;
    return this.build();
  }
}

const GAMES = new Map<string, () => CampusMinigame>();

/** A minigame's place id and how to make it (each game's module registers itself). */
export function registerMinigame(placeId: string, make: () => CampusMinigame) {
  GAMES.set(placeId, make);
}

export function isMinigame(placeId: string) {
  return GAMES.has(placeId);
}

/**
 * The minigame place kind: the walk enters one by its place id, steps and draws it while it runs (instead of the
 * campus), and leaves it. Her stand and shadow move into the game's scene and back to where they were.
 */
export class MinigamePlace {
  game: CampusMinigame | null = null;
  readonly keys = new MinigameKeys();
  private host: MinigameHost;
  private menuWas = false;
  private herWas: { parent: THREE.Object3D | null; shadowParent: THREE.Object3D | null; at: THREE.Vector3; yaw: number } | null = null;
  /** Bumped by each enter and leave: a build that finishes after is let go. */
  private token = 0;

  constructor(host: MinigameHost) {
    this.host = host;
  }

  get active() {
    return this.game !== null;
  }

  /** Build the place `placeId` and start it; false if it has no game or the build failed. */
  async enter(placeId: string): Promise<boolean> {
    const make = GAMES.get(placeId);
    if (!make) return false;
    this.leave();
    const token = ++this.token;
    const game = make();
    let ok = false;
    try {
      ok = await game.load(this.host);
    } catch (e) {
      console.warn(`[campus] ${placeId}:`, e);
    }
    if (!ok || token !== this.token) {
      game.dispose();
      return false;
    }
    const p = this.host.player;
    this.herWas = { parent: p.stand.parent, shadowParent: p.shadow.parent, at: p.position.clone(), yaw: p.yaw };
    p.wantSpeed = 0;
    game.scene.add(p.stand, p.shadow);
    this.game = game;
    this.keys.clear();
    this.menuWas = false;
    game.begin();
    return true;
  }

  /**
   * A frame: the keys (off while a menu has them, and on the frame one closes: its Esc or Enter was its own), Esc leaves,
   * else the game's step.
   */
  update(dt: number) {
    const game = this.game;
    if (!game) return;
    const menu = this.host.menuOpen();
    const blocked = menu || this.menuWas;
    this.menuWas = menu;
    if (!blocked && this.keys.down("Escape")) {
      this.keys.endFrame();
      this.host.leave();
      return;
    }
    game.update(dt, blocked ? null : this.keys);
    this.keys.endFrame();
  }

  /** Draw the game, its camera fitted to the canvas. */
  render() {
    const game = this.game;
    if (!game) return;
    const canvas = this.host.renderer.domElement;
    const aspect = (canvas.clientWidth || 1) / (canvas.clientHeight || 1);
    if (game.camera.aspect !== aspect) {
      game.camera.aspect = aspect;
      game.camera.updateProjectionMatrix();
    }
    game.render(this.host.renderer);
  }

  /** Leave the game (nothing if none): it tidies, and she's back where she was on the walk. */
  leave() {
    this.token++;
    const game = this.game;
    if (!game) return;
    this.game = null;
    game.cleanup();
    const p = this.host.player, was = this.herWas;
    if (was) {
      was.parent?.add(p.stand);
      was.shadowParent?.add(p.shadow);
      p.placeAt(was.at, was.yaw);
    }
    this.herWas = null;
    game.dispose();
    this.keys.clear();
  }
}

/** Where a key-value store keeps the best scores (localStorage; a test's own). */
export type ScoreStore = Pick<Storage, "getItem" | "setItem">;

/**
 * A round's score against the best kept under `key`: the best now, and whether this is it. Lower is better for a time
 * (rafting's); none kept yet counts as no best.
 */
export function saveBest(key: string, score: number, lowerIsBetter = false, store: ScoreStore | null = globalThis.localStorage ?? null): { best: number; isNew: boolean } {
  let kept: number | null = null;
  try {
    const v = store?.getItem(key);
    kept = v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
  } catch {
    // (storage refused: private mode)
  }
  if (kept !== null && (lowerIsBetter ? score >= kept : score <= kept)) return { best: kept, isNew: false };
  try {
    store?.setItem(key, String(score));
  } catch {
    // (storage full or refused: the best lasts this visit)
  }
  return { best: score, isNew: true };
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

/** The story camera's shot on a camera: its position, rotation and vertical field of view. */
export function storyShot(camera: THREE.PerspectiveCamera, c: Pick<CameraState, "position" | "rotation" | "fov">) {
  const d = THREE.MathUtils.degToRad;
  storyPosition(c.position, camera.position);
  camera.quaternion.setFromEuler(new THREE.Euler(d(-c.rotation[0]), d(-c.rotation[1]), d(c.rotation[2]), "YXZ"));
  if (camera.fov !== c.fov) {
    camera.fov = c.fov;
    camera.updateProjectionMatrix();
  }
}

/** A story part's staging (public/data/scenarios/<slug>.json); null if it didn't load. */
export async function loadStoryScene(slug: string): Promise<StoryScene | null> {
  const { dataUrl } = await import("../../remoteAssets");
  try {
    const res = await fetch(dataUrl(`scenarios/${slug}.json`));
    if (!res.ok) throw new Error(`${res.status}`);
    return new StoryScene((await res.json()) as ScenarioData);
  } catch (e) {
    console.warn(`[campus] no scenario ${slug}:`, e);
    return null;
  }
}
