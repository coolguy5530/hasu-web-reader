// the MV folders' versions first, before any module asks for a file (src/mv/versions.ts)
import "../mv/versions";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LayoutGrid, List, Loader2, Play, RotateCcw, Search, X } from "lucide-react";
import { MemberBadge } from "../components/MemberBadge";
import { characterOf } from "../live/castLetters";
import { CAST_NAMES_EN } from "../live/memberColors";
import type { CostumeCatalog } from "../live/wardrobe";
import { loadCostumeCatalog } from "../live/costumeCatalog";
import { MV_PICKER_WORDS, castToken, dancingPositions, defaultCast } from "../mv/cast";
import { fold } from "../gacha/listState";
import { fmtClock } from "../live/format";
import type { MvJson, MvVocal } from "../mv/format";
import type { MvIndex, MvRow } from "../mv/MvList";
import { vocalSingers, vocalTypeLabel } from "../mv/pjskNames";
import { useWide } from "./HomeNav";
import { assetUrl } from "../remoteAssets";
import { useData } from "./useData";

/**
 * The front page's Project SEKAI view (?tab=sekai: no tab, the footer's stamp opens it), laid out as the game's music
 * select (ScreenLayerFreeLiveMusicSelect, read from the 7.2.0 app's asset pack; docs/pjsk-mv.md, "The Project SEKAI tab"): the unit tabs down the left
 * (MusicSelectUnitTabList, the game's tab icons, white off and in the unit's colour on), the songs as a grid of jackets
 * (MusicSelectGridView: square jackets, a white frame round the chosen one) and the chosen song on the right where the
 * game has its phone (ScreenLayerFreeLiveCellPhone: the jacket over a blur of itself, title, creators), here with its
 * vocal versions and a Play button. On a narrow screen the song opens as a sheet. Picking the chosen jacket again plays
 * it, as in the game. The game's sort (default, release date, title) and its jacket / list switch are kept; the list is
 * the tab's earlier one, with each MV's own dancers.
 *
 * The songs are the MV player's (live.html?mv=<id>), from pjsk/mv/index.json (scripts/build_pjsk_mv_index.py, format /3: the release date sorts Newest, the creators show in the panel)
 * with the site's copy as the fallback. The unit, member and song stay in the link (?unit=&chr=&song=).
 */

const BASE = import.meta.env.BASE_URL;
const MV_INDEX_URL = assetUrl("/assets/pjsk/mv/index.json");
const UI = "/assets/pjsk/ui";
/** The game's tab order (CategoryTabType): ALL, VIRTUAL SINGER, the five units, other */
const TAB_ORDER = ["piapro", "light_sound", "idol", "street", "theme_park", "school_refusal", "other"];
/** A list row shows this many dancers' icons; past it, one fewer and a count (Pentatonic has all 26) */
const MAX_ICONS = 6;
const SORTS = { default: "Default", newest: "Newest", title: "Title" } as const;
type Sort = keyof typeof SORTS;
const VIEW_KEY = "sekai-mvs:view";
const SORT_KEY = "sekai-mvs:sort";
const chrIcon = (id: number) => assetUrl(`${UI}/chr_ts_${id}_g2.webp`);
const jacket = (id: number) => assetUrl(`/assets/pjsk/jacket/${id}.webp`);
const playHref = (id: number, vocal?: string | null, cast?: string | null) =>
  `${BASE}live.html?mv=${id}${vocal ? `&vocal=${encodeURIComponent(vocal)}` : ""}${cast ? `&cast=${cast}` : ""}`;
/**
 * The costume picker with a 3D preview of each costume, built as the MV player builds its dancers (SekaiCostumePicker:
 * the files it downloads are kept, and the player reads them from there), loaded on a cast member's first hover or tap
 * (it brings three.js and the player's costume code)
 */
