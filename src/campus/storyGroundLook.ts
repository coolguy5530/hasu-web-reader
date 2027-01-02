/**
 * The story ground's rules and numbers (the Unity walk's `CampusStoryGround` and hasu-campus's `tools/make_collision.py`
 * cut; storyGround.ts lays it). Pure: tested in node (storyGround.test.mjs).
 *
 * The story's courtyard sets (ppadv139/153/154) are stage 38's lit main ground in front of the school in far more detail,
 * and its gate sets (ppadv164/165/166) the gate road. Where they stand on stage 38 was fitted by the Unity walk from our
 * exports (ICP; docs/data-not-from-the-dump.md). Spaces here are glTF's (the site's: Unity's x mirrored).
 */
import type { DaySlot } from "./schedule";
import type { Season } from "./season";

/**
 * The versions a month lays at an hour (`CampusStoryGround.VersionsOf`): the courtyard's, and the gate's (null: stage 38's
 * own). By day in December and February the courtyard is the story's snowy one (157), beside stage 38's snow: the Unity
 * walk's green one (139) stood out against it. The story has no snowy evening or night courtyard.
 */
export function versionsOf(season: Season, slot: DaySlot): { courtyard: string; gate: string | null } {
  const winter = season === "winterDec" || season === "winterFeb";
  const courtyard = slot === "Night" ? "ppadv154_courtyard_night" : slot === "AfterSchool" ? "ppadv153_courtyard_evening"
    : winter ? "ppadv157_courtyard_snow" : "ppadv139_courtyard";
  const gate = slot === "Night"
    ? (season === "winterFeb" ? "ppadv166_schoolgate_snow_night" : null)
    : season === "spring" || season === "springMar" ? "ppadv164_schoolgate_spring"
    : winter ? null
    : "ppadv165_schoolgate_normal";
  return { courtyard, gate };
}

/** Which versions are laid, as one key ("ppadv139_courtyard/38": the gate stage 38's own). */
export const keyOf = (v: { courtyard: string; gate: string | null }) => `${v.courtyard}/${v.gate ?? "38"}`;

/** Whether the courtyard's sky is up (day or evening) instead of stage 38's night. */
export const daySkyAt = (slot: DaySlot) => slot !== "Night";

/**
 * Where a set's root stands on stage 38, in glTF space (`CampusStoryGround`'s frames, x mirrored and the turn reversed,
 * as make_collision.py's FRAMES), and its own pieces the walk hides (paths under its scene root: the gate set models the
 * courtyard side coarsely and rings it with far trees; the courtyard set has a row of the avenue's trees). The gate's
 * `lamp` is one mesh of the school front's lamps, steps and rails (world z −22 to 17, on the courtyard's ground): a second,
 * wider flight over the courtyard's steps up to the school's door, and a second pair of lamps on its lawn. Ours, not the
 * Unity walk's (2026-12-31, seen from the walk). The walk's copies of the sets (`3d/ppadv-campus/`) are cut without them
 * (scripts/make_campus_story_sets.py, whose lists hold these: storyGround.test.mjs), so they're hidden only in a full set.
 */
export const FRAMES = {
  courtyard: { at: [-35.532, -4.497, 35.865] as const, yaw: -77.351, hide: ["trees/tree_big"] },
  gate: { at: [0.057, -1.268, 6.174] as const, yaw: 0, hide: ["shcool", "watari", "lamp", "trees/tree", "trees/tree_far"] },
};

/**
 * The courtyard set's far trees, the story's backdrop: about 155 crossed cards, 2.5 by 6.6 m, standing on the ground in a
 * ring out to about 130 m from it. Hidden while the reference's campus stands (#1059, the user 2027-01-01), which has its
 * own trees, car parks and walls where they stand: she walked through a card and the follow camera stood in it. Ours, not
 * the Unity walk's (it had no reference campus). The walk's copies keep them, for when it doesn't stand.
 */
