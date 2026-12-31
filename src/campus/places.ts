import { SCENE_TO_SUITE, SCENE_VARIANTS } from "./suiteLayout.ts";

/**
 * Every place of the campus walk (port plan item 19, docs/campus.md "Places"): one table for the reference's places
 * (hoo-knows' campus archive: its outdoor campus and its rooms, suiteLayout.ts) and the game places the walk keeps (the
 * Unity walk's `CampusPlaces`, `CampusRooms`, `HallConcerts`).
 *
 * Which wins (the user, 2026-12-30): the reference's places, doors and rooms (D1), with Kozue's and Megumi's With×MEETS
 * rooms added back behind two more doors of its dorm corridor; of the game places it has no door for, the school hall,
 * the bath, the studio and the 2nd hall's With×MEETS version stay on the Places list only, the off-campus Fes×LIVE
 * venues stay there as the Unity walk had them, and the game's sets that duplicate a reference room (the story's
 * classroom, club room, lesson room, lounges and night rooftop; With×MEETS's club room 03 and lesson room 07) are left
 * out. The council room and the field stage (D8) come with their own items (28, 28b).
 */

/** The outdoor campus's id (`CampusBootstrap.Campus`). */
export const CAMPUS = "campus";

/**
 * - `campus`: the outdoor campus.
 * - `room`: one of the reference's rooms (its GLBs, in the light versions `scenes` lists).
 * - `stage`: a game stage scene (`3d_stage_<stage>`): a With×MEETS room or an off-campus venue.
 * - `storySet`: a story 3D set (`set`, src/characters/storySets.ts).
 * - `council`: the student council room, composed (councilRoom.ts; port plan item 28).
 * - `minigame`: a minigame's own place (port plan items 15–17, 30, 32).
 */
export type PlaceKind = "campus" | "room" | "stage" | "storySet" | "council" | "minigame";

export interface Place {
  /**
   * Its id (`campus.html?place=<id>`): a reference room's default scene id, a game stage's number (the Unity walk's ids,
   * "24"), a story set's id (Kozue's and Megumi's rooms keep their With×MEETS rooms' "11" and "12"), or a minigame's.
   */
  id: string;
  /** Its Japanese name where the game or the reference gives one. */
  ja?: string;
  en: string;
  kind: PlaceKind;
  /** A reference room: its scenes, the default first (the same room in other light: `SCENE_VARIANTS`). */
  scenes?: readonly string[];
  /** A reference room: the suite (building) it's joined into, or none (the music halls stand alone). */
  suite?: string;
  /** A game stage's number (`3d_stage_<stage>`). */
  stage?: string;
  /** A story set's id. */
  set?: string;
  /**
   * How you get there: `door`, through one of the walk's doors (the reference's, or one placed for it, item 22); `list`,
   * only from the Places list; `host`, a minigame, from its host's offer (the Unity walk's `MinigameHosts`).
   */
  reach: "door" | "list" | "host";
  /**
   * The place its way out leads to, where it isn't one of the reference's doors (those say where they lead): a member's
   * room the walk adds (its door is there), a Places-list place, a minigame. None for the campus and the reference's rooms.
   */
  parent?: string;
  /** Its scene in Bloom Garden Party's dressing, shown under the walk's switch (the 2nd hall's). */
  bloomGardenParty?: string;
  /**
   * A story set loaded in its own frame (`loadStorySet`'s `ownSpace`), not framed about her as the character viewer does:
   * Kozue's and Megumi's rooms, which are laid out as the reference's own dorm rooms (their doors where theirs are).
   */
  ownSpace?: boolean;
  /** A member's room: her character id (her wardrobe is there: item 22). */
  owner?: number;
  /** An off-campus Fes×LIVE venue (`CampusPlaces.isVenue`). */
  venue?: boolean;
  /** The beta only: built from the 蓮を散歩 mirror's lake, which the public site doesn't serve (D5). */
  betaOnly?: boolean;
  /**
   * A member's room: her wardrobe (port plan item 22; Unity's `CampusRooms`): its clothes by their meshes' names, or a
   * spot (x, z in the room's space) it's 0.4 m round; `reach`, how near its footprint E opens it (m, else WARDROBE_REACH).
   */
  wardrobe?: { named: string[]; reach?: number } | { spot: [number, number]; reach?: number };
  /**
   * Floor she's kept off (x, z boxes in the place's space: minX, minZ, maxX, maxZ): a corner of a set its cameras never see,
   * where she'd look into the void (hasu-campus #201).
   */
  keepOut?: [number, number, number, number][];
  /** Where she arrives from the Places list, where the place says (the venues': the stage's space, facing its stage). */
  spawn?: { x: number; y: number; z: number; yaw: number };
}