const loadPicker = () => import("./SekaiCostumePicker");
const CostumePickerDialog = lazy(loadPicker);
/** For the search: the gacha list's fold, and katakana as hiragana (song titles mix them: ロキ, ろき) */
const foldKana = (s: string) => fold(s).replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

function readParams(): { unit: string | null; chr: number | null; song: number | null } {
  const p = new URLSearchParams(location.search);
  const n = (k: string) => {
    const v = Number(p.get(k));
    return Number.isInteger(v) && v > 0 ? v : null;
  };
  return { unit: p.get("unit"), chr: n("chr"), song: n("song") };
}

function writeParams(v: Record<string, string | number | null>) {
  const url = new URL(location.href);
  for (const [k, x] of Object.entries(v)) {
    if (x === null || x === "") url.searchParams.delete(k);
    else url.searchParams.set(k, String(x));
  }
  history.replaceState(history.state, "", url);
}

function stored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

/** Wide enough for the song panel beside the grid (Tailwind's lg) */
const PANEL_WIDE = "(min-width: 1024px)";

/** "kz", or "Lyrics: a · Music: b · Arrangement: c" when they differ */
function creators(row: MvRow): string | null {
  // ("-": the master's none, Happy Synthesizer's arranger)
  const [lyrics, music, arrangement] = [row[7], row[8], row[9]].map((x) => (x?.trim() && x.trim() !== "-" ? x.trim() : null));
  const all = [lyrics, music, arrangement].filter(Boolean);
  if (!all.length) return null;
  if (new Set(all).size === 1) return all[0]!;
  return [lyrics && `Lyrics: ${lyrics}`, music && `Music: ${music}`, arrangement && `Arrangement: ${arrangement}`].filter(Boolean).join(" · ");
}

const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";
/** The tab rail's panel: the game's bg_tab_playlist, slate #58587e at half opacity */
const RAIL = "bg-[#58587e]/50";
/**
 * The chosen jacket's frame (frame_select_r8_wh behind the jacket, 268 px round a 224 px one: a white edge round a
 * 30% white band), with a faint dark edge so it shows on the light theme too
 */
const CHOSEN_FRAME = "0 0 0 4px rgb(255 255 255 / 0.3), 0 0 0 7px #fff, 0 0 0 8.5px rgb(0 0 0 / 0.3)";

/** the unit and member picked in the MV player's MVs modal (the front page keeps them in its URL instead) */
const EMBED_KEY = "mv-browser:music-select";

function readEmbedded(current: number): { unit: string | null; chr: number | null; song: number | null } {
  try {
    const v = JSON.parse(localStorage.getItem(EMBED_KEY) ?? "{}");
    return { unit: typeof v.unit === "string" ? v.unit : null, chr: typeof v.chr === "number" ? v.chr : null, song: current };
  } catch {
    return { unit: null, chr: null, song: current };
  }
}

/**
 * The Project SEKAI tab's music select. `embedded`: in the MV player's MVs modal (MvBrowser): the MV playing chosen
 * first, the unit and member kept on the device rather than in the page's URL (the player's own link), no heading, the
 * song panel stuck to the top of the modal's scroll.
 */
