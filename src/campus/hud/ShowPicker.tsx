import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { assetUrl } from "../../remoteAssets";
import type { KeyLike } from "../walkState";
import type { PickerItem } from "../performance";

const jacketUrl = (id: string) => assetUrl(`/assets/live/jacket/${id}.webp`);

/**
 * A list to pick from (CampusMenu.cs as the shows use it): a venue's concerts, or a show's songs, in the game's own
 * pictures: a song as its jacket (the game's JacketId, as the front page's setlists show them; a song the game's table has
 * no jacket for, its title on the tile), a concert as its songs' jackets. The songs' note (what the data lacks), the same
 * for all of a show's songs, is said once under the heading. The one playing is marked (opened from the concert bar).
 * The arrows or WASD move the highlight, Enter picks, Esc closes (through the shows' `menu` layer: bindKeys); a click or
 * tap picks, Close or a tap round it closes. On a phone it fills the screen but its edges.
 */
export function ShowPicker({ title, sub, items, close, bindKeys }: {
  title: string;
  sub?: string | null;
  items: PickerItem[];
  close: () => void;
  /** Its keys while it's up (CampusShows.bindPickerKeys); returns the unbinding. */
  bindKeys: (keys: (e: KeyLike) => boolean) => () => void;
}) {
  const songs = items.some((i) => i.jacket !== undefined);
  const [selected, setSelected] = useState(() => Math.max(0, items.findIndex((i) => i.current)));
  const boxes = useRef<(HTMLButtonElement | null)[]>([]);
  // a new list (a concert's songs after its hall's concerts) starts at its top, on the song playing
  useEffect(() => setSelected(Math.max(0, items.findIndex((i) => i.current))), [items]);
  const live = useRef({ items, selected });
  live.current = { items, selected };

  useEffect(
    () =>
      bindKeys((e) => {
        const { items, selected } = live.current;
        if (e.code === "Enter" || e.code === "NumpadEnter") {
          if (!e.repeat) items[selected]?.pick();
          return true;
        }
        // (a line of the grid: the boxes level with the first)
        const top = boxes.current[0]?.offsetTop;
        const line = Math.max(1, boxes.current.filter((b) => b && b.offsetTop === top).length);
        const d = ({ ArrowDown: line, KeyS: line, ArrowUp: -line, KeyW: -line, ArrowRight: 1, KeyD: 1, ArrowLeft: -1, KeyA: -1 } as Record<string, number>)[e.code];
        if (d === undefined) return false;
        setSelected(Math.max(0, Math.min(items.length - 1, selected + d)));
        return true;
      }),
    [bindKeys],
  );

  // the highlight wholly in view, no further
  useLayoutEffect(() => {
    boxes.current[selected]?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const stop = (e: React.PointerEvent) => e.stopPropagation();
  const chips = [...new Set(items.map((i) => i.chip))];
  const shared = chips.length === 1 ? chips[0] : null;
  const pick = (i: number) => (e: React.MouseEvent) => {
    e.stopPropagation();
    setSelected(i);
    items[i].pick();
  };
  const ref = (i: number) => (el: HTMLButtonElement | null) => void (boxes.current[i] = el);

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 p-3" onPointerDown={stop} onClick={close}>
      <div
        role="dialog"
        aria-label={title}
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col rounded-3xl bg-black/65 p-4 text-white backdrop-blur-sm"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-jp text-lg font-medium leading-snug">{title}</h2>
            {sub && <p className="truncate font-jp text-sm text-white/75">{sub}</p>}
            {shared && <p className="mt-1.5 inline-block rounded-xl border border-white/40 bg-white/15 px-3 py-0.5 text-xs">{shared}</p>}
          </div>
          <button type="button" onClick={close} className="flex min-h-11 shrink-0 items-center rounded-full bg-white px-4 text-sm text-ink">
            Close
          </button>
        </div>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 py-1">
          <div className={`grid gap-x-3 gap-y-4 ${songs ? "grid-cols-3 sm:grid-cols-4" : "grid-cols-2 sm:grid-cols-4"}`}>
            {items.map((item, i) => (
              <button
                key={i}
                ref={ref(i)}
                type="button"
                aria-current={item.current || undefined}
                onClick={pick(i)}
                className="group flex min-w-0 scroll-my-2 flex-col text-left focus-visible:outline-none"
              >
                <span
                  className={`relative block aspect-square w-full overflow-hidden rounded-lg bg-white/10 outline-offset-2 group-focus-visible:outline group-focus-visible:outline-[3px] group-focus-visible:outline-white ${i === selected ? "outline outline-[3px] outline-white" : item.current ? "outline outline-[3px] outline-game-accent" : ""}`}
                >
                  <Art item={item} />
                  {songs && (
                    <span className={`absolute left-1 top-1 rounded px-1 text-[11px] font-medium tabular-nums leading-4 ${item.current ? "bg-game-grad" : "bg-black/60"}`}>
                      {item.current ? "Playing" : String(i + 1).padStart(2, "0")}
                    </span>
                  )}
                </span>
                <span className={`mt-1.5 w-full font-jp text-sm leading-snug ${songs ? "block truncate" : "line-clamp-2"}`}>{item.label}</span>
                <span className="block w-full truncate font-jp text-xs text-white/60">{[item.sub, item.length].filter(Boolean).join("  ·  ")}</span>
                {!shared && item.chip && <span className="mt-1 rounded-xl border border-white/40 bg-white/15 px-2 py-0.5 text-[11px]">{item.chip}</span>}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A song's jacket (its title where the game has none), or a concert's songs' jackets: four in a square, else its first. */
function Art({ item }: { item: PickerItem }) {
  const img = (id: string, key?: number) => <img key={key} src={jacketUrl(id)} alt="" width={288} height={288} loading="lazy" className="h-full w-full object-cover transition group-hover:brightness-110" />;
  const words = (s: string) => (
    <span className="flex h-full items-center justify-center p-1.5 text-center font-jp text-xs leading-tight text-white/85">{s}</span>
  );
  if (item.jackets) {
    const art = [...new Set(item.jackets.filter((j): j is string => !!j))];
    if (art.length >= 4) return <span className="grid h-full w-full grid-cols-2 grid-rows-2">{art.slice(0, 4).map((id, k) => img(id, k))}</span>;
    return art.length ? img(art[0]) : words(item.label);
  }
  return item.jacket ? img(item.jacket) : words(item.label);
}
