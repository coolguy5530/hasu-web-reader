import type * as THREE from "three";

/** Whether `o` is in the subtree of one of `roots` (headGraft.ts, the UTJ springs' seatedDrape). */
export function inSubtree(o: THREE.Object3D, roots: Iterable<THREE.Object3D>): boolean {
  const set = roots instanceof Set ? roots : new Set(roots);
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (set.has(p)) return true;
  return false;
}
