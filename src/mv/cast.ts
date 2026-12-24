/**
 * Who dances where in a Project Sekai MV: the default cast, and the cast in the URL.
 *
 * URL: live.html?mv=<id>&vocal=<assetbundle>&cast=<token>.<token>… one token per position in order, each a costume code
 * from wardrobe.ts (3d_costume_3019104101 -> 319g1), empty = nobody there (pjsk-hasu's format, src/cast.ts).
 */
// (the light modules only: the front page's Project SEKAI tab builds casts without loading three.js through the wardrobe)
import { costumeCode, costumeFromCode } from "../live/castLetters";
import type { CatalogCostume, CostumeCatalog } from "../live/wardrobe";
import { MvBindings } from "./bindings";
import type { MvJson, MvVocal } from "./format";

/** The costume picker's words for an MV position (DancersPanel and the front page's Project SEKAI tab). */
export const MV_PICKER_WORDS = {
  asRecorded: "Default",
  here: "default",
  one: "Who dances here unless you change it",
  many: (n: number) => `${n} costumes`,
};

/** The Hasu members, in the site's cast order. */
export const HASU_MEMBERS = [1031, 1032, 1033, 1021, 1022, 1023, 1041, 1042, 1043, 1051, 1052];

/** PJSK character -> Hasu member: the cast swap's pairs, read the other way round (pjsk-hasu's PAIRS). */
const PAIRS: Record<number, number> = {
  5: 1031, 6: 1032, 7: 1023, 8: 1021, 14: 1033, 17: 1022, 15: 1043, 9: 1041, 2: 1042, 18: 1051, 10: 1052,
};

/** A member's costumes, the default first: stage costumes (series "Live costume …"), the ones worn in the most lives. */
function costumesOf(catalog: CostumeCatalog, member: number): CatalogCostume[] {
  const own = catalog.costumes.filter((c) => c.exported && c.characterId === member);
  const stage = (c: CatalogCostume) => /^Live costume/.test(catalog.series[String(c.seriesId)]?.en ?? "");
  return own.sort((a, b) => Number(stage(b)) - Number(stage(a)) || b.wornIn.length - a.wornIn.length || a.id.localeCompare(b.id));
}

/** A member's default costume: a stage costume (series "Live costume …"), the one worn in the most lives; else any. */
export function defaultCostume(catalog: CostumeCatalog, member: number): CatalogCostume | null {
  return costumesOf(catalog, member)[0] ?? null;
}

/**
 * The positions that are cast (and listed in the Dancers panel): those that dance on screen (bindings.ts: a motion track
 * while drawn). Some MVs list more positions than their timeline animates, and those stay empty. An insert copy of a
 * character a main position has (0681's second Honami) isn't cast either: she wears that position's costume.
 */
export function dancingPositions(meta: MvJson): boolean[] {
  const b = new MvBindings(meta);
  return meta.positions.map((_, i) => b.copyOf[i] === null && b.dances(i));
}

/**
 * The default cast: the vocal's singers in order through PAIRS, then the next members not cast yet. An MV's own
 * dancers are the player's deck in the game, so the singers are the nearest thing it has to a lineup. With more
 * dancers than members (0585 Pentatonic: 26) the members come round again, each in her next costume.
 */
export function defaultCast(meta: MvJson, vocal: MvVocal | null, catalog: CostumeCatalog): (string | null)[] {
  const uses = new Map<number, number>();
  const wanted = (vocal?.characters ?? []).map((c) => PAIRS[c]).filter((m): m is number => !!m);
  const dancing = dancingPositions(meta);
  return meta.positions.map((_, i) => {
    if (!dancing[i]) return null;
    let m = wanted[i] && !uses.has(wanted[i]) ? wanted[i] : undefined;
    m ??= HASU_MEMBERS.find((x) => !uses.has(x));
    m ??= HASU_MEMBERS.reduce((a, b) => ((uses.get(b) ?? 0) < (uses.get(a) ?? 0) ? b : a));
    const k = uses.get(m) ?? 0;
    uses.set(m, k + 1);
    const own = costumesOf(catalog, m);
    return own.length ? own[k % own.length].id : null;
  });
}

export function parseCast(token: string | null, n: number): (string | null)[] | null {
  if (!token) return null;
  const parts = token.split(".");
  return Array.from({ length: n }, (_, i) => (parts[i] ? costumeFromCode(parts[i]) : null));
}

export function castToken(cast: (string | null)[]): string {
  return cast.map((c) => (c ? costumeCode(c) : "")).join(".");
}
