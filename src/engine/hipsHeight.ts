import * as THREE from "three";

/**
 * Height of the model's `*_Hips` bone above its root in the rest pose. The first call caches it
 * in `root.userData`, so call it on a costume before any animation moves the hips.
 */
export function restHipsHeight(root: THREE.Object3D): number | null {
  const cached = root.userData.restHipsHeight;
  if (typeof cached === "number") return cached;
  const found: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (obj.name.endsWith("_Hips")) found.push(obj);
  });
  if (!found.length) return null;
  root.updateWorldMatrix(true, true);
  const height = root.worldToLocal(found[0].getWorldPosition(new THREE.Vector3())).y;
  root.userData.restHipsHeight = height;
  return height;
}