export const COURTYARD_FAR_TREES = "trees/tree_far";

/** Stage 38's pieces the courtyard set stands in for: [group under Sc_bg038_Gakuen_all_00, name; null for the whole group]. */
export const UNDER_COURTYARD: readonly [string, string | null][] = [
  ["ground", "Ground_main"], ["ground", "Ground_main_kaidan"], ["ground", "Ground_main_nakaniwa"], ["ground", "Ground_main_Snow"],
  ["kousya", null], ["snow_kousya", null],
  ["prop", "bush"], ["prop", "polelight_plane"], ["prop", "tesuri"], ["prop", "tree_cross"], ["prop", "ueki_plane"],
  ["tyuukei", "06_watarirouka"], ["enkei", "tree_flat"],
  // the gate road's snow along the school's front (x −19 to 40, z 3 to 13: all of it on the courtyard's ground, half
  // under it), which stage 38's own gate (December and February by day, most nights) left as mounds across the courtyard
  ["snow_seimon", "snow_seimon002"],
];
/**
 * And the school's dark see-through shadow cards, laid on its walls and arcade, beside the groups (not under them, so not
 * pieces): on the courtyard set's school they floated off its walls as a ghost of the bell tower and the wings. Ours.
 */
export const SCHOOL_SHADOWS: readonly string[] = ["Sc_bg038_kousyaShadow", "Sc_bg038_PillarShadow"];
/** And the gate set's: the gate road, its trees, lights and snow, and the ground out to the gate. */
export const UNDER_GATE: readonly [string, string | null][] = [
  ["seimon", null], ["snow_seimon", null], ["prop", "seimon_bush"], ["ground", "Ground_outfield_seimon"],
];
/** Under a day or evening sky, stage 38's far scenery too (a group). */
export const FAR_SCENERY = "enkei";

/**
 * Stage 38's roots a laid set puts away: the December event's dressing on the gate road (under a gate set) and its night
 * sky (under a day or evening courtyard). Their venue particle systems by the paths' first part (the effects file leaves
 * the root out: pt_Snow holds Particle Snow, Overture, Yukimau and Garand; SkyEffectSet2512 FX_Drop and FX_Cloud;
 * VFX_pale_light_Gakuen the pale light's mesh). Densyoku_2512's string lights are drawn only during shows (dmx).
 */
export const GATE_DRESSING = { roots: ["Densyoku_2512", "VFX_pale_light_Gakuen"], fx: ["Syuriken_pale_light_mesh"] };
export const NIGHT_SKY = { roots: ["Sky_Moon", "SkyEffectSet2512", "pt_Snow"], fx: ["Particle Snow", "Overture", "Yukimau", "Garand", "FX_Drop", "FX_Cloud"] };

/** How much the courtyard's sky dome (147.5 m across, round the set) is scaled to take in the whole walk. */
export const SKY_SCALE = 3;

/**
 * A stage 38 node's [group, name] under Sc_bg038_Gakuen_all_00/Sc_bg038_Gakuen_all_00 (`CampusStoryGround.PieceOf`; a
 * renderer on the group itself is [group, group]), or null. `path`: its names from the stage's root down.
 */
export function pieceOf(path: readonly string[], root = "Sc_bg038_Gakuen_all_00"): [string, string] | null {
  for (let i = 0; i + 2 < path.length; i++) {
    if (path[i] === root && path[i + 1].startsWith(root)) return [path[i + 2], path[i + 3] ?? path[i + 2]];
  }
  return null;
}

/** Whether a stage 38 node is one of the school's shadow cards (`SCHOOL_SHADOWS`), straight under the stage's root. */
export function schoolShadow(path: readonly string[], root = "Sc_bg038_Gakuen_all_00"): boolean {
  const i = path.indexOf(root);
  return i >= 0 && SCHOOL_SHADOWS.includes(path[i + 1]);
}

