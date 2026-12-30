import { BLOOM_GARDEN_PARTY_DEFAULT, DEFAULT_SEASON, type Season } from "./places.ts";

/**
 * The season / date setting (a port of the Unity walk's CampusSeason.cs, its months, and CampusDaylight.DressingOf;
 * season.test.mjs). Stage 38 is the game's December night (学校前2512, The Buds after Snowmelt) and loads the same in
 * every month; the day (port plan item 29) dresses it for the month. The months and the Bloom Garden Party switch are
 * places.ts's (`Season`, the music halls' concert stages by month: `hallStage`); this file names them, says what each
 * shows, and holds the walk's choice (`CampusCalendar`).
 *
 * The music halls are dated by the concerts the game held on them (the masterdata's livelocations names; each Fes×LIVE
 * archive's stage): 18 秋装飾Ver for 103期10月度 第2部 (2023-10-30), 19 ハロウィン for its 第1部, 22 プロジェクションマッピング for
 * 103期12月度 (2023-12-28), 25 冬装飾Ver for 103期2月度 (2024-02-29); 33 八重咲ステージ2504 for 105期OPENING！ (2025-04-30), 35
 * 2506 for 撫子祭 (2025-06-29), 37 2510 for 竜胆祭 (2025-10-31), 39 2603 for Bloom Garden Party (2026-03-30). A month with no
 * concert in a hall gets its undecorated version (01, 26). Which month shows which is the Unity walk's
 * (docs/data-not-from-the-dump.md, "Which month shows which version"). Bloom Garden Party has a switch of its own beside
 * the months (the user, 2026-12-29), on at the start: on, the 2nd hall is its stage, 39, in every month.
 *
 * The places (items 20-23) and the day (item 29) hook in through CampusCalendar's onChange.
 */

export type { Season };
export { BLOOM_GARDEN_PARTY_DEFAULT, DEFAULT_SEASON };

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
  { season: "spring", label: "April", shortLabel: "Apr", ja: "4月", hall2: "八重咲ステージ2504", note: "cherry blossom · the spring gate" },
  { season: "earlySummer", label: "June", shortLabel: "Jun", ja: "6月", hall2: "八重咲ステージ2506", note: "green" },
  { season: "autumn", label: "October", shortLabel: "Oct", ja: "10月", hall1: "秋装飾Ver", hall2: "八重咲ステージ2510", note: "green" },
  { season: "halloween", label: "Halloween", shortLabel: "Halloween", ja: "ハロウィン", hall1: "ハロウィン", hall2: "八重咲ステージ2510", note: "green" },
  { season: "winterDec", label: "December", shortLabel: "Dec", ja: "12月", hall1: "プロジェクションマッピング", note: "snow · 105期12月's illumination at night" },
  { season: "winterFeb", label: "February", shortLabel: "Feb", ja: "2月", hall1: "冬装飾Ver", note: "snow · the snowy-night gate at night" },
  { season: "springMar", label: "March", shortLabel: "Mar", ja: "3月", note: "cherry blossom · the spring gate" },
];

export const infoOf = (season: Season) => SEASONS.find((s) => s.season === season)!;

/** What a month shows, as the season / date list says it (with Bloom Garden Party on, not the 2nd hall's version). */
export function note(season: Season, bloomGardenParty: boolean): string {
  const s = infoOf(season);
  return [s.hall1, bloomGardenParty ? undefined : s.hall2, s.note].filter((p) => p).join(" · ");
}

/** Whether a month's versions are at night (the Unity walk's lounge; the campus's story ground follows the clock). */
export const isNight = (s: Season) => s === "halloween" || s === "winterDec" || s === "winterFeb";

/** How the day dresses the campus for a month (CampusDaylight.DressingOf): its snow, its blossom, or green. */
export type Dressing = "Winter" | "Spring" | "Green";
export const dressingOf = (s: Season): Dressing =>
  s === "winterDec" || s === "winterFeb" ? "Winter" : s === "spring" || s === "springMar" ? "Spring" : "Green";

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
