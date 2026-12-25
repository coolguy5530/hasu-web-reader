import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { fmtClock } from "../live/format";
import { assetUrl } from "../remoteAssets";

/**
 * The Project SEKAI MVs list, shared by the front page's Project SEKAI tab and the MV player's MVs modal (MvBrowser):
 * public/data/pjsk_mv_index.json (scripts/build_pjsk_mv_index.py) in the game's order. Each row shows the MV's own
 * dancers by the game's character icons, ringed in the colour of the unit whose version they dance (pjsk/ui/,
 * scripts/export_pjsk_ui_icons.py). The list narrows by unit as the game's music select does (by music tag: ロキ is
 * VIRTUAL SINGER and Leo/need), then by one of that unit's characters dancing, and by a box matching titles in either
 * language and dancers' names. The filter is the caller's (the front page keeps it in the link, the modal on the device).
 */

/**
 * [id, Japanese name, English title or null when the same, seconds, dancers as [character, unit], units, and from format
 * /3: published (YYYY-MM-DD), lyricist, composer, arranger]
 */
export type MvRow = [number, string, string | null, number, [number, number][], number[], (string | null)?, (string | null)?, (string | null)?, (string | null)?];
export interface MvIndex {
  /** [key, name, colour or null], the game's unit order, then "other" */
  units: [string, string, string | null][];
  /** character id → [English name, own unit] */
  characters: Record<string, [string, number]>;
  mvs: MvRow[];
}
export interface MvFilter {
  unit: string | null;
  chr: number | null;
}

const BASE = import.meta.env.BASE_URL;
/** A row shows this many dancers' icons; past it, one fewer and a count (Pentatonic has all 26) */
const MAX_ICONS = 6;
const chrIcon = (id: number) => assetUrl(`/assets/pjsk/ui/chr_ts_${id}_g2.webp`);
/** For the search: case, width and spaces folded (the gacha list's), and katakana as hiragana (ロキ, ろき) */
const foldKana = (s: string) =>
  s.normalize("NFKC").toLowerCase().replace(/\s+/g, "").replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

const pill = (on: boolean) =>
  `flex h-11 shrink-0 items-center justify-center rounded-lg border focus-visible:outline focus-visible:outline-2 focus-visible:outline-action ${
    on ? "border-action bg-action/15" : "border-line bg-surface hover:border-muted"
  }`;