/** Whether a piece is one of a list's. */
export const listed = (piece: [string, string] | null, list: readonly [string, string | null][]) =>
  !!piece && list.some(([g, n]) => g === piece[0] && (n === null || n === piece[1]));

// ------------------------------------------------------------------ the gate sets' ground, cut off the courtyard's

/**
 * The gate sets' ground pieces (paths under the scene root) and whether each is paving (make_collision.py's GATE_GROUND):
 * they lie over the courtyard set's ground, up to 0.8 m above its banks and steps, which walls the courtyard off, so the
 * walk draws them cut.
 */
export const GATE_GROUND: Record<string, boolean> = {
  "ground/grass": false, "ground/road1": false, "ground/polySurface1694": false, "Snow/snow_ground2": false,
  "ground/brick": true, "ground/asphalt1": true, "Snow/brick_snow": true,
};
/** The courtyard set's ground pieces (the cover the gate's is cut against). */
export const COURTYARD_GROUND = ["ground/grass", "ground/road", "shcool/ground"];
/**
 * The courtyard set's grass, whose rounded edges shape its paths: its road is a coarser strip under them, the two level
 * along the edges and ends (ppadv139: they overlap on 0.4% of the road, 41% of it within 2 mm). The game's shader
 * (`Ip0013/BG/unlit_lightmap_uv2_cull`: LEqual, no offset, both in Geometry) leaves which shows there to the depth buffer,
 * so on the walk the road's square ends and the grass's curves took turns from frame to frame (2026-12-30). Ours: the
 * grass drawn a little nearer (`GRASS_OFFSET`, polygonOffset's factor and units), so the paths keep its curves. Units
 * alone (−2) left the tearing (the two triangulations' depths part by more where the ground slopes on screen); a factor
 * of −1 grows to about 2 cm of height looking along the ground 20 m off, which would hide what lies just over the grass
 * there (the members' contact shadows, 2 cm up); −0.25 (about 5 mm there) and −0.1 both held.
 */
export const COURTYARD_GRASS = "ground/grass";
export const GRASS_OFFSET = { factor: -0.25, units: -1 } as const;
/**
 * The sets' ground, as the reference's grass stands on it (referenceLawn.ts): their `ground/` and `Snow/` pieces (the
 * gate's as cut) and the courtyard's ground before the school (`shcool/ground`, which GLTFLoader names `ground_1`: `ground`
 * is taken); not the walkways, whose roofs are their tops (nor the reference's: its `court_watari` is left out of its map).
 * Of them `ground/grass` (both sets') is lawn, as its copies `court_grass` and `gate_grass` are.
 */
export const SET_GROUND = /^(ground|Snow)\/|^shcool\/ground(_\d+)?$/;
/**
 * And its steps, in one piece with its rails, lamps and benches (`nakaniwa_objects`), so only some of its faces count
 * (`STEPS`). Ours, not make_collision.py's: without them the gate's road and grass lay over the steps up to the school's
 * wings, a flat beige sheet on the west ones.
 */
export const COURTYARD_STEPS = "nakaniwa/nakaniwa_objects";
/** The cover's cell (m), the longest edge a cut piece keeps (m), and how near the courtyard's ground paving lies on it (m). */
export const CELL = 0.5, SEAM = 1.0, ON_IT = 0.15;
/**
 * The gate sets' row of low bollards across the avenue's south end (`objexts`: 0.35 to 0.45 m tall, 1.2 m apart), left
 * out of what's walked into: world z 10 to 11, |x| under 6. A person passes between them; the members' paths went round.
 */
export const BOLLARDS = { piece: "objexts", zFrom: 10, zTo: 11, x: 6 };

/** The courtyard's ground from above: its height in each CELL (NaN off it), and the grid's corner and size. */
export interface Cover {
  grid: Float64Array;
  x0: number;
  z0: number;
  w: number;
  h: number;
}

/**
 * How the steps' piece counts as the courtyard's ground (`coverOf`'s `broad`): its faces facing up within 45° and no higher
 * than `above` (m) over the ground's highest within `near` (m). The steps go down from the ground round them; the rails and
 * lamp heads stand 0.8 m and more over it.
 */