/**
 * The reference's rooms: their names as its manifest gives them (`scene/interiors/manifest.json`, "<ja> <en>"), and a
 * member's room's owner. Every room the layout knows (`SCENE_VARIANTS`) is here, by its default scene.
 */
const REFERENCE_ROOMS: [id: string, ja: string, en: string, owner?: number, wardrobe?: Place["wardrobe"]][] = [
  ["school_foyer", "昇降口", "School Foyer"],
  ["school_lobby", "校舎1階ホール", "School Hall 1F"],
  ["classroom_corridor", "教室棟廊下", "Classroom corridor"],
  ["school_stair", "校舎階段", "School Stairs"],
  ["classroom_day", "教室", "Classroom"],
  ["club_1f", "部室棟1Fロビー", "Club Building 1F Lobby"],
  ["hallway_2f", "校舎2階廊下", "2F hallway"],
  ["clubroom_default", "部室", "Clubroom"],
  ["lessonroom", "レッスン室", "Lesson room"],
  ["music_hall", "音楽堂", "Music Hall"],
  ["music_hall_2", "第2音楽堂", "2nd Music Hall"],
  ["dorm_entrance", "寮玄関", "Dormitory entrance"],
  ["lounge_day", "カフェテリア・ラウンジ", "Lounge"],
  ["dorm_stair", "寮階段", "Dormitory stairs"],
  ["dorm_corridor_day", "寮廊下", "Dormitory corridor"],
  // (the wardrobes, the user, 2026-12-30: the reference's rooms are the story's own-room sets, laid out as the With×MEETS
  // rooms, so the Unity walk's spots, x mirrored, land by the same furniture; Sayaka's and Izumi's clothes are named)
  ["dorm_room_kaho", "花帆の部屋", "Kaho's room", 1031, { spot: [1.32, -0.32] }], // by her white shelves
  ["dorm_room_sayaka", "さやかの部屋", "Sayaka's room", 1032, { named: ["Sc_bg006_Ownroom_SayB_cloth"] }], // her clothes on the back wall
  ["dorm_room_tsuzuri", "綴理の部屋", "Tsuzuri's room", 1022, { spot: [0.61, -1.22] }], // the black clothes rack
  ["dorm_room_rurino", "瑠璃乃の部屋", "Rurino's room", 1033, { spot: [1.14, 1.02] }], // the purple wardrobe
  ["dorm_room_ginko", "吟子の部屋", "Ginko's room", 1041, { spot: [0.9, -0.95] }], // the furisode on its kimono stand
  ["dorm_room_kosuzu", "小鈴の部屋", "Kosuzu's room", 1042, { spot: [0.5, -1.25], reach: 1.2 }], // the rail behind the sofa
  ["dorm_room_hime", "姫芽の部屋", "Hime's room", 1043, { spot: [1.0, -1.2] }], // the lilac clothes by her lamp
  ["dorm_room_ceras", "セラスの部屋", "Ceras's room", 1052, { spot: [1.6, -0.6] }], // beside her bed
  ["dorm_room_izumi", "泉の部屋", "Izumi's room", 1051, { named: ["Sc_bg021_Ownroom_ClothA", "Sc_bg021_Ownroom_ClothB"] }], // her rack
];

/** A reference room, with its light versions and its suite. */
const roomPlace = ([id, ja, en, owner, wardrobe]: (typeof REFERENCE_ROOMS)[number]): Place => ({
  id, ja, en, kind: "room", scenes: SCENE_VARIANTS.get(id), suite: SCENE_TO_SUITE.get(id)?.suiteId, reach: "door",
  ...(owner ? { owner } : {}),
  ...(wardrobe ? { wardrobe } : {}),
  // (the reference's 2nd hall in its Bloom Garden Party dressing)
  ...(id === "music_hall_2" ? { bloomGardenParty: "music_hall_2_bgp" } : {}),
});

/** A game stage scene. */
const stage = (n: string, ja: string, en: string, more: Partial<Place>): Place =>
  ({ id: n, ja, en, kind: "stage", stage: n, reach: "list", parent: CAMPUS, ...more });

