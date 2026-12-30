import type { ReactNode, Ref } from "react";
import { Check, Shirt } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { costumeTitle } from "../live/costumeTitle";
import type { CostumeCatalog } from "../live/wardrobe";

/**
 * An outfit's card (the character viewer's Outfit panel; the campus walk's wardrobe draws the same): its thumbnail at 3:4,
 * a tick on the one she wears, a badge and a chip on its corner ("Hair 2" for a hairstyle that isn't her usual one), and
 * under it the name and the line under it on white.
 */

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

/** The ring of the outfit she wears, and a hovered one's. */
export const pickedRing = (on: boolean) =>
  on ? "outline outline-[3px] outline-offset-2 outline-game-accent" : "hover:outline hover:outline-2 hover:outline-offset-2 hover:outline-[#c9ced8]";

export function OutfitCard({ picture, title, sub, on, available = true, badge, chip, ring, tooltip, onClick, buttonRef, tabIndex }: {
  /** Its thumbnail, or null for the shirt in its place. */
  picture: string | null;
  title: string;
  sub: string;
  /** She wears it: the tick. */
  on: boolean;
  /** The viewer can load it (greyed and not pickable otherwise). */
  available?: boolean;
  badge?: ReactNode;
  chip?: string | null;
  /** Its ring's classes (pickedRing, or a list's own). */
  ring: string;
  tooltip?: string;
  onClick: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
  tabIndex?: number;
}) {
  return (
    <button
      ref={buttonRef}
      tabIndex={tabIndex}
      onClick={onClick}
      disabled={!available}
      aria-pressed={on}
      title={tooltip}
      className={`flex w-full flex-col overflow-hidden rounded-lg bg-[var(--mc-soft)] text-left disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-game-accent ${ring}`}
    >
      <div className="relative aspect-[3/4] w-full">
        {picture ? (
          <img src={picture} alt="" loading="lazy" className={`h-full w-full object-cover ${available ? "" : "opacity-30 grayscale"}`} />
        ) : (
          <div className="flex h-full items-center justify-center text-[#c9ced8]"><Shirt size={36} /></div>
        )}
        {on && (
          <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-game-accent text-white">
            <Check size={14} strokeWidth={3} />
          </span>
        )}
        <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1">
          {badge}
          {chip && <span className="rounded bg-white/90 px-1.5 text-[11px] text-[#1b2230]">{chip}</span>}
        </span>
      </div>
      <div className="bg-white px-2 py-1.5">
        <div className={`truncate text-sm ${available ? "text-[#1b2230]" : SOFT_TEXT}`}>{title}</div>
        <div className={`truncate font-jp text-[11px] ${SOFT_TEXT}`}>{available ? sub : "Not available"}</div>
      </div>
    </button>
  );
}
