import type { CatalogCostume, CostumeCatalog } from "./wardrobe";

/**
 * A catalog costume with the song a live costume belongs to (live_costumes.json's `song`), named by the user (#549:
 * the masterdata only numbers live costumes), per unit where the units have their own designs. Kept out of
 * wardrobe.ts's CatalogCostume, a thumbnail input (scripts/check_costume_thumbs.mjs) these names can't change.
 */
export type NamedCostume = CatalogCostume & { song?: { ja: string; en: string } };

/**
 * A costume's name and the line under it. A live costume: its song, with the series' variant ("Link to the FUTURE
 * (jacket)": one song's variants are separate series), and under it the song's Japanese title (when it differs) and
 * the series ("水彩世界 · Live costume 02 · ライブ衣装02"). Any other costume: its masterdata series in English, with
 * the Japanese under it.
 */
export function costumeTitle(c: NamedCostume, catalog: CostumeCatalog): { name: string; sub: string } {
  const series = catalog.series[String(c.seriesId)];
  if (!c.song) return { name: series?.en ?? c.nameJa, sub: series?.ja ?? "" };
  const variant = series?.en.match(/ \([^)]*\)$/)?.[0] ?? "";
  const sub = [c.song.ja !== c.song.en && c.song.ja, series?.en.slice(0, series.en.length - variant.length), series?.ja];
  return { name: c.song.en + variant, sub: sub.filter(Boolean).join(" · ") };
}
