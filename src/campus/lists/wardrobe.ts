import { costumeLabel, costumeThumbUrl, usualHairs } from "../../characters/outfits";
import { outfitOf, type CostumeCatalog } from "../../live/wardrobe";
import type { ListItem } from "./CampusList";

/**
 * Her wardrobe (the Unity walk's CampusBootstrap.ShowWardrobe): every outfit of hers the site can build, in the order the
 * Unity walk lists them (series, then hairstyle), named and pictured as the character viewer's cards are (OutfitCard:
 * its thumbnail, "Hair 2" on a hairstyle that isn't her usual one), the one she wears ticked. Picking one puts it on her
 * where she stands.
 */
export function wardrobeItems(catalog: CostumeCatalog, cid: number, worn: string, wear: (id: string) => void): ListItem[] {
  const usual = usualHairs(catalog).get(cid);
  return catalog.costumes
    .filter((c) => c.characterId === cid && c.exported)
    .sort((a, b) => a.seriesId - b.seriesId || a.hair - b.hair)
    .map((c) => {
      const { name, sub } = costumeLabel(catalog, c.id);
      return {
        key: c.id,
        label: name,
        sub,
        on: c.id === outfitOf(worn),
        picture: c.thumb ? costumeThumbUrl(c.id) : null,
        chip: c.hair !== usual ? `Hair ${c.hair}` : null,
        pick: () => wear(c.id),
      };
    });
}
