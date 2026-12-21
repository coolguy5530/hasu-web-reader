import * as THREE from "three";

/**
 * Several members on the character viewer's stage: lining them up, a box round all of them for a shot (as
 * CharacterStage.frame fits one member's), and who dances which recorded part when a live is danced by several.
 */

/** How far apart members stand (m): CharacterStage's MEMBER_SPACING, Cleista's 0.62 m with room for skirts. */
export const LINE_SPACING = 0.7;

/**
 * Line up: n members in a row across the floor, evenly spaced, centred on the stage's middle, all facing the camera's
 * front (yaw 0, +z), each at the height she's lifted to (`lifts`, in the bar's order).
 */
export function lineUpPlaces(lifts: number[]): { x: number; z: number; yaw: number; y: number }[] {
  const n = lifts.length;
  return lifts.map((y, i) => ({ x: (i - (n - 1) / 2) * LINE_SPACING, z: 0, yaw: 0, y }));
}

/** One member's box for a shot (CharacterStage.shotBox): its centre, its height span and the width it needs (m). */
export interface ShotBox {
  center: THREE.Vector3;
  height: number;
  width: number;
}

/**
 * A box round several members' boxes as the camera looking along `dir` (from the target to the camera) sees them:
 * from the lowest foot to the highest head, across the view from the leftmost member's edge to the rightmost's, centred
 * between them in depth. `depth` is how far the nearest member's box stands in front of that centre, which the camera
 * has to back off by so she fits too (she's nearer, so she looks bigger).
 */
export function groupBox(boxes: ShotBox[], dir: THREE.Vector3): ShotBox & { depth: number } {
  const toward = new THREE.Vector3(dir.x, 0, dir.z);
  if (toward.lengthSq() < 1e-8) toward.set(0, 0, 1);
  toward.normalize();
  // the viewer's right across the floor
  const across = new THREE.Vector3(-toward.z, 0, toward.x).negate();
  let lo = Infinity, hi = -Infinity, left = Infinity, right = -Infinity, near = -Infinity, far = Infinity;
  for (const b of boxes) {
    lo = Math.min(lo, b.center.y - b.height / 2);
    hi = Math.max(hi, b.center.y + b.height / 2);
    const a = b.center.dot(across);
    left = Math.min(left, a - b.width / 2);
    right = Math.max(right, a + b.width / 2);
    const d = b.center.dot(toward);
    near = Math.max(near, d + b.width / 2);
    far = Math.min(far, d - b.width / 2);
  }
  const midA = (left + right) / 2;
  const midD = (near + far) / 2;
  const center = across.clone().multiplyScalar(midA).addScaledVector(toward, midD);
  center.y = (lo + hi) / 2;
  return { center, height: hi - lo, width: right - left, depth: Math.max(0, near - midD) };
}

/**
 * Who dances which part of a live's song: `recorded`, the members whose motion the live recorded (cids, in its
 * order); `members`, the members on the stage in the bar's order (her actor id and her character, the face shown);
 * `fixed`, parts already settled (the chosen member's pick); `previous`, the parts they had in this live before. Each
 * of the others keeps her part from before if it's free, else takes her own if she performed in it, else the first
 * part no one has; with none left she dances nothing (she keeps her story motion).
 */
export function assignParts(
  recorded: number[],
  members: { id: string; cid: number | null }[],
  fixed: Record<string, number>,
  previous: Record<string, number> = {},
): Record<string, number> {
  const parts: Record<string, number> = {};
  const taken = new Set<number>();
  for (const [id, by] of Object.entries(fixed)) {
    if (!recorded.includes(by) || !members.some((m) => m.id === id)) continue;
    parts[id] = by;
    taken.add(by);
  }
  const free = (by: number | null | undefined): by is number => by != null && recorded.includes(by) && !taken.has(by);
  // her part from before first, then her own, for everyone, before anyone takes a stranger's
  const rest = members.filter((m) => parts[m.id] === undefined);
  for (const pass of [(m: (typeof rest)[number]) => previous[m.id], (m: (typeof rest)[number]) => m.cid]) {
    for (const m of rest) {
      if (parts[m.id] !== undefined) continue;
      const by = pass(m);
      if (free(by)) {
        parts[m.id] = by;
        taken.add(by);
      }
    }
  }
  for (const m of rest) {
    if (parts[m.id] !== undefined) continue;
    const by = recorded.find((c) => !taken.has(c));
    if (by === undefined) break;
    parts[m.id] = by;
    taken.add(by);
  }
  return parts;
}

/** A member coming on while the song plays: her own part if she performed in it and no one dances it, else the first free one. */
export function joinPart(recorded: number[], parts: Record<string, number>, cid: number | null): number | undefined {
  const taken = new Set(Object.values(parts));
  return cid !== null && recorded.includes(cid) && !taken.has(cid) ? cid : recorded.find((c) => !taken.has(c));
}

/**
 * Member `id` takes part `by` (the Lives window's "Whose part"): whoever danced it takes the part `id` had, or, if she
 * had none, the first part no one has (else she stops dancing).
 */
export function switchPart(recorded: number[], parts: Record<string, number>, id: string, by: number): Record<string, number> {
  const out = { ...parts };
  const had = out[id];
  out[id] = by;
  const holder = Object.keys(out).find((k) => k !== id && out[k] === by);
  if (holder) {
    if (had !== undefined) out[holder] = had;
    else {
      const taken = new Set(Object.values(out));
      const spare = recorded.find((c) => !taken.has(c));
      if (spare !== undefined) out[holder] = spare;
      else delete out[holder];
    }
  }
  return out;
}