export const STEPS = { near: 4, above: 0.3 };

/**
 * The cover of triangles in world space (9 numbers each: three corners' x, y, z), as make_collision.py's courtyard_cover;
 * with `broad`'s too as `STEPS` has them.
 */
export function coverOf(tris: ArrayLike<number>, broad: ArrayLike<number> = []): Cover {
  let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
  for (const list of [tris, broad]) {
    for (let i = 0; i < list.length; i += 3) {
      xMin = Math.min(xMin, list[i]); xMax = Math.max(xMax, list[i]);
      zMin = Math.min(zMin, list[i + 2]); zMax = Math.max(zMax, list[i + 2]);
    }
  }
  const x0 = xMin - 1, z0 = zMin - 1;
  const w = Math.floor((xMax + 1 - x0) / CELL) + 1, h = Math.floor((zMax + 1 - z0) / CELL) + 1;
  const grid = raster(tris, x0, z0, w, h, false);
  if (broad.length) {
    const up = raster(broad, x0, z0, w, h, true);
    // the ground's highest within STEPS.near of each cell (a max filter, along the rows then the columns; NaN losing)
    const r = Math.round(STEPS.near / CELL);
    const rows = new Float64Array(w * h).fill(NaN), near = new Float64Array(w * h).fill(NaN);
    for (let gz = 0; gz < h; gz++) {
      for (let gx = 0; gx < w; gx++) {
        for (let x = Math.max(0, gx - r); x <= Math.min(w - 1, gx + r); x++) {
          const y = grid[gz * w + x];
          if (!(rows[gz * w + gx] >= y)) rows[gz * w + gx] = Number.isNaN(y) ? rows[gz * w + gx] : y;
        }
      }
    }
    for (let gz = 0; gz < h; gz++) {
      for (let gx = 0; gx < w; gx++) {
        for (let z = Math.max(0, gz - r); z <= Math.min(h - 1, gz + r); z++) {
          const y = rows[z * w + gx];
          if (!(near[gz * w + gx] >= y)) near[gz * w + gx] = Number.isNaN(y) ? near[gz * w + gx] : y;
        }
      }
    }
    // (NaN compares false: a face with no ground near it, or none at all, doesn't count)
    for (let k = 0; k < w * h; k++) {
      if (up[k] <= near[k] + STEPS.above && !(grid[k] >= up[k])) grid[k] = up[k];
    }
  }
  return { grid, x0, z0, w, h };
}

/** Triangles' highest height per CELL on a grid (NaN off them); `upOnly`: only those facing up within 45°. */
function raster(tris: ArrayLike<number>, x0: number, z0: number, w: number, h: number, upOnly: boolean): Float64Array {
  const grid = new Float64Array(w * h).fill(NaN);
  for (let t = 0; t < tris.length; t += 9) {
    if (upOnly) {
      const ux = tris[t + 3] - tris[t], uy = tris[t + 4] - tris[t + 1], uz = tris[t + 5] - tris[t + 2];
      const vx = tris[t + 6] - tris[t], vy = tris[t + 7] - tris[t + 1], vz = tris[t + 8] - tris[t + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (Math.abs(ny) < Math.SQRT1_2 * Math.hypot(nx, ny, nz)) continue;
    }
    const ax = tris[t], ay = tris[t + 1], az = tris[t + 2], bx = tris[t + 3], by = tris[t + 4], bz = tris[t + 5];
    const cx = tris[t + 6], cy = tris[t + 7], cz = tris[t + 8];
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-12) continue;
    const lo = [Math.floor((Math.min(ax, bx, cx) - x0) / CELL), Math.floor((Math.min(az, bz, cz) - z0) / CELL)];
    const hi = [Math.ceil((Math.max(ax, bx, cx) - x0) / CELL), Math.ceil((Math.max(az, bz, cz) - z0) / CELL)];
    for (let gz = Math.max(0, lo[1]); gz <= Math.min(h - 1, hi[1]); gz++) {
      for (let gx = Math.max(0, lo[0]); gx <= Math.min(w - 1, hi[0]); gx++) {
        const px = x0 + (gx + 0.5) * CELL, pz = z0 + (gz + 0.5) * CELL;
        const l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / d;
        const l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / d;
        const l3 = 1 - l1 - l2;
        if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
        const y = l1 * ay + l2 * by + l3 * cy;
        const k = gz * w + gx;
        // (np.fmax: the higher of two, NaN losing)
        if (!(grid[k] >= y)) grid[k] = y;
      }
    }
  }
  return grid;
}

