import * as THREE from "three";
import { STAIR_HANDOFFS, type Frame, type StairHandoff } from "./suiteLayout.ts";

/**
 * The stairs of a building (seamless doors, port plan item 26, parts 2 and 3; suiteStream.ts), as the reference's
 * `suite-manager.js` has them. Open stairs (`suite-layout.js` `passage: true`: the club building's lobby up to the 2F
 * hallway, P1, and the classroom corridor up the school stairs, U) have neither frame nor leaf: the two rooms a passage
 * joins are drawn in one scene, together. The dorm's stairs join two suites (its 1F and 2F, `STAIR_HANDOFFS`): the room
 * at the other end, of the other suite, is a guest in the one she's in, placed where its stairs meet, and on the stairs
 * she's handed over to its suite. Either way what stands in a room where its stairs lead on (the cap over the club
 * lobby's stairwell, the school stairs' painted way into the corridor, the dorm stairs' painted 2F corridor) goes while
 * the room they lead to is here. No WebGL here, so it's tested on its own (stairs.test.mjs).
 */

/** What stands in a room where its open stairs lead on (the reference's `_openStairs`), by its mesh's name. */
export const STAIR_CAPS: ReadonlySet<string> = new Set(["Club1F_StairwellCap", "portal_U"]);

/**
 * Pictures of where a room's stairs lead, part of a larger mesh (the reference's `_splitStairPicture`): the dorm stairs
 * end in a painting of the 2F corridor, its triangles those with every corner on the plane x = −1.25 (2 cm either way)
 * between y 3.4 and 6, in the room's own space.
 */
const STAIR_PICTURES: Record<string, { x: number; y: [number, number] }> = { dorm_stair: { x: -1.25, y: [3.4, 6] } };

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
 * A cap: its box in its room's own space, `CAP_PAD` larger, whether it lies level (the lobby's) or stands (the painted
 * ways), and how it's shown or hidden. Each is flat (the meshes are 4-vertex quads, the picture lies in one plane;
 * measured 2026-12-31), so a cap has no edges of another lie.
 */
export interface StairCap {
  box: THREE.Box3;
  level: boolean;
  show: (shown: boolean) => void;
}

/**
 * A room's caps (STAIR_CAPS, and its STAIR_PICTURES by its scene id) in its group's own space: while its stairs are
 * open, a surface of one isn't there to stand on, walk into or stop the camera (they're still in the room's Ground,
 * built as it loaded). A picture's triangles are moved to the end of its mesh's index, so they can be left out of what's
 * drawn (its draw range), as the reference does before its first upload; here the index is uploaded again.
 */
export function stairCaps(group: THREE.Object3D, sceneId = ""): StairCap[] {
  group.updateMatrixWorld(true);
  const toGroup = group.matrixWorld.clone().invert(), m = new THREE.Matrix4(), size = new THREE.Vector3(), out: StairCap[] = [];
  const add = (box: THREE.Box3, show: StairCap["show"]) => {
    box.getSize(size);
    out.push({ box: box.expandByScalar(CAP_PAD), level: size.y < Math.min(size.x, size.z), show });
  };
  const picture = STAIR_PICTURES[sceneId];
  const v = new THREE.Vector3();
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    m.multiplyMatrices(toGroup, mesh.matrixWorld);
    if (STAIR_CAPS.has(mesh.name)) {
      mesh.geometry.computeBoundingBox();
      add(mesh.geometry.boundingBox!.clone().applyMatrix4(m), (shown) => { mesh.visible = shown; });
      return;
    }
    const g = mesh.geometry, pos = g.getAttribute("position"), index = g.getIndex();
    if (!picture || !pos || !index || g.groups.length > 1) return;
    const ix = index.array, rest: number[] = [], painted: number[] = [], box = new THREE.Box3();
    for (let i = 0; i + 2 < ix.length; i += 3) {
      const on = [0, 1, 2].every((k) => {
        v.fromBufferAttribute(pos, ix[i + k]).applyMatrix4(m);
        return Math.abs(v.x - picture.x) < 0.02 && v.y > picture.y[0] && v.y < picture.y[1];
      });
      (on ? painted : rest).push(ix[i], ix[i + 1], ix[i + 2]);
      if (on) for (let k = 0; k < 3; k++) box.expandByPoint(v.fromBufferAttribute(pos, ix[i + k]).applyMatrix4(m));
    }
    if (!painted.length) return;
    ix.set(rest);
    ix.set(painted, rest.length);
    index.needsUpdate = true;
    const without = rest.length;
    add(box, (shown) => g.setDrawRange(0, shown ? Infinity : without));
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
  for (const c of caps) c.show(!open);
}

// ---- the dorm's stairs: a hand-off between two suites -----------------------------------------------------------------

/** The stairs from a suite to another (STAIR_HANDOFFS), as seen from it: up from its lower one, down from its upper. */
export interface StairsAway {
  handoff: StairHandoff;
  dir: "up" | "down";
  /** This suite's room at the stairs, and the other suite's. */
  mine: string;
  theirs: string;
  otherSuite: string;
}

/** The stairs that lead from a suite to another, or null (one at most: the dorm's). */
export function stairsAway(suiteId: string): StairsAway | null {
  for (const h of STAIR_HANDOFFS) {
    if (suiteId === h.lowerSuite) return { handoff: h, dir: "up", mine: h.lowerMember, theirs: h.upperMember, otherSuite: h.upperSuite };
    if (suiteId === h.upperSuite) return { handoff: h, dir: "down", mine: h.upperMember, theirs: h.lowerMember, otherSuite: h.lowerSuite };
  }
  return null;
}

/**
 * Where the other suite's room at the stairs stands in this suite's space (the reference's `_makeGuest`): sharing this
 * suite's room's own x, z and turn, `deltaY` higher going up or lower going down. `mine`: that room's frame in this suite.
 */
export function guestFrame(away: StairsAway, mine: Frame): Frame {
  const dY = Math.abs(away.handoff.deltaY);
  return { x: mine.x, y: mine.y + (away.dir === "up" ? dY : -dY), z: mine.z, yaw: mine.yaw };
}

/**
 * Whether feet at (x, y, z), in the room at the stairs' own space, are where she's handed over (the reference's
 * `_handoffs` inZone): in the zone, or anyone who ran past it before the other room was there, past the other floor's
 * level less a metre.
 */
export function inHandoffZone(away: StairsAway, x: number, y: number, z: number): boolean {
  const h = away.handoff, dY = Math.abs(h.deltaY);
  return away.dir === "up" ? h.upZone(x, y, z) || y > dY - 1 : h.downZone(x, y, z) || y < 1 - dY;
}
