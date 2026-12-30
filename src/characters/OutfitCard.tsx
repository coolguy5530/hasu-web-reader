import type { ReactNode } from "react";
import { Check, Shirt } from "lucide-react";
import { SOFT_TEXT, pickedRing } from "./outfits";

/**
 * An outfit's card (the character viewer's Outfit panel, and any other outfit picker): its thumbnail at 3:4, a tick on the
 * one she wears, a badge and a chip on its corner ("Hair 2" for a hairstyle that isn't her usual one), and under it the
 * name and the line under it on white. Its colours are its own (the tile's tint falls back to the light windows' where
 * the page sets no member theme), so it reads the same on any panel.
 */

export function OutfitCard({ picture, title, sub, on, available = true, badge, chip, ring, tooltip, onClick }: {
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
  /** Its ring's classes (the picked one's and a hovered one's, pickedRing, unless a picker has its own). */
  ring?: string;
  tooltip?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={!available}
      aria-pressed={on}
      title={tooltip}
      className={`flex w-full flex-col overflow-hidden rounded-lg bg-[var(--mc-soft,#f0f2f5)] text-left disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-game-accent ${ring ?? pickedRing(on)}`}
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