/** The courtyard's ground height under a point (NaN off it). */
export function coverAt(c: Cover, x: number, z: number): number {
  if (x < c.x0 || z < c.z0 || x >= c.x0 + c.w * CELL || z >= c.z0 + c.h * CELL) return NaN;
  const gx = Math.min(c.w - 1, Math.max(0, Math.floor((x - c.x0) / CELL)));
  const gz = Math.min(c.h - 1, Math.max(0, Math.floor((z - c.z0) / CELL)));
  return c.grid[gz * c.w + gx];
}

/** A mesh's vertices (world space: positions; with the normals and two UV sets that go with them) and its triangles. */
export interface Piece {
  pos: number[];
  nrm: number[];
  uv0: number[];
  uv1: number[];
  /** Vertex colours (rgba), where the mesh has them: the lightbake shader multiplies by them. */
  col?: number[];
  ind: number[];
}

/**
 * Triangles split at their longest edge's middle until none is longer than `longest` (make_collision.py's split: a
 * shared edge splits at the same point from both sides, so no cracks; the winding kept). New vertices are appended; a
 * split edge's middle is made once.
 */
export function split(p: Piece, longest: number): Piece {
  const pos = [...p.pos], nrm = [...p.nrm], uv0 = [...p.uv0], uv1 = [...p.uv1], col = p.col ? [...p.col] : undefined;
  const mids = new Map<string, number>();
  const len = (a: number, b: number) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
  const mid = (a: number, b: number) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    let k = mids.get(key);
    if (k !== undefined) return k;
    k = pos.length / 3;
    for (let i = 0; i < 3; i++) pos.push((pos[a * 3 + i] + pos[b * 3 + i]) / 2);
    const n = [0, 1, 2].map((i) => nrm[a * 3 + i] + nrm[b * 3 + i]);
    const l = Math.max(Math.hypot(...n), 1e-9);
    nrm.push(n[0] / l, n[1] / l, n[2] / l);
    uv0.push((uv0[a * 2] + uv0[b * 2]) / 2, (uv0[a * 2 + 1] + uv0[b * 2 + 1]) / 2);
    uv1.push((uv1[a * 2] + uv1[b * 2]) / 2, (uv1[a * 2 + 1] + uv1[b * 2 + 1]) / 2);
    if (col) for (let i = 0; i < 4; i++) col.push((col[a * 4 + i] + col[b * 4 + i]) / 2);
    mids.set(key, k);
    return k;
  };
  const todo: [number, number, number][] = [];
  for (let i = 0; i < p.ind.length; i += 3) todo.push([p.ind[i], p.ind[i + 1], p.ind[i + 2]]);
  const done: number[] = [];
  while (todo.length) {
    const [a, b, c] = todo.pop()!;
    const edges: [number, number, number, number][] = [[len(a, b), a, b, c], [len(b, c), b, c, a], [len(c, a), c, a, b]];
    const [l, q, r, s] = edges.reduce((m, e) => (e[0] > m[0] ? e : m));
    if (l <= longest) {
      done.push(a, b, c);
      continue;
    }
    const k = mid(q, r);
    todo.push([q, k, s], [k, r, s]);
  }
  return { pos, nrm, uv0, uv1, ...(col ? { col } : {}), ind: done };
}

