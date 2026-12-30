import { assetUrl } from "../remoteAssets";
import { costumeTitle } from "../live/costumeTitle";
import type { CostumeCatalog } from "../live/wardrobe";

/** What the outfit pickers share (OutfitCard.tsx draws their card): pictures, names, the hairstyle tag, the windows' grey and ring. */

/** A costume's card picture (scripts/render_costume_thumbs.mjs). */
export const costumeThumbUrl = (id: string) => assetUrl(`/assets/live/costume-thumb/${id}.webp`);

/** A costume's name and the line under it (costumeTitle: a live costume's song, else its masterdata series). */
export function costumeLabel(catalog: CostumeCatalog | null, id: string): { name: string; sub: string } {
  const c = catalog?.costumes.find((x) => x.id === id);
  if (!c || !catalog) return { name: id.replace("3d_costume_", ""), sub: "" };
  const { name, sub } = costumeTitle(c, catalog);
  return { name, sub: sub || c.nameJa };
}

/** Each member's usual hairstyle (most of her costumes'): the others are tagged on their cards. */
export function usualHairs(catalog: CostumeCatalog | null): Map<number, number> {
  const count = new Map<number, Map<number, number>>();
  for (const c of catalog?.costumes ?? []) {
    const hers = count.get(c.characterId) ?? new Map<number, number>();
    hers.set(c.hair, (hers.get(c.hair) ?? 0) + 1);
    count.set(c.characterId, hers);
  }
  return new Map([...count].map(([who, hairs]) => [who, [...hairs].sort((a, b) => b[1] - a[1])[0][0]]));
}

/** The grey under a name on the light windows (docs/ui.md: 5.9:1 on white). */
export const SOFT_TEXT = "text-[#5b6474]";

/** The ring of the item she has on, and a hovered one's. */
export const pickedRing = (on: boolean) =>
  on ? "outline outline-[3px] outline-offset-2 outline-game-accent" : "hover:outline hover:outline-2 hover:outline-offset-2 hover:outline-[#c9ced8]";
