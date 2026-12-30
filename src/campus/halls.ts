import type { AudienceStageJson } from "../live/audience";
import type { VenueParts } from "../live/liveVenue";

/**
 * The concerts the walk plays where they were held (port plan item 23, docs/campus.md "Hall concerts"): the Unity walk's
 * `HallConcerts`, its table and its reaches. No three.js or DOM here, so it's tested on its own (halls.test.mjs);
 * hallConcerts.ts registers them and loads their stages.
 *
 * The music halls the walk goes into are the reference's rooms (places.ts, D1), but its concerts were held on the game's
 * concert stages, one version of the hall each (index.json's stage). A song picked loads the concert's own stage in the
 * room's stead, she where she stood, and the room comes back after it: the Unity walk's reload of the hall in another
 * version (D7, the user's decision of 2026-12-25 on hasu-campus #85), for every concert, since the walk's hall is
 * none of the game's versions. The reference's halls are the game's own geometry, so the two share a space but for a
 * shift along z (`shift`, measured 2026-12-30): the 1st hall's is the story's hall set (`Sc_bg002_Hall01`), its curtain
 * 0.900 m on from stage 01's (−7.7652 against −8.6654 at its back, 1.6094 against 0.7094 at its front).
 *
 * 1st music hall (M17d): the four 103期 MRS recordings, on the stage each index names (10月度 第1部 19, 第2部 18, 12月度 22,
 * 2月度 25). None has song lighting or crowd tracks in the data: the stage keeps its own materials and its 436 audience
 * figures stand as the scene has them. Start performance is on the hall's floor where those figures stand, from the
 * stage's edge to the Stand camera (`figuresReach`; the same in all five versions).
 *
 * 2nd music hall, 八重咲ステージ (M17c): eight recordings, on the stage each index names (3月度, AUTUMN LINKED CARNIVAL 第1部 and
 * 第2部 and 蓮華祭 on 26, 105期OPENING！ on 33, 撫子祭 on 35, 竜胆祭 on 37, Bloom Garden Party on 39). 竜胆祭 and Bloom Garden
 * Party have their songs' timelines in the game's bundles: their own lighting, moving lights, screens, effects and song
 * cameras, and On air. The other six keep the stage's own materials, and their crowd its own penlight colours (the
 * exports' stand-ins left out, as the Unity walk leaves them: D4, D5, the user's decision of 2026-12-25). The hall's crowd
 * shows while a song plays, as the walk shows crowds. Start performance is on the crowd's front block, the floor right
 * before the stage (`3d_stage_NN_audience.json`'s area 0, the same in all five versions). The reference's `music_hall_2`
 * is stage 26's space and its Bloom Garden Party dressing stage 39's, so no shift.
 *
 * The off-campus venues (M17e), each the game's own stage scene, a place of its own reached from the Places list
 * (places.ts, track E's), one concert each but the dome's two: Kanazawa Castle Park (21) 103期11月度, the prefectural
 * library (23) 103期1月度, Mt. Utatsu (04) 104期OPENING！, Kanazawa Station east plaza (02) TWINKLE STAR FESTIVAL!!, the dome
 * (30) the play-off and its exhibition, Tokumitsu beach (36) A Day in Summer Light. None has song lighting in the data.
 * The four without a crowd layout start from the floor where their scene's own audience figures (`Mob001…`) stand, read
 * from the stage as loaded (`Figures`); the dome from its crowd's centre block on the arena floor (area 2: its area 0
 * is a side stand), the beach from its front block (area 0), their crowds showing while a song plays. The place is the
 * stage, so no shift: a song swaps the place's still stage for the concert's.
 */

/** Where a show starts from: a stretch of floor (three.js x and z) within 2 m of a height (liveShow.ts's). */
export interface Reach {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y: number;
}

