import { Bookmark, Redo2, Star, Undo2, X } from "lucide-react";
import { MemberBadge } from "../components/MemberBadge";
import { useSideScrollRow } from "../components/scrollCarousel";
import { assetUrl } from "../remoteAssets";
import { characterOf, faceOf, outfitOf, type CostumeCatalog } from "../live/wardrobe";
import { costumeTitle } from "../live/costumeTitle";
import type { SavedLook } from "./favourites";

/**
 * The character viewer's favourites, looks and undo buttons (favourites.ts, sceneHistory.ts), in the viewer's light
 * windows: the game's accent #73a1ff for a starred item (amber is the site's warning colour, docs/ui.md).
 */

const SOFT_TEXT = "text-[#5b6474]";

/**
 * A star to keep something among the favourites. `tile`: over a picture tile's top left corner, a 28 px disc (its tap
 * area 44 px), shown on a touch screen always and with a mouse on hover, focus or when starred; `row`: a 44 px
 * button at a list row's end. The tile it sits on needs `group` and `relative`.
 */
export function StarButton({ on, onToggle, label, kind = "tile" }: { on: boolean; onToggle: () => void; label: string; kind?: "tile" | "row" }) {
  const shown = on ? "" : kind === "tile" ? "[@media(pointer:fine)]:opacity-0 group-hover:opacity-100 focus-visible:opacity-100" : "";
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      aria-pressed={on}
      aria-label={on ? `Unstar ${label}` : `Star ${label}`}
      title={on ? "In your favourites" : "Add to favourites"}
      className={
        kind === "tile"
          ? `absolute left-1 top-1 z-[1] flex h-7 w-7 items-center justify-center rounded-full bg-white/90 shadow-sm after:absolute after:-inset-2 after:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-game-accent ${shown}`
          : `flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-game-pale focus-visible:outline focus-visible:outline-2 focus-visible:outline-game-accent`
      }
    >
      <Star size={kind === "tile" ? 15 : 18} strokeWidth={2.25} className={on ? "fill-game-accent text-game-accent" : "text-[#8a93a3]"} />
    </button>
  );
}

/**
 * Saved looks (an outfit, a face and a motion), each a tile of the outfit's picture with her badge: a tap puts it on
 * the chosen member; Save look keeps what she has on now.
 */
export function LooksRow({ looks, catalog, current, onApply, onSave, onDelete, canSave }: {
  looks: SavedLook[];
  catalog: CostumeCatalog | null;
  /** The look she has on now, if it's one of these (its tile is ringed). */
  current: string | null;
  onApply: (look: SavedLook) => void;
  onSave: () => void;
  onDelete: (id: string) => void;
  canSave: boolean;
}) {
  const row = useSideScrollRow<HTMLDivElement>();
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-2">
        <h3 className="flex-1 text-xs font-medium">Looks</h3>
        <button
          onClick={onSave}
          disabled={!canSave}
          className="flex min-h-[40px] items-center gap-1.5 rounded-full bg-game-pale px-3 text-sm text-game-accent hover:bg-[#e3f0ff] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-accent"
          title="Keep her outfit, face and motion to put on again"
        >
          <Bookmark size={15} /> Save look
        </button>
      </div>
      {looks.length === 0 ? (
        <p className={`text-xs ${SOFT_TEXT}`}>Keep her outfit, face and motion to put back in one tap.</p>
      ) : (
        <div ref={row.ref} style={row.style} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="list" aria-label="Saved looks">
          {looks.map((l) => {
            const outfit = outfitOf(l.worn);
            const c = catalog?.costumes.find((x) => x.id === outfit);
            const who = characterOf(faceOf(l.worn));
            const on = l.id === current;
            return (
              <div key={l.id} role="listitem" className="relative w-16 shrink-0">
                <button
                  onClick={() => onApply(l)}
                  aria-pressed={on}
                  aria-label={`Look: ${c && catalog ? costumeTitle(c, catalog).name : outfit}`}
                  title={new Date(l.saved).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                  className={`block w-full overflow-hidden rounded-lg bg-[#f0f2f5] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-game-accent ${on ? "outline outline-[3px] outline-offset-2 outline-game-accent" : "hover:outline hover:outline-2 hover:outline-offset-2 hover:outline-[#c9ced8]"}`}
                >
                  <span className="relative block aspect-[3/4]">
                    {c?.thumb && <img src={assetUrl(`/assets/live/costume-thumb/${outfit}.webp`)} alt="" loading="lazy" className="h-full w-full object-cover" />}
                    <MemberBadge characterId={who} size={18} decorative className="absolute bottom-1 left-1 ring-2 ring-white" />
                  </span>
                </button>
                <button
                  onClick={() => onDelete(l.id)}
                  aria-label="Delete this look"
                  title="Delete"
                  className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-game-slate text-white ring-2 ring-white after:absolute after:-inset-2 after:content-['']"
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Undo and redo: two round buttons in the viewer's white, as the stage's others. */
export function UndoButtons({ canUndo, canRedo, onUndo, onRedo, className = "" }: {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  className?: string;
}) {
  const btn = "flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#1b2230] hover:bg-game-pale disabled:text-[#c2c8d2] disabled:hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-game-accent";
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? "⌘" : "Ctrl+";
  return (
    <div className={`gap-2 ${className}`} role="group" aria-label="Undo">
      <button
        onClick={(e) => {
          e.currentTarget.blur();
          onUndo();
        }}
        disabled={!canUndo}
        className={btn}
        aria-label="Undo"
        title={`Undo (${mod}Z)`}
      >
        <Undo2 size={18} />
      </button>
      <button
        onClick={(e) => {
          e.currentTarget.blur();
          onRedo();
        }}
        disabled={!canRedo}
        className={btn}
        aria-label="Redo"
        title={`Redo (${mac ? "⇧⌘Z" : "Ctrl+Shift+Z"})`}
      >
        <Redo2 size={18} />
      </button>
    </div>
  );
}
