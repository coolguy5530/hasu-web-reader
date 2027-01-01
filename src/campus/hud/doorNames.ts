/**
 * Which door names the HUD shows (CampusHud.LateUpdate): at most one on each half of the screen, the nearest door, stair
 * sign or minigame host in view on that half within reach, so looking down a corridor doesn't stack its labels. They're
 * hints: E and the prompt go by what's here, not by these.
 */

/** Something with a name over it: where it stands (its floor) and the words. */
export interface CampusSign {
  at: { x: number; y: number; z: number };
  name: string;
}

/** A name to show: its words and where, in % of the screen from its top left (the label's bottom middle). */
export interface PlacedName {
  name: string;
  left: number;
  top: number;
}

/**
 * How near a sign has to be, in metres: on the campus and in a room. (Unity compares these to the squared distance,
 * 100 and 64: 10 m and 8 m.)
 */
export const SIGN_REACH = { campus: 10, room: 8 };
/** How high over its floor a name hangs (m). */
export const SIGN_HEIGHT = 2.03;
/** Where on the screen a name may be (0-1 across, and up from the bottom): not under the corners' buttons. */
const VIEW = { left: 0.08, right: 0.92, bottom: 0.16, top: 0.91 };

/**
 * The names to show: `project` takes a point in the stage's space to the screen (x 0-1 across, y 0-1 up from the
 * bottom, z > 0 in front of the camera, as Unity's WorldToViewportPoint), `from` is where she stands.
 */
export function pickSignNames(
  signs: readonly CampusSign[],
  from: { x: number; y: number; z: number },
  project: (x: number, y: number, z: number) => { x: number; y: number; z: number },
  reach: number,
): PlacedName[] {
  const best: ({ sign: CampusSign; d: number; x: number; y: number } | null)[] = [null, null];
  const limit = reach * reach;
  for (const sign of signs) {
    const dx = sign.at.x - from.x, dy = sign.at.y - from.y, dz = sign.at.z - from.z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d >= limit) continue;
    const p = project(sign.at.x, sign.at.y + SIGN_HEIGHT, sign.at.z);
    if (p.z <= 0 || p.y < VIEW.bottom || p.y > VIEW.top || p.x < VIEW.left || p.x > VIEW.right) continue;
    const side = p.x < 0.5 ? 0 : 1;
    const held = best[side];
    if (held && d >= held.d) continue;
    best[side] = { sign, d, x: p.x, y: p.y };
  }
  return best.flatMap((b) => (b ? [{ name: b.sign.name, left: b.x * 100, top: (1 - b.y) * 100 }] : []));
}
