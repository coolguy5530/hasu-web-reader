/**
 * The season / date setting (a port of the Unity walk's CampusSeason.cs and CampusDaylight.DressingOf; season.test.mjs):
 * which version of a place that comes in several loads. Stage 38 is the game's December night (学校前2512, The Buds after
 * Snowmelt) and loads the same in every month; the story's courtyard and gate sets laid on it change with the season and
 * the clock's hour, and the day (port plan item 29) dresses the rest for the month. Ids that don't vary pass through.
 *
 * The music halls are dated by the concerts the game held on them (the masterdata's livelocations names; each Fes×LIVE
 * archive's stage): 18 秋装飾Ver for 103期10月度 第2部 (2023-10-30), 19 ハロウィン for its 第1部, 22 プロジェクションマッピング for
 * 103期12月度 (2023-12-28), 25 冬装飾Ver for 103期2月度 (2024-02-29); 33 八重咲ステージ2504 for 105期OPENING！ (2025-04-30), 35
 * 2506 for 撫子祭 (2025-06-29), 37 2510 for 竜胆祭 (2025-10-31), 39 2603 for Bloom Garden Party (2026-03-30). A month with no
 * concert in a hall gets its undecorated version (01 音楽堂ライブステージ, 26 八重咲ステージ). Which month shows which story
 * set is the Unity walk's (docs/data-not-from-the-dump.md). Bloom Garden Party has a switch of its own beside the months
 * (the user, 2026-12-29), on at the start: on, the 2nd hall is its stage, 39, in every month, and the field stage stands
 * on the campus; off, the hall follows the month and there's no field stage.
 *
 * Nothing on the page reads it yet but the month list (lists/): the places (items 19-22) and the day (item 29) hook in
 * through CampusCalendar's onChange.
 */

export type Season = "Spring" | "EarlySummer" | "Autumn" | "Halloween" | "WinterDec" | "WinterFeb" | "SpringMar";

export const DEFAULT_SEASON: Season = "WinterDec";
/** The Bloom Garden Party switch at the start: on. */
export const BLOOM_GARDEN_PARTY_DEFAULT = true;
/** The 2nd hall dressed for Bloom Garden Party (八重咲ステージ2603). */
export const BLOOM_GARDEN_PARTY_STAGE = "39";

export interface SeasonInfo {
  season: Season;
  label: string;
  shortLabel: string;
  ja: string;
  /** The 1st and 2nd halls' versions, where not the undecorated ones, and the rest (the story's sets). */
  hall1?: string;
  hall2?: string;
  note: string;
}

export const SEASONS: readonly SeasonInfo[] = [
  { season: "Spring", label: "April", shortLabel: "Apr", ja: "4月", hall2: "八重咲ステージ2504", note: "cherry blossom · the spring gate" },
  { season: "EarlySummer", label: "June", shortLabel: "Jun", ja: "6月", hall2: "八重咲ステージ2506", note: "green" },
  { season: "Autumn", label: "October", shortLabel: "Oct", ja: "10月", hall1: "秋装飾Ver", hall2: "八重咲ステージ2510", note: "green" },
  { season: "Halloween", label: "Halloween", shortLabel: "Halloween", ja: "ハロウィン", hall1: "ハロウィン", hall2: "八重咲ステージ2510", note: "green" },
  { season: "WinterDec", label: "December", shortLabel: "Dec", ja: "12月", hall1: "プロジェクションマッピング", note: "snow · 105期12月's illumination at night" },
  { season: "WinterFeb", label: "February", shortLabel: "Feb", ja: "2月", hall1: "冬装飾Ver", note: "snow · the snowy-night gate at night" },
  { season: "SpringMar", label: "March", shortLabel: "Mar", ja: "3月", note: "cherry blossom · the spring gate" },
];

export const infoOf = (season: Season) => SEASONS.find((s) => s.season === season)!;

/** What a month shows, as the season / date list says it (with Bloom Garden Party on, not the 2nd hall's version). */
export function note(season: Season, bloomGardenParty: boolean): string {
  const s = infoOf(season);
  return [s.hall1, bloomGardenParty ? undefined : s.hall2, s.note].filter((p) => p).join(" · ");
}

/** Whether a season's versions are at night (the dorm's lounge; the campus's story ground follows the clock). */
export const isNight = (s: Season) => s === "Halloween" || s === "WinterDec" || s === "WinterFeb";

/** How the day dresses the campus for a month (CampusDaylight.DressingOf): its snow, its blossom, or green. */
export type Dressing = "Winter" | "Spring" | "Green";
export const dressingOf = (s: Season): Dressing =>
  s === "WinterDec" || s === "WinterFeb" ? "Winter" : s === "Spring" || s === "SpringMar" ? "Spring" : "Green";

/**
 * The concrete asset (a stage number or a ppadv id) a logical place loads in a season, and with Bloom Garden Party on or
 * off (only the 2nd hall's version depends on it).
 */
export function resolve(placeId: string, season: Season, bloomGardenParty: boolean): string {
  switch (placeId) {
    case "ongakudou":
      return season === "Autumn" ? "18" : season === "Halloween" ? "19" : season === "WinterDec" ? "22" : season === "WinterFeb" ? "25" : "01";
    case "dainiongakudou":
      if (bloomGardenParty) return BLOOM_GARDEN_PARTY_STAGE;
      return season === "Spring" ? "33" : season === "EarlySummer" ? "35" : season === "Autumn" || season === "Halloween" ? "37" : "26";
    case "dorm_lounge":
      return isNight(season) ? "ppadv180_lounge_night" : "ppadv171_lounge";
    // the hubs and rooms with one version
    case "school_hall": return "ppadv141_hall";
    case "classroom": return "ppadv161_classroom";
    case "rooftop": return "ppadv169_rooftop_night";
    case "story_clubroom": return "ppadv101_clubroom";
    case "story_lessonroom": return "ppadv131_lessonroom";
    case "dorm_bath": return "ppadv111_bath";
    default: return placeId;
  }
}

/** Whether a logical place's version depends on the season (or the switch). */
export function isSeasonal(placeId: string): boolean {
  return new Set(SEASONS.flatMap((s) => [resolve(placeId, s.season, false), resolve(placeId, s.season, true)])).size > 1;
}

/** Whether an asset is one of a logical place's versions (any month's, with the switch on or off). */
export function isVersionOf(placeId: string, assetId: string): boolean {
  return SEASONS.some((s) => resolve(placeId, s.season, false) === assetId || resolve(placeId, s.season, true) === assetId);
}

/**
 * The walk's month and Bloom Garden Party switch (CampusBootstrap.Season, BloomGardenParty, SetSeason): changed from the
 * month list; whoever loads versions (the places, the day) listens. Not while the walk is busy (the caller checks).
 */
export class CampusCalendar {
  season: Season = DEFAULT_SEASON;
  bloomGardenParty = BLOOM_GARDEN_PARTY_DEFAULT;
  private listeners = new Set<() => void>();

  onChange(f: () => void): () => void {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  }

  setSeason(s: Season) {
    if (s === this.season) return;
    this.season = s;
    for (const f of this.listeners) f();
  }

  setBloomGardenParty(on: boolean) {
    if (on === this.bloomGardenParty) return;
    this.bloomGardenParty = on;
    for (const f of this.listeners) f();
  }
}