export function SekaiMvs({ linkClass, embedded }: { linkClass: string; embedded?: { current: number } }) {
  // the bucket's list, which the daily MV ingest (scripts/pjsk_mv_ingest.py) updates without a deploy
  const index = useData<MvIndex>("pjsk_mv_index.json", true, MV_INDEX_URL);
  const data = index === "failed" || index === null ? null : index;
  const wide = useWide(PANEL_WIDE);
  const [query, setQuery] = useState("");
  const [params, setParamsState] = useState(() => (embedded ? readEmbedded(embedded.current) : readParams()));
  const [view, setViewState] = useState(() => stored(VIEW_KEY, ["grid", "list"] as const, "grid"));
  const [sort, setSortState] = useState<Sort>(() => stored(SORT_KEY, Object.keys(SORTS) as Sort[], "default"));
  const [sheet, setSheet] = useState(false);
  /** the vocal picked in the song panel, by song (the default until one is picked) */
  const [vocals, setVocals] = useState<Record<number, string>>({});
  /** costumes picked in the song panel, by song and position (the rest are the default cast) */
  const [casts, setCasts] = useState<Record<number, Record<number, string>>>({});
  const pickCostume = useCallback((id: number, position: number, costume: string | null) => setCasts((all) => {
    const mine = { ...all[id] };
    if (costume) mine[position] = costume;
    else delete mine[position];
    return { ...all, [id]: mine };
  }), []);
  /** each song's cast as the player's `cast` link token, while anything's picked (the panel works it out) */
  const [castTokens, setCastTokens] = useState<Record<number, string | null>>({});
  const onCastToken = useCallback((id: number, token: string | null) => setCastTokens((t) => (t[id] === token ? t : { ...t, [id]: token })), []);
  const pickVocal = useCallback((id: number, ab: string | null) => setVocals((v) => {
    const next = { ...v };
    if (ab) next[id] = ab;
    else delete next[id];
    return next;
  }), []);
  const closeSheet = useCallback(() => setSheet(false), []);
  const setParams = (v: Partial<typeof params>) => {
    setParamsState((p) => {
      const next = { ...p, ...v };
      if (embedded) {
        try {
          localStorage.setItem(EMBED_KEY, JSON.stringify({ unit: next.unit, chr: next.chr }));
        } catch { /* private mode */ }
      }
      return next;
    });
    if (!embedded) writeParams(v);
  };
  const setView = (v: "grid" | "list") => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch { /* private mode */ }
  };
  const setSort = (v: Sort) => {
    setSortState(v);
    try {
      localStorage.setItem(SORT_KEY, v);
    } catch { /* private mode */ }
  };

  const unitIdx = data && params.unit ? data.units.findIndex(([key]) => key === params.unit) : -1;
  const tabs = useMemo(() => {
    if (!data) return [];
    const used = new Set(data.mvs.flatMap((m) => m[5]));
    return TAB_ORDER.map((key) => data.units.findIndex(([k]) => k === key)).filter((i) => i >= 0 && used.has(i));
  }, [data]);
  /** The unit's own characters, then the VIRTUAL SINGERs who dance its version of a song (Leo/need's Miku) */
  const members = useMemo(() => {
    if (!data || unitIdx < 0) return [];
    const own = Object.entries(data.characters)
      .filter(([, [, u]]) => u === unitIdx)
      .map(([id]) => Number(id));
    const guests = new Set<number>();
    for (const [, , , , dancers] of data.mvs) for (const [c, u] of dancers) if (u === unitIdx && !own.includes(c)) guests.add(c);
    return [...own, ...[...guests].sort((a, b) => a - b)];
  }, [data, unitIdx]);
  const chr = params.chr !== null && members.includes(params.chr) ? params.chr : null;
  const shown = useMemo(() => {
    if (!data) return [];
    const q = foldKana(query);
    const rows = data.mvs.filter(
      (row) =>
        (unitIdx < 0 || row[5].includes(unitIdx)) &&
        (chr === null || row[4].some(([c]) => c === chr)) &&
        (!q ||
          foldKana(row[1]).includes(q) ||
          (row[2] !== null && foldKana(row[2]).includes(q)) ||
          [row[7], row[8], row[9]].some((x) => x && foldKana(x).includes(q)) ||
          row[4].some(([c]) => foldKana(data.characters[c]?.[0] ?? "").includes(q))),
    );
    if (sort === "newest") return [...rows].sort((a, b) => (b[6] ?? "").localeCompare(a[6] ?? "") || b[0] - a[0]);
    if (sort === "title") return [...rows].sort((a, b) => (a[2] ?? a[1]).localeCompare(b[2] ?? b[1], "ja"));
    return rows;
  }, [data, query, unitIdx, chr, sort]);
  // the chosen song: the link's while it's in the list, else the list's first (the game picks again on a new tab)
  const selected = shown.find((r) => r[0] === params.song) ?? shown[0] ?? null;
  const filtered = unitIdx >= 0 || query !== "";

  // (embedded) the MV playing in view, once the list is there
  const scrolled = useRef(false);
  useEffect(() => {
    if (!embedded || !data || scrolled.current) return;
    scrolled.current = true;
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-mv="${embedded.current}"]`)?.scrollIntoView({ block: "center" }));
  }, [embedded, data]);
  // a sheet left open on a screen turned wide becomes the side panel
  useEffect(() => {
    if (wide) setSheet(false);
  }, [wide]);
  // the page behind the sheet holds still
  useEffect(() => {
    if (!sheet) return;
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = was;
    };
  }, [sheet]);

  const pick = (row: MvRow) => {
    if (selected?.[0] === row[0] && (wide || sheet)) {
      location.href = playHref(row[0], vocals[row[0]], castTokens[row[0]]);
      return;
    }
    setParams({ song: row[0] });
    if (!wide) setSheet(true);
  };

  if (index === "failed") {
    return (
      <section>
        <h2 className="text-lg font-medium">Project SEKAI MVs</h2>
        <p role="status" className="mt-3 text-sm text-muted">
          The list didn’t load.{" "}
          <button type="button" onClick={() => location.reload()} className={linkClass}>
            Reload the page
          </button>
        </p>
      </section>
    );
  }

  return (
    <section>
      {!embedded && <h2 className="text-lg font-medium">Project SEKAI MVs</h2>}
      <p className="mt-0.5 text-sm text-muted">
        {data ? (filtered ? `${shown.length} of ${data.mvs.length} 3D MVs` : `${data.mvs.length} 3D MVs from Project SEKAI, with their dances, cameras and vocals`) : " "}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className={`flex h-11 min-w-0 flex-1 basis-full items-center gap-2 sm:basis-56 rounded-full border border-line bg-surface px-4 focus-within:outline focus-within:outline-2 focus-within:outline-action`}>
          <Search size={16} className="shrink-0 text-muted" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a song, creator or singer"
            aria-label="Find a song, creator or singer"
            className="min-w-0 flex-1 bg-transparent text-[16px] text-fg placeholder:text-muted focus:outline-none"
          />
        </label>
        <div className="ml-auto flex gap-2">
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as Sort)}
          aria-label="Sort"
          className={`h-11 rounded-full border border-line bg-surface px-4 text-sm text-fg ${focusRing}`}
        >
          {Object.entries(SORTS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <div role="group" aria-label="View" className="flex h-11 rounded-full border border-line bg-surface p-1">
          {(["grid", "list"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              aria-label={v === "grid" ? "Jackets" : "List"}
              title={v === "grid" ? "Jackets" : "List"}
              onClick={() => setView(v)}
              className={`flex w-10 items-center justify-center rounded-full ${focusRing} ${view === v ? "bg-action/20 text-fg" : "text-muted hover:text-fg"}`}
            >
              {v === "grid" ? <LayoutGrid size={18} aria-hidden /> : <List size={18} aria-hidden />}
            </button>
          ))}
        </div>
        </div>
      </div>

      <div className="mt-3 flex gap-4">
        {data && <UnitTabs data={data} tabs={tabs} unitIdx={unitIdx} onPick={(key) => setParams({ unit: key, chr: null })} vertical />}
        <div className="min-w-0 flex-1">
          {data && <UnitTabs data={data} tabs={tabs} unitIdx={unitIdx} onPick={(key) => setParams({ unit: key, chr: null })} />}
          {data && members.length > 0 && (
            <div role="group" aria-label={`${data.units[unitIdx][1]} members`} className="-mx-5 mb-2 flex gap-1.5 overflow-x-auto px-5 pb-1 md:mx-0 md:px-0 [scrollbar-width:none]">
              {members.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={chr === id}
                  aria-label={data.characters[id][0]}
                  title={data.characters[id][0]}
                  onClick={() => setParams({ chr: chr === id ? null : id })}
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border ${focusRing} ${chr === id ? "border-action bg-action/15" : "border-line bg-surface hover:border-muted"}`}
                >
                  <img src={chrIcon(id)} alt="" width={128} height={128} className="h-9 w-9" />
                </button>
              ))}
            </div>
          )}
          {data && view === "grid" && (
            <ol className="grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4 md:gap-x-4 xl:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]">
              {shown.map((row) => (
                <JacketCell key={row[0]} row={row} chosen={selected?.[0] === row[0]} onPick={() => pick(row)} />
              ))}
            </ol>
          )}
          {data && view === "list" && <SongList data={data} rows={shown} />}
          {data && shown.length === 0 && <p className="mt-3 text-sm text-muted">No song matches{query ? ` “${query}”` : ""}.</p>}
        </div>
        {data && wide && view === "grid" && (
          <aside className="w-[300px] shrink-0" aria-label="Chosen song">
            <div className={`sticky ${embedded ? "top-3" : "top-[72px]"}`}>{selected && <SongPanel key={selected[0]} data={data} row={selected} vocal={vocals[selected[0]] ?? null} onVocal={pickVocal} picks={casts[selected[0]]} onPick={pickCostume} onCastToken={onCastToken} />}</div>
          </aside>
        )}
      </div>

      {data && sheet && selected && !wide && (
        <div className={`fixed inset-0 ${embedded ? "z-[60]" : "z-50"} flex items-end justify-center bg-black/60 sm:items-center`} onClick={(e) => e.target === e.currentTarget && setSheet(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={selected[2] ?? selected[1]}
            className="relative max-h-[92dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <SongPanel key={selected[0]} data={data} row={selected} vocal={vocals[selected[0]] ?? null} onVocal={pickVocal} picks={casts[selected[0]]} onPick={pickCostume} onCastToken={onCastToken} onClose={closeSheet} />
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * The game's unit tabs (MusicSelectUnitTab): ALL as text, each unit by its tab icon (white off, coloured on), Other as
 * text. `vertical`: the game's rail down the left, shown from md; otherwise a row above the grid on narrower screens.
 */
function UnitTabs({ data, tabs, unitIdx, onPick, vertical = false }: {
  data: MvIndex;
  tabs: number[];
  unitIdx: number;
  onPick: (key: string | null) => void;
  vertical?: boolean;
}) {
  // (on a row, each tab sits on the rail's slate itself, so the white icons show in the light theme too)
  const cell = (on: boolean) =>
    `flex shrink-0 items-center justify-center rounded-full text-white ${focusRing} ${vertical ? "h-12 w-12" : `h-11 w-11 ${RAIL}`} ${
      on ? "bg-white/20 ring-2 ring-white/80" : "hover:bg-white/15"
    }`;
  return (
    <div
      role="group"
      aria-label="Unit"
      className={
        vertical
          ? `hidden h-fit shrink-0 flex-col items-center gap-1.5 rounded-full px-1.5 py-3 md:flex md:sticky md:top-[72px] ${RAIL}`
          : `-mx-5 mb-2 flex gap-1 overflow-x-auto px-5 py-1 md:hidden [scrollbar-width:none]`
      }
    >
      <button type="button" aria-pressed={unitIdx < 0} onClick={() => onPick(null)} className={`${cell(unitIdx < 0)} text-xs font-semibold tracking-wide`}>
        ALL
      </button>
      {tabs.map((i) => {
        const [key, name] = data.units[i];
        const on = unitIdx === i;
        return (
          <button key={key} type="button" aria-pressed={on} aria-label={name} title={name} onClick={() => onPick(on ? null : key)} className={cell(on)}>
            {key === "other" ? (
              <span className="text-[11px] font-semibold">Other</span>
            ) : (
              <img src={assetUrl(`${UI}/tab_${key}_${on ? "on" : "off"}.webp`)} alt="" width={112} height={112} className={vertical ? "h-10 w-10" : "h-9 w-9"} />
            )}
          </button>
        );
      })}
    </div>
  );
}

/** One jacket of the grid (MusicSelectGridCell): the square jacket, the game's white frame round the chosen one, the title */
function JacketCell({ row, chosen, onPick }: { row: MvRow; chosen: boolean; onPick: () => void }) {
  const [id, name, title] = row;
  const [missing, setMissing] = useState(false);
  return (
    <li data-mv={id}>
      <button type="button" onClick={onPick} aria-pressed={chosen} aria-label={title ?? name} className={`group block w-full text-left ${focusRing} rounded-md`}>
        <span className="relative block aspect-square rounded-md transition" style={chosen ? { boxShadow: CHOSEN_FRAME } : undefined}>
          <img
            src={missing ? assetUrl(`${UI}/jacket_empty.webp`) : jacket(id)}
            alt=""
            width={256}
            height={256}
            loading="lazy"
            onError={() => setMissing(true)}
            className="h-full w-full rounded-md bg-surface object-cover transition group-hover:brightness-110 group-active:scale-[0.97]"
          />
        </span>
        <span className={`mt-1.5 block truncate text-xs ${chosen ? "text-fg" : "text-muted group-hover:text-fg"}`}>{title ?? name}</span>
      </button>
    </li>
  );
}

/**
 * The chosen song, where the game has its phone: the jacket over a blur of itself (UIPartsBlurMusicJacket at 30%),
 * title, creators, who dances (the cast the player would start with, each member opening the costume picker, so a swap
 * is made before the MV loads), its vocal versions (the MV's mv.json) and Play, which passes both on.
 */
function SongPanel({ data, row, vocal: picked, onVocal, picks, onPick, onCastToken, onClose }: {
  data: MvIndex;
  row: MvRow;
  /** the vocal picked (null: the MV's default, its SEKAI version as the player picks) */
  vocal: string | null;
  onVocal: (id: number, ab: string | null) => void;
  /** costumes picked by position (the rest: the default cast for the vocal, as the player casts it) */
  picks: Record<number, string> | undefined;
  onPick: (id: number, position: number, costume: string | null) => void;
  onCastToken: (id: number, token: string | null) => void;
  onClose?: () => void;
}) {
  const [id, name, title, seconds, dancers] = row;
  const [meta, setMeta] = useState<MvJson | null>(null);
  const [catalog, setCatalog] = useState<CostumeCatalog | null>(null);
  const [picking, setPicking] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    fetch(assetUrl(`/assets/pjsk/mv/${String(id).padStart(4, "0")}/mv.json`))
      .then((r) => (r.ok ? r.json() : null))
      .then((m: MvJson | null) => {
        if (live && m?.vocals?.length) setMeta(m);
      })
      .catch(() => {});
    loadCostumeCatalog().then((c) => live && setCatalog(c), () => {});
    return () => {
      live = false;
    };
  }, [id]);
  const vocals = meta?.vocals ?? null;
  const by = creators(row);
  // as a sheet: focus on its close button, Esc closes it
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!onClose) return;
    closeRef.current?.focus();
    // (the costume picker's own Esc stops at it: CastEditor's useDismiss listens first and stops it)
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const defaultVocal = vocals ? (vocals.find((v) => v.type === "sekai") ?? vocals[0]).assetbundleName : null;
  const vocal = picked ?? defaultVocal;
  const setVocal = (ab: string) => onVocal(id, ab === defaultVocal ? null : ab);
  // the cast the player would start with for this vocal (cast.ts, its own rule), with the picks over it
  const defaults = useMemo(
    () => (meta && catalog ? defaultCast(meta, meta.vocals.find((v) => v.assetbundleName === vocal) ?? null, catalog) : null),
    [meta, catalog, vocal],
  );
  const dancing = useMemo(() => (meta ? dancingPositions(meta) : null), [meta]);
  const cast = defaults?.map((c, i) => (dancing?.[i] ? picks?.[i] ?? c : null)) ?? null;
  // (a pick that's the default for this vocal anyway isn't a change: picks stay by position across vocals)
  const changedAt = cast && defaults ? cast.map((c, i) => !!picks?.[i] && c !== defaults[i]) : [];
  const changed = changedAt.some(Boolean);
  const token = cast && changed ? castToken(cast) : null;
  useEffect(() => onCastToken(id, token), [id, token, onCastToken]);
  /**
   * The MV's own dancer at position i: the index lists the dancers in the order their positions first appear, once
   * each (build_pjsk_mv_index.py: by gameCharacterUnits id, which mv.json's positions give), so position i's is the one
   * at its id's first appearance
   */
  const dancerAt = (i: number) => {
    if (!meta) return null;
    const firsts = [...new Set(meta.positions.map((p) => p.id))];
    return dancers[firsts.indexOf(meta.positions[i].id)]?.[0] ?? null;
  };
  return (
    <div className="relative isolate overflow-hidden rounded-2xl border border-line bg-surface">
      <img src={jacket(id)} alt="" aria-hidden className="absolute inset-0 -z-10 h-full w-full scale-125 object-cover opacity-30 blur-2xl" />
      {onClose && (
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className={`absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/40 text-white ${focusRing}`}>
          <X size={20} aria-hidden />
        </button>
      )}
      <div className="p-5">
        <img src={jacket(id)} alt="" width={256} height={256} className="mx-auto aspect-square w-3/5 max-w-[220px] rounded-lg shadow-lg shadow-black/40" />
        <h3 className="mt-4 text-center text-lg font-medium leading-snug">{title ?? name}</h3>
        {title && <p className="text-center font-jp text-sm text-muted">{name}</p>}
        {by && <p className="mt-1 text-center text-xs text-muted">{by}</p>}
        <p className="mt-1 text-center text-xs tabular-nums text-muted">
          {fmtClock(seconds, seconds)}
        </p>
        {cast && dancing ? (
          <div className="mt-3">
            <div role="group" aria-label="Who dances" className="flex flex-wrap justify-center gap-1.5">
              {cast.map((costume, i) => {
                if (!dancing[i]) return null;
                const pj = dancerAt(i);
                const cid = costume ? characterOf(costume) : null;
                const who = cid ? CAST_NAMES_EN[cid] ?? `#${cid}` : "Nobody";
                const as = pj ? data.characters[pj]?.[0] : null;
                const label = `${who}${as ? ` in ${as}’s place` : ""}: change her costume`;
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setPicking(i)}
                    onPointerEnter={() => void loadPicker()}
                    onFocus={() => void loadPicker()}
                    aria-label={label}
                    title={label}
                    className={`relative flex h-11 w-11 items-center justify-center rounded-full transition hover:scale-105 ${focusRing} ${changedAt[i] ? "ring-2 ring-action" : ""}`}
                  >
                    {cid ? <MemberBadge characterId={cid} size={40} decorative /> : <span className="h-10 w-10 rounded-full border border-dashed border-line" />}
                    {pj && <img src={chrIcon(pj)} alt="" width={128} height={128} className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full ring-2 ring-surface" />}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 flex min-h-8 items-center justify-center gap-2 text-center text-xs text-muted">
              {changed ? (
                <button type="button" onClick={() => Object.keys(picks!).forEach((p) => onPick(id, Number(p), null))} className={`inline-flex min-h-8 items-center gap-1 rounded-full px-2 hover:text-fg ${focusRing}`}>
                  <RotateCcw size={12} aria-hidden /> Default cast
                </button>
              ) : (
                "Tap someone to change her costume"
              )}
            </p>
          </div>
        ) : (
          // (until the cast is worked out: the MV's dancers, sized as the cast's buttons, so nothing moves when it comes)
          <div className="mt-3">
            <div role="img" aria-label={`Dancers: ${dancers.map(([c]) => data.characters[c]?.[0]).join(", ")}`} className="flex flex-wrap justify-center gap-1.5">
              {dancers.map(([c, u], k) => (
                <img
                  key={k}
                  src={chrIcon(c)}
                  alt=""
                  title={data.characters[c]?.[0]}
                  width={128}
                  height={128}
                  className="m-0.5 h-10 w-10 rounded-full"
                  style={data.units[u][2] ? { boxShadow: `0 0 0 2px ${data.units[u][2]}` } : undefined}
                />
              ))}
            </div>
            <p className="mt-1.5 min-h-8" />
          </div>
        )}
        {picking !== null && cast && defaults && createPortal(
          // on the page itself: inside the sticky panel it would sit under the site's header, and inside the phone sheet
          // its clicks would reach the sheet's backdrop
          <Suspense
            fallback={
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" role="status" aria-label="Loading the costumes">
                <Loader2 size={28} className="animate-spin text-white" aria-hidden />
              </div>
            }
          >
            <CostumePickerDialog
              slot={(cast[picking] && characterOf(cast[picking]!)) || (defaults[picking] && characterOf(defaults[picking]!)) || 1031}
              name={`Position ${picking + 1}`}
              override={cast[picking] && cast[picking] !== defaults[picking] ? { costume: cast[picking]! } : undefined}
              members={[]}
              recorded={defaults[picking] ? [defaults[picking]!] : []}
              liveId=""
              catalog={catalog}
              words={MV_PICKER_WORDS}
              heads={false}
              onChange={(o) => onPick(id, picking, o.costume && o.costume !== defaults[picking] ? o.costume : null)}
              onClose={() => setPicking(null)}
            />
          </Suspense>,
          document.body,
        )}
        {vocals && vocals.length > 1 && (
          <fieldset className="mt-4">
            <legend className="mb-1.5 text-xs text-muted">Vocals</legend>
            <div className="flex flex-col gap-1">
              {vocals.map((v) => (
                <label
                  key={v.assetbundleName}
                  className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm focus-within:outline focus-within:outline-2 focus-within:outline-action ${
                    vocal === v.assetbundleName ? "border-action bg-action/15" : "border-line bg-black/10 hover:border-muted"
                  }`}
                >
                  <input type="radio" name={`vocal-${id}`} value={v.assetbundleName} checked={vocal === v.assetbundleName} onChange={() => setVocal(v.assetbundleName)} className="sr-only" />
                  <span className="shrink-0">{v.caption ?? vocalTypeLabel(v.type)}</span>
                  <span className="min-w-0 truncate text-xs text-muted">{v.singers?.length ? v.singers.join(", ") : vocalSingers(v.characters)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <a
          href={playHref(id, picked, token)}
          className={`${onClose ? "sticky bottom-3" : ""} mt-5 flex h-12 items-center justify-center gap-2 rounded-full bg-action-gradient text-[15px] font-semibold text-white shadow-md shadow-black/30 hover:brightness-110 active:brightness-90 ${focusRing}`}
        >
          <Play size={18} fill="currentColor" aria-hidden />
          Play
        </a>
      </div>
    </div>
  );
}

/** The list view: the tab's earlier rows, each a link with the MV's own dancers and its length */
function SongList({ data, rows }: { data: MvIndex; rows: MvRow[] }) {
  return (
    <ol className="grid border-t border-line sm:grid-cols-2 sm:gap-x-8 2xl:grid-cols-3">
      {rows.map(([id, name, title, seconds, dancers]) => (
        <li key={id} className="border-b border-line">
          <a href={playHref(id)} className={`group flex items-center gap-3 py-2.5 ${focusRing}`}>
            <img src={jacket(id)} alt="" width={256} height={256} loading="lazy" className="h-11 w-11 shrink-0 rounded bg-surface object-cover" />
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
  );
}
