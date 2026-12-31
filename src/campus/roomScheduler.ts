/**
 * Which rooms are worth having on the GPU (port plan item 26, seamless doors): hoo-knows' campus archive's
 * `viewer/room-scheduler.js`, ported line for line with types (its owner's permission, D2; its comments kept). A door
 * counts by how soon you could be at it, and for more when you can see it. Nothing here touches three.js or the page
 * (roomScheduler.test.mjs).
 */

/** Doors farther off than this many seconds (see urgency()) are left alone. */
export const HORIZON = 7;
const UNSEEN = 1.5; // a door you cannot see counts as this much farther,
const KEEP = 0.65; // and one whose room is here already as nearer. KEEP * UNSEEN < 1: looking from one door to another as near does not make them take turns
const LEAD = 1.5; // s: about how long a room takes to load. By then you are that much farther from the doors you are walking away from
const VIEW = Math.cos(1); // in view: less than this angle off the middle
const TEXELS = [256, 512, 1024, 2048]; // the texture limits that stats.texels in the manifest is for (tools/measure-rooms.mjs)

/** A room's sizes as the manifest has them (`stats`). */
export interface RoomStats {
  stats?: { texels?: number[]; triangles?: number; textures?: number };
}

/** What a room takes on the GPU, in bytes, with textures of at most maxTex. */
export function roomBytes(meta: RoomStats, maxTex: number): number {
  const { texels = [], triangles = 50000, textures = 12 } = meta.stats ?? {}, i = TEXELS.findIndex((t) => t >= maxTex);
  return Math.round((texels[i < 0 ? 3 : i] ?? textures * maxTex * maxTex * 0.6) * 4 * (4 / 3) + triangles * 20);
}

/** Follows a walker: update(x, z, dt) -> { vx, vz } in m/s, smoothed. A jump counts as standing still. */
export function speedometer(): (x: number, z: number, dt: number) => { vx: number; vz: number } {
  let at: { x: number; z: number } | null = null, vx = 0, vz = 0;
  return (x, z, dt) => {
    const dx = at ? x - at.x : 0, dz = at ? z - at.z : 0;
    at = { x, z };
    if (dt > 0) {
      if (Math.hypot(dx, dz) > 20 * dt) { vx = 0; vz = 0; } // faster than anyone runs
      else { const k = 1 - Math.exp(-6 * dt); vx += (dx / dt - vx) * k; vz += (dz / dt - vz) * k; }
    }
    return { vx, vz };
  };
}

export interface Walker {
  x: number;
  z: number;
  /** The way she looks (rad, the reference's camera yaw: 0 looks −z). */
  yaw: number;
  vx: number;
  vz: number;
}

/**
 * How soon you could be at a door. you: { x, z, yaw, vx, vz }; door: { x, z, nx, nz } with the heading that points out of it, to your side; walk: the speed you walk at.
 * clear(): whether nothing stands between you and it; asked only if that makes a difference.
 * Returns { seconds, seen, score }: the lower the score, the sooner its room is needed.
 */
export function urgency(you: Walker, door: { x: number; z: number; nx: number; nz: number }, walk: number, clear: () => boolean = () => true) {
  const dx = door.x - you.x, dz = door.z - you.z, d = Math.hypot(dx, dz) || 1e-3, ux = dx / d, uz = dz / d;
  const towards = you.vx * ux + you.vz * uz, seconds = d / Math.max(walk, towards) + (Math.max(0, -towards) * LEAD) / walk;
  const ahead = -Math.sin(you.yaw) * ux - Math.cos(you.yaw) * uz > VIEW, front = ux * door.nx + uz * door.nz < 0;
  const seen = d < 1.5 || (ahead && front && clear());
  return { seconds, seen, score: seconds * (seen ? 1 : UNSEEN) };
}

/** What's wanted, as byUrgency and share take it. */
export interface Want {
  key: string;
  score: number;
  must: boolean;
  /** Whether it's here (or coming). */
  have?: boolean;
  /** The bytes it takes at each size of its textures, from small to large. */
  costs: number[];
  /** The one it has now, or −1 when it isn't here. */
  size: number;
  /** As large as it goes before anyone else gets anything: the room you're in. */
  first?: boolean;
}

/** Sorts what is wanted, the most urgent first: what must be here, then by score. */
export const byUrgency = <T extends Want>(list: readonly T[]): T[] =>
  [...list].sort((a, b) => (b.must ? 1 : 0) - (a.must ? 1 : 0) || a.score * (a.have ? KEEP : 1) - b.score * (b.have ? KEEP : 1));

/**
 * Shares out the memory. list, the most urgent first: { key, must, costs (the bytes it takes at each size of its textures, from small to large), size (the one it has now, or
 * -1 when it is not here), first (as large as it goes before anyone else gets anything: the room you are in) }.
 * Everyone keeps what it has or gets the smallest, as far as it goes; what is left makes the nearest larger, by one size at a time.
 * Returns Map key -> size; whoever is not in it has to wait, or to go. If someone has to and it helps, those that are here give up size, too.
 */
export function share(list: readonly Want[], limits: { bytes: number; rooms: number }): Map<string, number> {
  const kept = shareOut(list, limits, false);
  if (kept.size === list.length) return kept;
  const tight = shareOut(list, limits, true), other = list.find((w) => kept.has(w.key) !== tight.has(w.key));
  return other && tight.has(other.key) ? tight : kept;
}

function shareOut(list: readonly Want[], { bytes, rooms }: { bytes: number; rooms: number }, shrink: boolean): Map<string, number> {
  const out = new Map<string, number>(), got: Want[] = [];
  for (const w of list) {
    const size = w.first ? w.costs.length - 1 : shrink ? 0 : Math.max(0, w.size), cost = w.costs[size];
    if (!w.must && (cost > bytes || rooms < 1)) continue;
    bytes -= cost; rooms--;
    out.set(w.key, size); got.push(w);
  }
  for (let size = 1; got.some((w) => w.costs.length > size); size++) for (const w of got) {
    const more = w.costs[size] - w.costs[size - 1];
    if (out.get(w.key) === size - 1 && more <= bytes) { bytes -= more; out.set(w.key, size); }
  }
  return out;
}
