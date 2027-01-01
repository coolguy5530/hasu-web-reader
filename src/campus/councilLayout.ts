/**
 * The student council room's measures and doors (councilRoom.ts draws it; doors.ts, places.ts and Places read these),
 * without three.js. Unity's space (the Unity walk's `CouncilInterior`, `CampusHallway`), and the site's: x mirrored.
 */

/** The room's half width (x) and depth (z), its height (m, Unity's space). */
export const COUNCIL_X = 3.5, COUNCIL_Z = 3.75, COUNCIL_H = 2.8;
/** The side walls' depth, the sliding doors' wall's x, the doorway's z and width (CouncilInterior). */
export const WALL_DEPTH = 0.56, WALL_X = COUNCIL_X - 0.2, DOOR_Z = -2.32, DOOR_WIDTH = 1.92;
/** The sliding doors' face, inside the room (Unity's x). */
export const DOOR_FACE = WALL_X - WALL_DEPTH / 2;

/** Where she comes in (the site's space): 0.87 m inside the doors' face, facing in (CouncilInterior.Entry). */
export const COUNCIL_ENTRY = { x: -(DOOR_FACE - 0.87), y: 0, z: DOOR_Z, yaw: Math.PI / 2 };
/**
 * The way back to the hallway (the site's space): the doors' face, and where she's by it (CouncilInterior.ByDoor: within
 * 0.6 m of the face, and along it the doorway's width and 9 cm), as x, z bounds.
 */
export const COUNCIL_WAY_OUT = {
  at: { x: -DOOR_FACE, y: 0, z: DOOR_Z },
  zone: [-WALL_X, DOOR_Z - DOOR_WIDTH / 2 - 0.09, -(DOOR_FACE - 0.6), DOOR_Z + DOOR_WIDTH / 2 + 0.09] as [number, number, number, number],
};

/** The council room's door in the 2F hallway (Unity's space: `CampusHallway.CouncilDoor`), its reach, the step out of it. */
const HALLWAY_DOOR_UNITY = { x: 10.915, z: 1.6 };
export const HALLWAY_DOOR = {
  at: { x: -HALLWAY_DOOR_UNITY.x, y: 0, z: HALLWAY_DOOR_UNITY.z },
  /** How near (on the flat) she opens it (`CampusHallway.Door.Reach`). */
  reach: 1.35,
  /** Where she steps out to: 1.05 m into the hallway (the Unity walk's threshold, `Vector3.back * 1.05`), facing along it. */
  out: { x: -HALLWAY_DOOR_UNITY.x, y: 0, z: HALLWAY_DOOR_UNITY.z - 1.05, yaw: Math.PI / 2 },
  /** The 生徒会室 plaque's middle: 0.70 m along the wall from the door, 1.64 m up, 5.5 cm off the wall (Unity's space). */
  plaque: { x: HALLWAY_DOOR_UNITY.x - 0.7, y: 1.64, z: HALLWAY_DOOR_UNITY.z + 0.055 },
};

/**
 * `new System.Random(seed).NextDouble` as Mono's (and .NET's seeded) one runs: Knuth's subtractive generator from the
 * .NET reference source (`Random(int)`, `InternalSample`), so the plant's leaves lie as the Unity walk's do.
 */
export function dotnetRandom(seed: number): () => number {
  const MBIG = 2147483647, MSEED = 161803398, a = new Array<number>(56).fill(0);
  let mj = MSEED - (seed === -2147483648 ? MBIG : Math.abs(seed)), mk = 1;
  a[55] = mj;
  for (let i = 1; i < 55; i++) {
    const ii = (21 * i) % 55;
    a[ii] = mk;
    mk = mj - mk;
    if (mk < 0) mk += MBIG;
    mj = a[ii];
  }
  for (let k = 1; k < 5; k++) for (let i = 1; i < 56; i++) {
    a[i] -= a[1 + ((i + 30) % 55)];
    if (a[i] < 0) a[i] += MBIG;
  }
  let inext = 0, inextp = 21;
  return () => {
    if (++inext >= 56) inext = 1;
    if (++inextp >= 56) inextp = 1;
    let r = a[inext] - a[inextp];
    if (r === MBIG) r--;
    if (r < 0) r += MBIG;
    a[inext] = r;
    return r * (1 / MBIG);
  };
}