export interface Hall {
  /** Its venue's id on the session, and its name (the picker's title). */
  id: string;
  name: string;
  /** The place it's in (places.ts): a reference hall (in any of its lights). */
  place: string;
  /** The stages its concerts may be on (`CampusSeason.IsVersionOf`): a concert on another is left out. */
  stages: readonly string[];
  /** Its concerts, in date order. */
  lives: readonly string[];
  /** Those whose songs' timelines are in the game's bundles (their own lighting and cameras, M17b). */
  lit: readonly string[];
  /** The chip for a concert without song lighting in the data. */
  note: string;
  /** Whether its stages have a crowd (3d_stage_NN_audience.json) for the concerts' crowd tracks. */
  crowd: boolean;
  /** The place's space less its stages' along z (m): she moves by it onto a concert's stage, and back. */
  shift: number;
  /**
   * Where Start performance is, in its stages' space: a fixed footprint, a block of a stage's crowd (`CrowdBlock`), or
   * the floor of the place's own audience figures as loaded (`Figures`).
   */
  reach: Reach | CrowdBlock | Figures;
}

/** The floor where a stage's own audience figures stand (`figuresReach`), read from the stage as loaded. */
export interface Figures {
  figures: string;
  /** The stage whose Stand camera bounds them (stageCameras.json). */
  stage: string;
}

/** A block of a stage's crowd (`3d_stage_<stage>_audience.json`'s `area`): `HallConcerts.CrowdBlockReach`. */
export interface CrowdBlock {
  crowd: string;
  area: number;
}

/** The chip where neither song lighting nor crowd tracks are in the data (`HallConcerts.Unlit`). */
export const UNLIT = "No song lighting or crowd tracks in the data";
/** How far a reach stands out round the figures or seats (m). */
export const REACH_MARGIN = 0.5;
/** The 1st hall's audience figures (audience_All's children), whose floor its reach is. */
export const FIRST_HALL_FIGURE = "audience_001_Lod3_OneAnimator";
/** The off-campus venues' own audience figures (audience_All's / UT_audience_All's Mob001 and Mob001_15FPS). */
export const VENUE_FIGURE = "Mob001";

/**
 * The floor where a stage's own audience figures stand (`HallConcerts.FiguresReach`): the footprint of those in front of
 * the Stand camera (z at most `standZ`), `margin` round, at their mean height; null without any. Points in three.js
 * space (the stage GLB's: Unity's x mirrored, which leaves the footprint a footprint).
 */
export function figuresReach(points: readonly { x: number; y: number; z: number }[], standZ: number, margin = REACH_MARGIN): Reach | null {
  const near = points.filter((p) => p.z <= standZ);
  if (!near.length) return null;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y = 0;
  for (const p of near) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    z0 = Math.min(z0, p.z);
    z1 = Math.max(z1, p.z);
    y += p.y;
  }
  return { x0: x0 - margin, x1: x1 + margin, z0: z0 - margin, z1: z1 + margin, y: y / near.length };
}

/**
 * The reach of a crowd block (`CampusCrowd.AreaBounds`): its seats' footprint with their axis offsets and `margin` round
 * (three.js space: the layout's Unity x mirrored), at their mean height. null without that block.
 */
export function areaReach(layout: AudienceStageJson, area: number, margin: number): Reach | null {
  const a = layout.areas.find((x) => x.area === area);
  if (!a?.seats.length) return null;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, ys = 0;
  for (const [x, y, z] of a.seats) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    z0 = Math.min(z0, z);
    z1 = Math.max(z1, z);
    ys += y;
  }
  const off = (k: number, end: 0 | 1) => a.axisOffset?.[k]?.[end] ?? 0;
  // Unity [x0 + lo − m, x1 + hi + m] → three −that, reversed
  return {
    x0: -(x1 + off(0, 1) + margin), x1: -(x0 + off(0, 0) - margin),
    z0: z0 + off(2, 0) - margin, z1: z1 + off(2, 1) + margin,
    y: ys / a.seats.length,
  };
}

/** A reach moved `dz` along z (a stage's into the place's space). */
export const shifted = (r: Reach, dz: number): Reach => ({ ...r, z0: r.z0 + dz, z1: r.z1 + dz });