/**
 * A gate set's ground piece cut off the courtyard's ground (make_collision.py's cut_ground): split to SEAM, then only the
 * triangles with a corner off the courtyard's ground kept, and paving also where all its corners lie within ON_IT of it.
 * The vertices no triangle uses are dropped.
 */
export function cutPiece(p: Piece, paving: boolean, cover: Cover): Piece {
  const s = split(p, SEAM);
  const n = s.pos.length / 3;
  const under = new Float64Array(n);
  for (let i = 0; i < n; i++) under[i] = coverAt(cover, s.pos[i * 3], s.pos[i * 3 + 2]);
  const keep: number[] = [];
  for (let t = 0; t < s.ind.length; t += 3) {
    const tri = [s.ind[t], s.ind[t + 1], s.ind[t + 2]];
    let ok = tri.some((v) => Number.isNaN(under[v]));
    if (!ok && paving) ok = tri.every((v) => Math.abs(s.pos[v * 3 + 1] - under[v]) <= ON_IT);
    if (ok) keep.push(...tri);
  }
  return kept(s, keep);
}

/**
 * The courtyard's grass cut from under the gate's paving: it runs on under the whole gate road, 0.8 mm under the spring
 * gate's brick (ppadv164's lanes, which `cutPiece` keeps there), and `GRASS_OFFSET` drew it over the brick from a few
 * metres off, the two tearing along the road between (#860's follow-up, 2026-12-30). Its triangles whose corners all lie
 * under the paving (`pavingAt`, within ON_IT) dropped; those with only some (`edge`: across the paving's edges, 1.8 m
 * there) to be drawn without the offset, so the paving over them wins as the game's depth test has it; the rest (`off`)
 * as they were. Not split: finer triangles near the road only would leave cracks against the rest, and all of the grass
 * split fine enough to follow the paving's edges is 4.5 times its triangles.
 */
export function cutUnderPaving(p: Piece, pavingAt: (x: number, z: number) => number): { off: Piece; edge: Piece } {
  const off: number[] = [], edge: number[] = [];
  for (let t = 0; t < p.ind.length; t += 3) {
    const tri = [p.ind[t], p.ind[t + 1], p.ind[t + 2]];
    const under = tri.filter((v) => Math.abs(pavingAt(p.pos[v * 3], p.pos[v * 3 + 2]) - p.pos[v * 3 + 1]) <= ON_IT).length; // (NaN: not)
    if (under === 0) off.push(...tri);
    else if (under < 3) edge.push(...tri);
  }
  return { off: kept(p, off), edge: kept(p, edge) };
}

/**
 * Where triangles lie (world space, 9 numbers each), as a height at (x, z): the highest of them there, NaN off them.
 * Exact (not a CELL raster, whose cells reach past the paving's edges), with the triangles bucketed by 1 m cells.
 */
