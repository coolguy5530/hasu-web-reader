import * as THREE from "three";

/**
 * The open stairs of a building (seamless doors, port plan item 26, part 2; suiteStream.ts): the reference's passages
 * (`suite-layout.js` `passage: true`: the club building's lobby up to the 2F hallway, P1, and the classroom corridor up
 * the school stairs, U), which have neither frame nor leaf. As the reference's `suite-manager.js` has them, the two rooms
 * a passage joins are drawn in one scene, together, and what stands in a room where its stairs lead on (the cap over the
 * club lobby's stairwell, the school stairs' painted way into the corridor) goes while the room they lead to is here.
 * No WebGL here, so it's tested on its own (stairs.test.mjs).
 */

/** What stands in a room where its open stairs lead on (the reference's `_openStairs`), by its mesh's name. */
export const STAIR_CAPS: ReadonlySet<string> = new Set(["Club1F_StairwellCap", "portal_U"]);

/** A door of a suite as far as its stairs go. */
interface Way {
  passage: boolean;
  a: { room: string };
  b: { room: string };
}

/** The room up or down the open stairs of a room (the reference's `_partner`), or null: a room has one flight at most. */
export function stairPartner(doors: readonly Way[], slot: string): string | null {
  for (const d of doors) {
    if (!d.passage) continue;
    if (d.a.room === slot) return d.b.room;
    if (d.b.room === slot) return d.a.room;
  }
  return null;
}

/** How far round a cap a surface counts as the cap's (m). */
const CAP_PAD = 0.05;

/**
 * A cap: its mesh, its box in its room's own space, `CAP_PAD` larger, and whether it lies level (the lobby's) or stands
 * (the painted way). Both are flat quads (4 vertices; measured 2026-12-31), so a cap has no edges of another lie.
 */
export interface StairCap {
  mesh: THREE.Mesh;
  box: THREE.Box3;
  level: boolean;
}

/**
 * A room's caps (STAIR_CAPS) in its group's own space: while its stairs are open, a surface of one isn't there to stand
 * on, walk into or stop the camera (they're still in the room's Ground, built as it loaded).
 */
export function stairCaps(group: THREE.Object3D): StairCap[] {
  group.updateMatrixWorld(true);
  const toGroup = group.matrixWorld.clone().invert(), m = new THREE.Matrix4(), size = new THREE.Vector3(), out: StairCap[] = [];
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !STAIR_CAPS.has(mesh.name)) return;
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox!.clone().applyMatrix4(m.multiplyMatrices(toGroup, mesh.matrixWorld));
    box.getSize(size);
    out.push({ mesh, box: box.expandByScalar(CAP_PAD), level: size.y < Math.min(size.x, size.z) });
  });
  return out;
}

/**
 * Whether a surface's point (its room's own space) is a cap's: in its box and lying as it does, a level hit for a level
 * cap and a steep one for a standing cap (so the floor under the school stairs' painted way still carries her).
 */
export function onCap(caps: readonly StairCap[], p: THREE.Vector3, level: boolean): boolean {
  return caps.some((c) => c.level === level && c.box.containsPoint(p));
}

/** Shows a room's caps (its stairs shut) or hides them (open: the room they lead to is here). */
export function openStairs(caps: readonly StairCap[], open: boolean) {
  for (const c of caps) c.mesh.visible = !open;
}
