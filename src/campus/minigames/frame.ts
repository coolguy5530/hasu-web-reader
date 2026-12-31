import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { CostumeKit } from "../../live/costumeKit";
import { disposeRoom } from "../../characters/room";
import { dataUrl } from "../../remoteAssets";
import type { CampusMember } from "../member";
import type { ScenarioData } from "../../types/scenario";
import { MinigameKeys } from "./frameParts.ts";
import { StoryScene } from "./storyScene.ts";

/**
 * The minigames' frame (hasu-campus M10, #36; a port of the Unity walk's CampusMinigame.cs): a minigame is a place of its
 * own that the walk enters by its place id (registerMinigame), and every minigame is treated alike. Entering builds it
 * (its set and cast, in a scene of its own: `build`), brings her into it and starts it (`begin`: she's held, the game
 * takes the keys); leaving tidies it (`cleanup`: her hand props and motion, the cast) and gives her back to the walk
 * where she was. Esc leaves it. Its keys, best score and the story's coordinates are in frameParts.ts.
 *
 * What the Unity walk did with its engine, done here as a page does it: the game draws its own scene with its own camera
 * (Unity took the walk's camera and gave it back; the walk's is left alone here), its set goes with its scene
 * (`dispose`), and the best score is kept in localStorage (PlayerPrefs).
 */

/** What a minigame needs from the walk (CampusStage gives it). */
export interface MinigameHost {
  readonly renderer: THREE.WebGLRenderer;
  readonly loader: GLTFLoader;
  readonly kit: CostumeKit;
  /** Her, the member you walk as. */
  readonly player: CampusMember;
  /** A member's names (English, and as the story's message window writes them), from the walk's data; null if it hasn't her. */
  member?(cid: number): { en: string; ja: string | null } | null;
  /** A phone (low memory): the smaller pictures, details hidden nearer (the lake's: referenceOutdoor.ts). */
  readonly coarse?: boolean;
  /** Whether something over the game has the keys (a menu or list open, a talk): the game's are off. */
  menuOpen(): boolean;
  /** Back to the campus (Esc, or Back on the result). */
  leave(): void;
}

/** A minigame: its place's scene and camera, built, started, stepped and tidied by MinigamePlace. */
export abstract class CampusMinigame {
  readonly scene = new THREE.Scene();
  /** The game's camera (the story's are 10° shots, CameraState.fov). */
  readonly camera = new THREE.PerspectiveCamera(10, 1, 0.05, 500);
  protected host!: MinigameHost;
  /**
   * The narrowest picture it's drawn in (width over height): a screen narrower draws it in a band of that shape across
   * the middle, black above and below (the story reader's 16:9 stage box, where the story's 10° shots were framed; a
   * phone held upright would otherwise see a sliver of them). Wider screens show more at the sides.
   */
  readonly minAspect: number = 16 / 9;

  /** Whether a round is under way (or its result is shown). */
  abstract get running(): boolean;
  /** Build the place (its set, its cast); false if it can't be. */
  protected abstract build(): Promise<boolean>;
  /** Start, with her in the place's scene. */
  abstract begin(): void;
  /** A frame of the game: dt (s) and its keys (null while something over it has them). */
  abstract update(dt: number, keys: MinigameKeys | null): void;
  /**
   * Done here: her hand props and motion, the HUD, and the cast freed and out of the scene (CampusMember.dispose: the
   * costume kit shares their textures, which `dispose` mustn't free). Also called after a build that failed or was left
   * behind, without `begin`.
   */
  abstract cleanup(): void;

  /** Draw a frame (the game's scene through its camera). */
  render(renderer: THREE.WebGLRenderer) {
    renderer.render(this.scene, this.camera);
  }

  /** Let the place's set go (what `cleanup` left in the scene: its props and pictures). */
  dispose() {
    disposeRoom(this.scene);
    this.scene.clear();
  }

  /** Left before its build finished (MinigamePlace.leave): stop what it's still loading (its cleanup comes after). */
  abandon() {}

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

/** A game's tidying and its set freed, whatever its cleanup throws. */
function tearDown(game: CampusMinigame) {
  try {
    game.cleanup();
  } catch (e) {
    console.warn("[campus] a minigame's cleanup:", e);
  } finally {
    game.dispose();
  }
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
  /** The game whose build is under way (leaving abandons it). */
  private building: CampusMinigame | null = null;

  constructor(host: MinigameHost) {
    this.host = host;
  }

  get active() {
    return this.game !== null;
  }

  /** Build the place `placeId` and start it; false if it has no game, the build failed or another place came first. */
  async enter(placeId: string): Promise<boolean> {
    const make = GAMES.get(placeId);
    if (!make) return false;
    this.leave();
    const token = ++this.token;
    const game = make();
    this.building = game;
    let ok = false;
    try {
      ok = await game.load(this.host);
    } catch (e) {
      console.warn(`[campus] ${placeId}:`, e);
    } finally {
      if (this.building === game) this.building = null;
    }
    if (!ok || token !== this.token) {
      tearDown(game);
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

  /** Draw the game, its camera fitted to the canvas (in a band across the middle where it's narrower than the game's minAspect). */
  render() {
    const game = this.game;
    if (!game) return;
    const r = this.host.renderer;
    const w = r.domElement.clientWidth || 1, h = r.domElement.clientHeight || 1;
    const band = w / h < game.minAspect ? Math.round(w / game.minAspect) : h;
    const aspect = w / band;
    if (game.camera.aspect !== aspect) {
      game.camera.aspect = aspect;
      game.camera.updateProjectionMatrix();
    }
    if (band === h) {
      game.render(r);
      return;
    }
    r.setScissorTest(false);
    r.setClearColor(0x000000, 1);
    r.clear();
    const y = Math.round((h - band) / 2);
    r.setViewport(0, y, w, band);
    r.setScissor(0, y, w, band);
    r.setScissorTest(true);
    try {
      game.render(r);
    } finally {
      r.setScissorTest(false);
      r.setViewport(0, 0, w, h);
    }
  }

  /** Leave the game (nothing if none): it tidies, and she's back where she was on the walk. */
  leave() {
    this.token++;
    this.building?.abandon();
    this.building = null;
    const game = this.game;
    if (!game) return;
    this.game = null;
    // her out of its scene first, so nothing of hers goes with its set
    const p = this.host.player, was = this.herWas;
    game.scene.remove(p.stand, p.shadow);
    was?.parent?.add(p.stand);
    was?.shadowParent?.add(p.shadow);
    if (was) p.placeAt(was.at, was.yaw);
    this.herWas = null;
    this.keys.clear();
    tearDown(game);
  }
}

/** A story part's staging (public/data/scenarios/<slug>.json); null if it didn't load. */
export async function loadStoryScene(slug: string): Promise<StoryScene | null> {
  try {
    const res = await fetch(dataUrl(`scenarios/${slug}.json`));
    if (!res.ok) throw new Error(`${res.status}`);
    return new StoryScene((await res.json()) as ScenarioData);
  } catch (e) {
    console.warn(`[campus] no scenario ${slug}:`, e);
    return null;
  }
}
