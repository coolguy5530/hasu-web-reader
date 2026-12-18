import * as THREE from "three";

/**
 * The story's still pictures (`[一枚絵口パク開始/移動/ズーム/終了]`, OnePictureLipSync*Command, 5.1.0).
 *
 * The game instantiates the still's UI prefab under `StoryTransitionWindow`'s `OnePictureLipSync` node, the centre of a
 * 1920 x 1080 canvas rect over the 3D view (resources.assets). The prefab is one `Image` of a fixed size (canvas
 * units) centred on its root; 移動 tweens the root's anchoredPosition (`StoryUILipSync.LipSyncMove`: DOAnchorPos) and
 * ズーム its localScale (`LipSyncZoom`: DOScale), with the command's ease (1 Linear, otherwise OutQuad). The prefabs'
 * lip-sync and eye-patch lists are all empty, so nothing animates inside the picture (scripts/export_stills.py).
 *
 * Drawn after the 3D view (and its depth of field: it's UI), in canvas units matched to the view's height like the
 * story camera's vertical field of view.
 */

export interface StillState {
  name: string;
  url: string;
  /** the Image's size in canvas units */
  size: [number, number];
  /** the root's anchoredPosition (canvas units, y up) */
  position: [number, number];
  scale: [number, number];
}

/** the canvas rect the still sits on: 1920 x 1080, so half its height is 540 units */
const HALF_HEIGHT = 540;

/** The DOTween ease of the story's tweens (CameraMoveCommand / CameraRotateCommand / BackgroundMoveCommand.TweenEase,
 * 5.1.0 RVAs 0x413004C / 0x4130740 / 0x412D618, and the still's OnePictureLipSyncMoveCommand.Move, RVA 0x413D6A4): the
 * command's easing 1 is Linear; 0 is OutQuad, and anything else Ease.Unset, DOTween's default, OutQuad. */
export const storyEase = (t: number, easing?: number) => (easing === 1 ? t : 1 - (1 - t) * (1 - t));

interface Tween {
  from: [number, number];
  to: [number, number];
  start: number;
  dur: number;
  ease: number;
}

export class StoryStill {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-HALF_HEIGHT, HALF_HEIGHT, HALF_HEIGHT, -HALF_HEIGHT, -1, 1);
  private readonly material = new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false });
  private readonly mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
  private size: [number, number] = [1, 1];
  private pos: Tween = { from: [0, 0], to: [0, 0], start: 0, dur: 0, ease: 0 };
  private scl: Tween = { from: [1, 1], to: [1, 1], start: 0, dur: 0, ease: 0 };
  private url: string | null = null;

  constructor(private readonly loadTexture: (url: string) => THREE.Texture) {
    this.mesh.visible = false;
    this.scene.add(this.mesh);
  }

  /**
   * Show `state` at once (a line's snapshot, 開始), or hide the still for null (終了). With `keepRunning` (a line reached
   * in order) a move or zoom still on its way to the snapshot's values keeps going: a 30 s pan spans lines, and the
   * snapshot holds its end value.
   */
  set(state: StillState | null, keepRunning = false): void {
    if (
      keepRunning && state && state.url === this.url && this.mesh.visible &&
      same(this.pos.to, state.position) && same(this.scl.to, state.scale)
    ) {
      return;
    }
    if (!state) {
      this.mesh.visible = false;
      this.url = null;
      return;
    }
    if (state.url !== this.url) {
      this.material.map = this.loadTexture(state.url);
      this.material.needsUpdate = true;
      this.url = state.url;
    }
    this.size = [state.size[0], state.size[1]];
    this.pos = { from: [...state.position], to: [...state.position], start: 0, dur: 0, ease: 0 };
    this.scl = { from: [...state.scale], to: [...state.scale], start: 0, dur: 0, ease: 0 };
    this.mesh.visible = true;
  }

  /** 移動 / ズーム: tween from where the still is now, as DOTween does from the current value. */
  tween(kind: "position" | "scale", to: [number, number], durationSec: number, easing: number, now: number): void {
    if (!this.mesh.visible) return;
    const tw = kind === "position" ? this.pos : this.scl;
    const from = this.value(tw, now);
    const next: Tween = { from, to: [to[0], to[1]], start: now, dur: durationSec, ease: easing };
    if (kind === "position") this.pos = next;
    else this.scl = next;
  }

  private value(tw: Tween, now: number): [number, number] {
    if (tw.dur <= 0.001) return [tw.to[0], tw.to[1]];
    const t = Math.min(1, Math.max(0, (now - tw.start) / tw.dur));
    const k = storyEase(t, tw.ease);
    return [tw.from[0] + (tw.to[0] - tw.from[0]) * k, tw.from[1] + (tw.to[1] - tw.from[1]) * k];
  }

  /** Draw over what's on the canvas; `aspect` is the view's width / height. */
  render(renderer: THREE.WebGLRenderer, aspect: number, now: number): void {
    if (!this.mesh.visible || !this.material.map?.image) return;
    const [x, y] = this.value(this.pos, now);
    const [sx, sy] = this.value(this.scl, now);
    this.mesh.position.set(x, y, 0);
    this.mesh.scale.set(this.size[0] * sx, this.size[1] * sy, 1);
    const halfWidth = HALF_HEIGHT * aspect;
    if (this.camera.right !== halfWidth) {
      this.camera.left = -halfWidth;
      this.camera.right = halfWidth;
      this.camera.updateProjectionMatrix();
    }
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.scene, this.camera);
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

const same = (a: [number, number], b: [number, number]) => a[0] === b[0] && a[1] === b[1];
