import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { OutfitCard } from "../../characters/OutfitCard";
import type { KeyLike, WalkState } from "../walkState";

/**
 * The walk's side lists (a port of the Unity walk's CampusMenu.cs: the wardrobe, the month, the time of day): a panel on
 * the right, leaving her in view (the outfit she's trying on), its items as cards where they have pictures (the character
 * viewer's outfit cards, OutfitCard.tsx: a tick on the one that's on, a chip such as "Hair 2") and rows where they don't.
 * Open, it's the walk's `menu` layer (walkState.ts): the arrows or WASD move the highlight (by a card or a row, and a line
 * of cards up and down), Enter picks, Esc closes; the highlight is kept scrolled into view. A click picks too, Close closes.
 *
 * Its look (Unity's, after the site's): the panel dark and see-through (black 60%), rounded; the highlighted card ringed in
 * white, the one that's on in the accent; the highlighted row in the game's gradient, the one that's on ringed in white.
 * On a phone it's the lower part of the screen, across it.
 */

export interface ListItem {
  key: string;
  label: string;
  /** The line under it (the Japanese). */
  sub?: string | null;
  /** It's the one that's on (worn, picked): the tick, and the highlight starts on it. */
  on?: boolean;
  /** Its card's picture; a list with none is rows. */
  picture?: string | null;
  /** A note on the picture's corner ("Hair 2"), or on a row after its line. */
  chip?: string | null;
  pick: () => void;
}

/** Cards to a line (Unity's three). */
const COLUMNS = 3;

export function CampusList({ id, heading, items, walk, onClose }: {
  /** Which list it is: a new one starts on its item that's on, at its top; the same one again stays where it was. */
  id: string;
  heading: string;
  items: ListItem[];
  /** Its keys come through the walk's `menu` layer while it's open. */
  walk: WalkState;
  onClose: () => void;
}) {
  const grid = items.some((i) => i.picture);
  const [selected, setSelected] = useState(() => Math.max(0, items.findIndex((i) => i.on)));
  const boxes = useRef<(HTMLElement | null)[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const shown = useRef(id);
  // a new list starts on the item that's on, at its top; the same one again (after a change of clothes, a clock's tick in
  // its heading) stays where it was
  useEffect(() => {
    if (shown.current === id) return;
    shown.current = id;
    setSelected(Math.max(0, items.findIndex((i) => i.on)));
    scroller.current?.scrollTo({ top: 0 });
  }, [id, items]);
  // (a list that got shorter keeps its highlight on an item)
  useEffect(() => setSelected((i) => Math.min(i, Math.max(0, items.length - 1))), [items.length]);
  const live = useRef({ items, selected, onClose, grid });
  live.current = { items, selected, onClose, grid };

  // its keys, while it's open (the walk under it gets none)
  useEffect(() => {
    const keys = (e: KeyLike) => {
      const { items, selected, onClose, grid } = live.current;
      if (e.code === "Escape") {
        if (!e.repeat) onClose();
        return true;
      }
      if (e.code === "Enter" || e.code === "NumpadEnter") {
        if (!e.repeat) items[selected]?.pick();
        return true;
      }
      const line = grid ? COLUMNS : 1;
      const d = ({ ArrowDown: line, KeyS: line, ArrowUp: -line, KeyW: -line } as Record<string, number>)[e.code]
        ?? (grid ? ({ ArrowRight: 1, KeyD: 1, ArrowLeft: -1, KeyA: -1 } as Record<string, number>)[e.code] : undefined);
      if (d === undefined) return false;
      setSelected(Math.max(0, Math.min(items.length - 1, selected + d)));
      return true;
    };
    return walk.openLayer("menu", keys);
  }, [walk]);

  // the highlight wholly in view, no further
  useLayoutEffect(() => {
    boxes.current[selected]?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const pick = (i: number) => {
    setSelected(i);
    items[i].pick();
  };

  return (
    <div
      className="pointer-events-auto absolute inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] top-[42%] flex flex-col rounded-3xl bg-black/60 p-4 text-white backdrop-blur-sm sm:left-auto sm:right-[max(1rem,env(safe-area-inset-right))] sm:top-20 sm:bottom-28 sm:w-[min(520px,calc(100vw-2rem))]"
      onPointerDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-label={heading}
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="min-w-0 truncate text-lg font-medium">{heading}</h2>
        <button type="button" onClick={onClose} className="flex min-h-11 shrink-0 items-center rounded-full bg-white px-4 text-sm text-ink">
          Close
        </button>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 py-1">
        {grid ? (
          <div className="grid grid-cols-3 gap-3">
            {items.map((item, i) => (
              <div key={item.key} ref={(el) => void (boxes.current[i] = el)} className="scroll-my-2">
                <OutfitCard
                  picture={item.picture ?? null}
                  title={item.label}
                  sub={item.sub ?? ""}
                  on={!!item.on}
                  chip={item.chip}
                  ring={i === selected ? "outline outline-[3px] outline-offset-2 outline-white" : item.on ? "outline outline-[3px] outline-offset-2 outline-game-accent" : ""}
                  onClick={() => pick(i)}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {items.map((item, i) => {
              const under = [item.sub, item.chip].filter(Boolean).join("  ·  ");
              return (
                <button
                  key={item.key}
                  ref={(el) => void (boxes.current[i] = el)}
                  type="button"
                  onClick={() => pick(i)}
                  aria-pressed={!!item.on}
                  className={`scroll-my-2 rounded-3xl border-[3px] px-5 py-2.5 text-left ${i === selected ? "bg-game-grad" : item.on ? "bg-white/20" : "bg-white/[0.08]"} ${item.on ? "border-white" : "border-transparent"}`}
                >
                  <div className="text-base">{item.on ? "✓  " : ""}{item.label}</div>
                  {under && <div className="mt-0.5 font-jp text-sm text-white/75">{under}</div>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
