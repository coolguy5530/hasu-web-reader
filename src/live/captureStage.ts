import type * as THREE from "three";

/**
 * What screenshots (screenshot.ts's captureStagePng, ScreenshotPopover) and MP4 export (videoExport.ts) need from a
 * stage: the Fes×LIVE viewer's LiveStage, or the Project SEKAI MV player's MvStage.
 */
export interface ShotStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  /** draw now; suppressBloom leaves out a pass a tiled shot's tiles would draw differently */
  renderOnce(opts?: { suppressBloom?: boolean }): void;
  /** back to the page's size after drawing at another */
  resize(): void;
}

export interface ExportStage extends ShotStage {
  getCameraSnapshot(): { position: [number, number, number]; target: [number, number, number]; fov: number };
  /** pose and draw the frame at time t (stepDt: the time since the last frame, for the cloth) */
  update(t: number, stepDt?: number): void;
  /** set while an export renders (LiveStage hides the wall-clock player character) */
  offline?: boolean;
}
