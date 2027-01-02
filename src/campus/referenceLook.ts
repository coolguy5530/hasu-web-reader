/**
 * What of the reference's outdoor scene the walk draws, and what of stage 38 it then hides (referenceOutdoor.ts; docs/
 * campus.md "The reference's buildings"). Pure: tested in node (referenceLook.test.mjs).
 *
 * The reference (D1: it wins) draws its own campus on stage 38's ground: of stage 38 it keeps 22 meshes (`campus_*`), its
 * ground and the cafeteria and 2nd hall's shells, and builds the rest anew (the school, chapel, gym, cafe, the festival
 * street, the halls' details, its terrain and lake, trees, hedges). The walk does the same with three exceptions:
 * - where the walk lays the story's courtyard and gate (storyGround.ts, by month and hour), the reference's copies of
 *   those sets (`court_*`, `gate_*`, the gate set at its origin) aren't drawn, and stage 38's pieces under them stay the
 *   story ground's to hide;
 * - of the meshes both have, stage 38's own are drawn (the game's, in the walk's light and seasons), except the 2nd hall,
 *   which the reference moved (+20.2, +0.18, +32.2 m in the walk's space): its copy is drawn (with its details and yard,
 *   which stand round it, and O3_5 at its door) and stage 38's hidden;
 * - its Bloom Garden Party (the field stage on the track, the festival round the campus) is drawn only under the walk's
 *   switch (FESTIVAL; the two sets it has as `never` are fieldStage.ts's);
 * - its sky isn't drawn (the walk keeps its own); its painted hills on the horizon are.
 */

/** Stage 38's pieces the reference keeps ([group, name] under Sc_bg038_Gakuen_all_00), as their names: drawn as stage 38's. */
export const STAGE38_KEPT: readonly string[] = [
  "Ground_main", "Ground_main_kaidan", "Ground_main_nakaniwa",
  "Ground_outfield_bukatutou", "Ground_outfield_dainiongakudou", "Ground_outfield_grass", "Ground_outfield_kaidan",
  "Ground_outfield_road", "Ground_outfield_road_hodou", "Ground_outfield_road_redtile", "Ground_outfield_road_side",
  "Ground_outfield_seimon", "Ground_outfield_soil", "Ground_outfield_track_inside", "Ground_outfield_track_lane",
  "Ground_outfield_track_outside", "Ground_outfield_tyusyajo", "Ground_outfield_tyusyajo_side", "Ground_outfield_wood",
  "05_syokudo",
];
/** The reference's own copies of stage 38's meshes it draws instead of stage 38's (its 2nd hall, moved). */
export const REFERENCE_COPIES: readonly string[] = ["campus_07_dainiongakudou"];

/** The reference's meshes the story ground stands in for (its courtyard and gate sets). */
const STORY_SETS = /^(court|gate)_/;

/**
 * Its Bloom Garden Party pieces, drawn only under the walk's switch (hasu-campus's make_bgp.py's lists): the field stage
 * and its sets, the festival and its stalls' props (not the cars), its lit hatches and fairy lights at night, and the shut
 * hatches its viewer never shows. Of the three sets it has only the open one (FIELD_SET): its closed curtain and opening
 * picture are `never`, and fieldStage.ts draws them.
 */
export const FESTIVAL: ReadonlySet<string> = new Set([
  "live-set", "live-theme", "live-sceneB", "live-sceneC", "live-window", "live-medal", "live-banners",
  "festival", "market-goods", "signs", "title", "info-board", "banners",
  "prop-stall", "prop-post", "prop-urn", "prop-pillar", "prop-lantern", "prop-open", "prop-lit", "prop-shut", "fairy-lights",
]);
/** The open set's pieces (its staircase, its windows), the one of the field stage's three sets the reference has: hidden while another is up (fieldStage.ts). */
export const FIELD_SET: readonly string[] = ["live-sceneC", "live-window"];
/** The field stage's ground and the flowers on it (make_bgp.py STAGE_REGION, x mirrored back: the reference's space). */
export const STAGE_FLOWERS = { minX: -214, maxX: -150, minZ: -20, maxZ: 66 };
export const onFieldStage = (x: number, z: number) =>
  x >= STAGE_FLOWERS.minX && x <= STAGE_FLOWERS.maxX && z >= STAGE_FLOWERS.minZ && z <= STAGE_FLOWERS.maxZ;

/** A reference mesh as index.json has it (the parts read here). */
export interface RefMesh {
  name: string;
  never?: number;
  mat?: string;
}

/**
 * Whether the walk draws the reference's mesh `m` (with its material's uniforms: its sky has none of its own name);
 * `festival`: with the Bloom Garden Party switch on.
 */
export function drawn(m: RefMesh, festival = false): boolean {
  if (m.never || !m.mat || m.name === "sky" || STORY_SETS.test(m.name) || (!festival && FESTIVAL.has(m.name))) return false;
  if (m.name.startsWith("campus_")) return REFERENCE_COPIES.includes(m.name);
  return true;
}

/**
 * Stage 38's roots left as the walk has them while the reference's campus stands: its night sky and the December event's
 * dressing on the gate road (the day and the story ground hide them by the hour and month: storyGroundLook.ts NIGHT_SKY,
 * GATE_DRESSING), and the crowd (the walk's crowd button).
 */
export const STAGE38_LEFT: readonly string[] = ["Sky_Moon", "SkyEffectSet2512", "pt_Snow", "Densyoku_2512", "VFX_pale_light_Gakuen", "GA_audience_All_LOD_AllUniform"];
/**
 * Whether stage 38's renderer at `path` (its names from the stage's root down) is hidden while the reference's buildings
 * stand: every piece of its campus the reference doesn't keep (`piece`: storyGroundLook.ts pieceOf, [group, name] under
 * Sc_bg038_Gakuen_all_00) and the show's stage at the school's front (its lights, curtains and shadow walls), but those
 * the story ground stands in for (`story`: it hides them itself while it's up, and stage 38's own gate is the story's at
 * some hours), the school's shadow cards (`shadow`, the story ground's too) and STAGE38_LEFT.
 */
export function hiddenUnder(path: readonly string[], piece: [string, string] | null, story: boolean, shadow: boolean): boolean {
  if (!path.length || STAGE38_LEFT.includes(path[0]) || story || shadow) return false;
  if (piece) return !STAGE38_KEPT.includes(piece[1]);
  return true;
}

/**
 * The reference's meshes that aren't part of her floor (ground.ts) beyond what the floor leaves out by its material
 * (see-through, drawn without depth): its upright grass tufts, weeds and vines she walks through, the outdoor stage's
 * blossom and its fallen petals, its reeds, and its water (she wades on the bed under it, to her chest: lakeParts.ts tooDeep).
 */
export const NOT_FLOOR = /^(dorm-tufts|hill-weeds|hill-vines|stage-(blossom|tuft|fall|fallen)|reed-bank|water(-stream)?|hall-lamp-halos)$/;

/** Its draw order (campus.js arrange): what's ground (drawn after what stands on it), and the lowest of it. */
export const IS_GROUND = /^(land|campus_Ground|lawn-edge|parking|stage-stone|gate_(asphalt|brick|grass|road|watari)|court_(grass|nakaniwa_stone|road|watari)|hill-(asphalt|bank|ground|slope|walk)|dorm-(asphalt|bank|slope|strip|walk))/;
export const IS_LOWEST = /^(land-under|campus_Ground_(main|outfield_bukatutou))$/;