export function heightsOf(tris: ArrayLike<number>): (x: number, z: number) => number {
  const buckets = new Map<string, number[]>();
  for (let t = 0; t < tris.length; t += 9) {
    const xs = [tris[t], tris[t + 3], tris[t + 6]], zs = [tris[t + 2], tris[t + 5], tris[t + 8]];
    for (let gx = Math.floor(Math.min(...xs)); gx <= Math.floor(Math.max(...xs)); gx++) {
      for (let gz = Math.floor(Math.min(...zs)); gz <= Math.floor(Math.max(...zs)); gz++) {
        const k = `${gx},${gz}`;
        (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(t);
      }
    }
  }
  return (x, z) => {
    let best = NaN;
    for (const t of buckets.get(`${Math.floor(x)},${Math.floor(z)}`) ?? []) {
      const ax = tris[t], az = tris[t + 2], bx = tris[t + 3], bz = tris[t + 5], cx = tris[t + 6], cz = tris[t + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-12) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      const y = l1 * tris[t + 1] + l2 * tris[t + 4] + l3 * tris[t + 7];
      if (!(best >= y)) best = y;
    }
    return best;
  };
}

/**
 * The story ground's cuts in one go (storyGround.ts cutGround, run in a worker: referenceJobs.ts storyCuts): the gate set's
 * ground pieces cut off the courtyard's ground (`courtyard` and `steps`: their triangles, 9 numbers each, coverOf's), and
 * where the gate's paving was kept, the courtyard's grass pieces cut from under it (none when no paving was kept).
 */
export interface CutAsk {
  courtyard: ArrayLike<number>;
  steps: ArrayLike<number>;
  gate: { piece: Piece; paving: boolean }[];
  grass: Piece[];
}
export interface CutResult {
  gate: Piece[];
  grass: { off: Piece; edge: Piece }[];
  kept: number;
  grassKept: number;
}
export function cutGrounds({ courtyard, steps, gate, grass }: CutAsk): CutResult {
  const cover = coverOf(courtyard, steps);
  const paved: number[] = [];
  let keptTris = 0;
  const gateCut = gate.map(({ piece, paving }) => {
    const c = cutPiece(piece, paving, cover);
    keptTris += c.ind.length / 3;
    if (paving) for (const i of c.ind) paved.push(c.pos[i * 3], c.pos[i * 3 + 1], c.pos[i * 3 + 2]);
    return c;
  });
  const pavingAt = paved.length ? heightsOf(paved) : null;
  const grassCut = pavingAt ? grass.map((p) => cutUnderPaving(p, pavingAt)) : [];
  return { gate: gateCut, grass: grassCut, kept: keptTris, grassKept: grassCut.reduce((n, g) => n + (g.off.ind.length + g.edge.ind.length) / 3, 0) };
}

/** A split piece with only the triangles `keep` lists (their vertices' indices); the vertices no triangle uses dropped. */
function kept(s: Piece, keep: readonly number[]): Piece {
  const remap = new Map<number, number>();
  const out: Piece = { pos: [], nrm: [], uv0: [], uv1: [], ...(s.col ? { col: [] } : {}), ind: [] };
  for (const v of keep) {
    let k = remap.get(v);
    if (k === undefined) {
      k = remap.size;
      remap.set(v, k);
      out.pos.push(s.pos[v * 3], s.pos[v * 3 + 1], s.pos[v * 3 + 2]);
      out.nrm.push(s.nrm[v * 3], s.nrm[v * 3 + 1], s.nrm[v * 3 + 2]);
      out.uv0.push(s.uv0[v * 2], s.uv0[v * 2 + 1]);
      out.uv1.push(s.uv1[v * 2], s.uv1[v * 2 + 1]);
      if (s.col) out.col!.push(s.col[v * 4], s.col[v * 4 + 1], s.col[v * 4 + 2], s.col[v * 4 + 3]);
    }
    out.ind.push(k);
  }
  return out;
}

/**
 * What a laid set's piece leaves out of what's walked into (make_collision.py's `_campus` cuts): its sky dome, and its
 * trees and the snow on them (under trees/ only the low groves stay). Not their trunks either, though make_collision.py
 * keeps them: each "Wood" mesh is a whole tree's wood, its crown's branches too, which would stop the follow camera dead
 * and be floor for the members' paths; the walk stops her at them apart (trunkOf, #1038). `path`: under the scene root.
 */
export function unwalked(path: string): boolean {
  if (/(^|\/)sky(\/|$)/.test(path)) return true;
  if (/(^|\/)Snow\/(Snow|L02)(\/|$)/.test(path)) return true;
  return /(^|\/)trees\//.test(path) && !/(^|\/)groves/.test(path);
}

/** Whether a laid set's piece is a tree's trunk (a "Wood" material under trees/), which stops her (storyGround.ts trunks). */
export function trunkOf(path: string, material: string): boolean {
  return /(^|\/)trees\//.test(path) && !/(^|\/)groves/.test(path) && /Wood/i.test(material);
}