/** A member's room the walk adds to the reference's: a story set of hers behind a dorm corridor door (doors.ts GAME_ROOM_DOORS). */
const memberRoom = (id: string, set: string, ja: string, en: string, owner: number, wardrobe: Place["wardrobe"]): Place =>
  ({ id, ja, en, kind: "storySet", set, ownSpace: true, owner, reach: "door", parent: "dorm_corridor_day", wardrobe });

export const PLACES: readonly Place[] = [
  { id: CAMPUS, ja: "学校前2512", en: "Campus", kind: "campus", reach: "door" },
  ...REFERENCE_ROOMS.map(roomPlace),
  // Kozue's and Megumi's rooms, behind two more doors of the reference's dorm corridor (D1; which two is a composed pick,
  // item 22): the story's sets of their rooms, not the game's With×MEETS rooms 11 and 12 (hasu-campus #206, #212: where
  // the game has a room as both, the walk has the story set, as the stream sets leave out the sides their camera films
  // from), each its most complete version (Kozue's 221, the same as 223; Megumi's 241, which 242 and 244 are without her
  // chair), in its own space: laid out as the reference's own rooms (theirs are these sets too), their doors the same.
  // Their ids stay the With×MEETS rooms' (links, the doors) and their names livelocations'.
  // (their wardrobes: Megumi's clothes stand, named, as the Unity walk's; Kozue's chest of drawers by her bed's foot,
  // as the Unity walk's, which is `wood_shelf` in her story set, the sweets on it; in reach as any wardrobe: unlike in her
  // With×MEETS room, no chair stands before it)
  memberRoom("11", "ppadv221_kozueroom", "梢自室", "Kozue's room", 1021, { named: ["wood_shelf"] }),
  memberRoom("12", "ppadv241_megumiroom", "慈自室", "Megumi's room", 1023, { named: ["cloth_stand"] }),
  // on the Places list only (the user, 2026-12-30); the story sets have no names in the dump but their ids (the Unity
  // walk's names)
  // the student council room (D8: kept; composed, the Unity walk's), behind the 2F hallway's middle south door where the
  // Unity walk has it (the user, 2026-12-30); she comes in 0.87 m inside its sliding doors, facing in (councilRoom.ts
  // COUNCIL_ENTRY, in the room's own space)
  { id: "council", ja: "生徒会室", en: "Council room", kind: "council", reach: "door", parent: "hallway_2f", spawn: { x: -2.15, y: 0, z: -2.32, yaw: Math.PI / 2 } },
  { id: "ppadv141_hall", en: "Hall", kind: "storySet", set: "ppadv141_hall", reach: "list", parent: CAMPUS },
  { id: "ppadv111_bath", en: "Bath", kind: "storySet", set: "ppadv111_bath", reach: "list", parent: CAMPUS },
  stage("24", "撮影スタジオ", "Studio", {}),
  stage("31", "八重咲ステージ_with用", "2nd music hall (With×MEETS)", {}),
  // the off-campus Fes×LIVE venues (`HallConcerts.Venues`, in their concerts' order; livelocations names), arriving where
  // the Unity walk has her: behind the audience on the centre line, facing the stage (`CampusPlaces.Venue`, picked on each
  // stage's floor, 2026-12-27; on x 0, so the same in the site's mirrored space; yaw 180 there is π here)
  stage("21", "金沢城公園特設ステージ", "Kanazawa Castle Park", { venue: true, spawn: { x: 0, y: -1.23, z: 19, yaw: Math.PI } }),
  // (kept off the stairs behind its stands, x 0.25 to 4.75 from z 28.55: they climb from the arena's floor into a dark
  // corner of untextured blocks the concert's cameras never see, where a gap shows the void: hasu-campus #201, measured
  // 2026-12-30 by flooding her floor from where she arrives, 13 points there seeing it towards +x)
  stage("23", "石川県立図書館特設ステージ", "Prefectural library", { venue: true, spawn: { x: 0, y: -1.28, z: 12.3, yaw: Math.PI }, keepOut: [[0.25, 28.55, 4.75, 35.5]] }),
  stage("04", "卯辰山公園ふれあい広場ステージ", "Mt. Utatsu", { venue: true, spawn: { x: 0, y: -1.27, z: 20.5, yaw: Math.PI } }),
  stage("02", "金沢駅東広場(鼓門)", "Kanazawa Station east plaza", { venue: true, spawn: { x: 0, y: -1.26, z: 20.5, yaw: Math.PI } }),
  stage("30", "ドーム", "The dome", { venue: true, spawn: { x: 0, y: -1.8, z: 54, yaw: Math.PI } }),
  stage("36", "徳光海岸2508", "Tokumitsu beach", { venue: true, spawn: { x: 0, y: -1.21, z: 16, yaw: Math.PI } }),
  // the minigames' places (their ids as the Unity walk's): tea in the club room (now the reference's), boxes into Kaho's
  // room from the dorm corridor, fishing and rafting on the mirror's lake from the campus
  { id: "tea", ja: "部室・お茶", en: "Tea in the club room", kind: "minigame", reach: "host", parent: "clubroom_default" },
  { id: "boxes", ja: "花帆の部屋・引っ越し", en: "Boxes into Kaho's room", kind: "minigame", reach: "host", parent: "dorm_corridor_day" },
  { id: "fishing", ja: "蓮ノ湖・釣り", en: "Fishing at Lake Hasu", kind: "minigame", reach: "host", parent: CAMPUS, betaOnly: true },
  { id: "rafting", ja: "蓮ノ湖・いかだ", en: "Rafting across Lake Hasu", kind: "minigame", reach: "host", parent: CAMPUS, betaOnly: true },
];