export function MvList({ data, filter, onFilter, current, bleed = "-mx-5 px-5 md:mx-0 md:px-0", summary }: {
  data: MvIndex;
  filter: MvFilter;
  onFilter: (f: MvFilter) => void;
  /** the MV playing (the modal): marked, and its row gets data-mv for scrolling to */
  current?: number;
  /** the pill rows' negative margin and padding, to scroll edge to edge inside the caller's padding */
  bleed?: string;
  /** the count line, given how many show of all */
  summary?: (shown: number, total: number, filtered: boolean) => string;
}) {
  const [query, setQuery] = useState("");
  const unitIdx = filter.unit ? data.units.findIndex(([key]) => key === filter.unit) : -1;
  /** The unit's own characters, then the VIRTUAL SINGERs who dance its version of a song (Leo/need's Miku) */
  const members = useMemo(() => {
    if (unitIdx < 0) return [];
    const own = Object.entries(data.characters)
      .filter(([, [, u]]) => u === unitIdx)
      .map(([id]) => Number(id));
    const guests = new Set<number>();
    for (const [, , , , dancers] of data.mvs) for (const [c, u] of dancers) if (u === unitIdx && !own.includes(c)) guests.add(c);
    return [...own, ...[...guests].sort((a, b) => a - b)];
  }, [data, unitIdx]);
  const chr = filter.chr !== null && members.includes(filter.chr) ? filter.chr : null;
  const shown = useMemo(() => {
    const q = foldKana(query);
    return data.mvs.filter(
      ([, name, title, , dancers, units]) =>
        (unitIdx < 0 || units.includes(unitIdx)) &&
        (chr === null || dancers.some(([c]) => c === chr)) &&
        (!q ||
          foldKana(name).includes(q) ||
          (title !== null && foldKana(title).includes(q)) ||
          dancers.some(([c]) => foldKana(data.characters[c]?.[0] ?? "").includes(q))),
    );
  }, [data, query, unitIdx, chr]);
  const usedUnits = useMemo(() => new Set(data.mvs.flatMap((m) => m[5])), [data]);
  const filtered = unitIdx >= 0 || query !== "";

  return (
    <>
      {summary && <p className="mt-0.5 text-sm text-muted">{summary(shown.length, data.mvs.length, filtered)}</p>}
      <label className="mt-3 flex h-11 max-w-sm items-center gap-2 rounded-lg border border-line bg-surface px-3 focus-within:outline focus-within:outline-2 focus-within:outline-action">
        <Search size={16} className="shrink-0 text-muted" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a song or singer"
          aria-label="Find a song or singer"
          className="min-w-0 flex-1 bg-transparent text-[16px] text-fg placeholder:text-muted focus:outline-none"
        />
      </label>
      <div role="group" aria-label="Unit" className={`mt-2 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] ${bleed}`}>
        <button type="button" aria-pressed={unitIdx < 0} onClick={() => onFilter({ unit: null, chr: null })} className={`${pill(unitIdx < 0)} px-3.5 text-sm`}>
          All
        </button>
        {data.units.map(([key, name], i) =>
          !usedUnits.has(i) ? null : key === "other" ? (
            <button key={key} type="button" aria-pressed={unitIdx === i} onClick={() => onFilter({ unit: key, chr: null })} className={`${pill(unitIdx === i)} px-3.5 text-sm`}>
              {name}
            </button>
          ) : (
            <button
              key={key}
              type="button"
              aria-pressed={unitIdx === i}
              aria-label={name}
              title={name}
              onClick={() => onFilter({ unit: unitIdx === i ? null : key, chr: null })}
              className={`${pill(unitIdx === i)} w-11`}
            >
              <img src={assetUrl(`/assets/pjsk/ui/unit_${key}.webp`)} alt="" width={64} height={64} className="h-7 w-7 rounded-md" />
            </button>
          ),
        )}
      </div>
      {members.length > 0 && (
        <div role="group" aria-label={`${data.units[unitIdx][1]} members`} className={`mt-1 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] ${bleed}`}>
          {members.map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={chr === id}
              aria-label={data.characters[id][0]}
              title={data.characters[id][0]}
              onClick={() => onFilter({ unit: filter.unit, chr: chr === id ? null : id })}
              className={`${pill(chr === id)} w-11 rounded-full`}
            >
              <img src={chrIcon(id)} alt="" width={128} height={128} className="h-9 w-9" />
            </button>
          ))}
        </div>
      )}
      <ol className="mt-3 grid border-t border-line sm:grid-cols-2 sm:gap-x-8 lg:grid-cols-3">
        {shown.map(([id, name, title, seconds, dancers]) => (
          <li key={id} className="border-b border-line" data-mv={id}>
            <a
              href={`${BASE}live.html?mv=${id}`}
              aria-current={current === id ? "page" : undefined}
              className={`group flex items-center gap-3 py-2.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-action ${current === id ? "text-action" : ""}`}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm group-hover:underline group-hover:underline-offset-4">{title ?? name}</span>
                {title && <span className="block truncate font-jp text-xs text-muted">{name}</span>}
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span role="img" className="flex items-center -space-x-1.5" aria-label={dancers.map(([c]) => data.characters[c]?.[0]).join(", ")}>
                  {dancers.slice(0, dancers.length > MAX_ICONS ? MAX_ICONS - 1 : MAX_ICONS).map(([c, u], k) => (
                    <img
                      key={k}
                      src={chrIcon(c)}
                      alt=""
                      width={128}
                      height={128}
                      loading="lazy"
                      className="h-6 w-6 rounded-full"
                      style={data.units[u][2] ? { boxShadow: `0 0 0 1.5px ${data.units[u][2]}` } : undefined}
                    />
                  ))}
                  {dancers.length > MAX_ICONS && <span className="!ml-1 text-xs tabular-nums text-muted">+{dancers.length - MAX_ICONS + 1}</span>}
                </span>
                <span className="text-xs tabular-nums text-muted">{fmtClock(seconds, seconds)}</span>
              </span>
            </a>
          </li>
        ))}
      </ol>
      {shown.length === 0 && <p className="mt-3 text-sm text-muted">No song matches{query ? ` “${query}”` : ""}.</p>}
    </>
  );
}
