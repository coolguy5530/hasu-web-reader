/** The live's camera (QuestLive.unity, `Camera/LiveCamera`) and how it fits the screen (CameraAdjuster.Adjust, 0x427CFD0). */
import * as THREE from "three";

const Z = -35;
const FOV = 36;
/** CameraAdjuster's width / height: 1080 × 1920 */
const ASPECT = 1080 / 1920;

/** The camera's distance for a screen `aspect` (width / height). Larger groups (7 or more singers) pass -2 and -4. */
export function cameraZ(aspect: number, zAdd1 = 0, zAdd2 = 0): number {
  const r = aspect / ASPECT;
  if (r < 1) return Z / r + zAdd1;
  return Z + Z * (ASPECT - aspect) + zAdd1 + ((aspect - ASPECT) * zAdd2) / 0.1875;
}

/** Unity's z goes into the picture and three.js's comes out of it. The stage is flat drawings that never turn, so putting
 * things at -z (the camera too) is the whole conversion. */
export function liveCamera(): THREE.PerspectiveCamera {
  return new THREE.PerspectiveCamera(FOV, ASPECT, 0.1, 5000);
}

export function fitCamera(camera: THREE.PerspectiveCamera, aspect: number, zAdd1 = 0, zAdd2 = 0): void {
  camera.aspect = aspect;
  camera.position.set(0, 0, -cameraZ(aspect, zAdd1, zAdd2));
  camera.updateProjectionMatrix();
}