const BY_ID = new Map(PLACES.map((p) => [p.id, p]));
/** Every scene of a reference room -> its place (a light version is the same place). */
const BY_SCENE = new Map(PLACES.flatMap((p) => (p.scenes ?? []).map((s) => [s, p] as const)));

/** A place by its id, or by any of its scenes' ids (a reference room's light version), or null. */
export function placeOf(id: string | null | undefined): Place | null {
  return id ? BY_ID.get(id) ?? BY_SCENE.get(id) ?? null : null;
}

/** Whether (x, z) is in one of a place's keep-out boxes (`Place.keepOut`). */
export const keptOff = (boxes: readonly (readonly [number, number, number, number])[], x: number, z: number) =>
  boxes.some(([x0, z0, x1, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1);

/** How near a wardrobe's footprint she opens it (m), unless its room says more (`CampusRooms.Reach`). */
export const WARDROBE_REACH = 0.8;

/** Whether `id` names a place (the start-at link, Places). */
export const isPlace = (id: string) => placeOf(id) != null;

// ------------------------------------------------------------------ versions

/**
 * The months the Unity walk dates its versions by (`CampusSeason.Season`): the music halls' concert stages, below. The
 * reference's rooms come in one light each for now (their default scene); the day and the clock pick among them later
 * (items 4, 29).
 */
export type Season = "spring" | "earlySummer" | "autumn" | "halloween" | "winterDec" | "winterFeb" | "springMar";
/** The month at the start: April (the user, 2026-12-30; December before). */
export const DEFAULT_SEASON: Season = "spring";
/** Bloom Garden Party's switch at the start: on (`CampusSeason.BloomGardenPartyDefault`). */
export const BLOOM_GARDEN_PARTY_DEFAULT = true;

/** The scene a reference room loads: its default, or its Bloom Garden Party dressing under that switch. */
export function sceneOf(place: Place, bloomGardenParty = BLOOM_GARDEN_PARTY_DEFAULT): string | null {
  if (!place.scenes) return null;
  return (bloomGardenParty && place.bloomGardenParty) || place.scenes[0];
}

/**
 * The game stage a music hall's concerts are on in a month (`CampusSeason.Resolve`'s `ongakudou`, `dainiongakudou`):
 * the 1st hall dressed for its concerts' months (18 autumn, 19 Halloween, 22 projection mapping in December, 25 winter in
 * February) or undecorated (01); the 2nd hall Bloom Garden Party's (39) in every month with its switch on, else its
 * month's (33 April, 35 June, 37 October and Halloween) or undecorated (26). For the hall concerts (item 23).
 */
export function hallStage(hall: "music_hall" | "music_hall_2", season: Season, bloomGardenParty = BLOOM_GARDEN_PARTY_DEFAULT): string {
  if (hall === "music_hall") {
    return { autumn: "18", halloween: "19", winterDec: "22", winterFeb: "25" }[season as string] ?? "01";
  }
  if (bloomGardenParty) return "39";
  return { spring: "33", earlySummer: "35", autumn: "37", halloween: "37" }[season as string] ?? "26";
}