/**
 * The 1st hall's reach in its stages' space: figuresReach over stage 01's 436 figures (the 205 in front of the Stand
 * camera at z 15.823), measured 2026-12-30 from live/stage/3d_stage_01.glb (halls.test.mjs measures it again from the
 * local store, and the same in 18, 19, 22 and 25). Fixed here because the walk's hall is the reference's room, which
 * has no figures: the stage that does loads only for a song.
 */
const FIRST_HALL_REACH: Reach = { x0: -9.161, x1: 10.334, z0: 4.823, z1: 16.298, y: -1.484 };

/**
 * The game's names for the halls' versions (`CampusPlaces`' English, from livelocations' 音楽堂ライブステージ(秋装飾Ver) …):
 * a concert's subtitle names the one it was held on.
 */
export const STAGE_NAMES: Readonly<Record<string, string>> = {
  "01": "1st music hall",
  "18": "1st music hall, autumn",
  "19": "1st music hall, Halloween",
  "22": "1st music hall, projection mapping",
  "25": "1st music hall, winter",
  "26": "2nd music hall",
  "33": "2nd music hall, 2025-04",
  "35": "2nd music hall, 2025-06",
  "37": "2nd music hall, 2025-10",
  "39": "2nd music hall, 2026-03",
  // (the venues' as places.ts has them)
  "21": "Kanazawa Castle Park",
  "23": "Prefectural library",
  "04": "Mt. Utatsu",
  "02": "Kanazawa Station east plaza",
  "30": "The dome",
  "36": "Tokumitsu beach",
};

export const HALLS: readonly Hall[] = [
  {
    id: "hall1", name: "1st music hall", place: "music_hall", stages: ["01", "18", "19", "22", "25"],
    lives: ["fes-20231030", "fes-20231030-2", "fes-20231228", "fes-20240229"], lit: [], note: UNLIT, crowd: false,
    shift: 0.9, reach: FIRST_HALL_REACH,
  },
  {
    id: "hall2", name: "2nd music hall", place: "music_hall_2", stages: ["26", "33", "35", "37", "39"],
    lives: ["fes-20240328", "fes-20241028", "fes-20241028-2", "fes-20250330", "fes-20250430", "fes-20250629", "fes-20251031", "fes-20260330"],
    lit: ["fes-20251031", "fes-20260330"], note: UNLIT, crowd: true, shift: 0, reach: { crowd: "26", area: 0 },
  },
  // the off-campus venues, in the order of their concerts' dates
  venue("castle", "21", ["fes-20231129"], UNLIT, false, { figures: VENUE_FIGURE, stage: "21" }),
  venue("library", "23", ["fes-20240131"], UNLIT, false, { figures: VENUE_FIGURE, stage: "23" }),
  venue("utatsu", "04", ["fes-20240429"], UNLIT, false, { figures: VENUE_FIGURE, stage: "04" }),
  venue("station", "02", ["fes-20240731"], UNLIT, false, { figures: VENUE_FIGURE, stage: "02" }),
  venue("dome", "30", ["fes-20250126", "fes-20250126-2"], "No song lighting, crowd tracks or screens in the data", true, { crowd: "30", area: 2 }),
  venue("beach", "36", ["fes-20250829"], UNLIT, true, { crowd: "36", area: 0 }),
];

/** An off-campus venue: its stage is its place (places.ts names it), one version, no song lighting, no shift. */
function venue(id: string, stage: string, lives: string[], note: string, crowd: boolean, reach: Hall["reach"]): Hall {
  return { id, name: STAGE_NAMES[stage], place: stage, stages: [stage], lives, lit: [], note, crowd, shift: 0, reach };
}

/** The hall in a place, or null. */
export const hallIn = (place: string) => HALLS.find((h) => h.place === place) ?? null;


/**
 * What of a concert's stage loads with it: the venue's own particles and time-driven objects always; its song lighting
 * only where the concert's timelines are in the bundles (the moving lights, screens, effects and the timelines' props
 * come on with a song: LiveShow); its crowd as the walk shows it (CampusStage.applyCrowd).
 */
export function concertParts(lit: boolean): VenueParts {
  return { lighting: lit, dmx: false, screens: false, effects: false, timelineProps: false, venueFx: true, crowd: false, timed: true, props: false };
}
