import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { dataUrl } from "../remoteAssets";

/**
 * The front page's Project SEKAI tab (beta): the song MVs the MV player plays (live.html?mv=<id>, docs/pjsk-mv.md),
 * from public/data/pjsk_mv_index.json (scripts/build_pjsk_mv_index.py), in the game's order, with a box that narrows
 * the list by title in either language. No covers: the bucket has none of the songs' jackets.
 */

/** [id, Japanese name, English title or null when the same, seconds, dancers] */
type MvRow = [number, string, string | null, number, number];

const BASE = import.meta.env.BASE_URL;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
/** For the search: lower case, full-width forms folded, katakana as hiragana, no spaces */
const fold = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, "");

export function SekaiMvs({ linkClass }: { linkClass: string }) {
  const [mvs, setMvs] = useState<MvRow[] | null | "failed">(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    let live = true;
    fetch(dataUrl("pjsk_mv_index.json"))
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { mvs: MvRow[] }) => live && setMvs(d.mvs))
      .catch((e) => {
        console.warn("pjsk_mv_index.json:", e);
        if (live) setMvs("failed");
      });
    return () => {
      live = false;
    };
  }, []);
  const shown = useMemo(() => {
    if (!Array.isArray(mvs)) return [];
    const q = fold(query);
    return q ? mvs.filter(([, name, title]) => fold(name).includes(q) || (title !== null && fold(title).includes(q))) : mvs;
  }, [mvs, query]);

  return (
    <section>
      <h2 className="text-lg font-medium">Project SEKAI MVs</h2>
      <p className="mt-0.5 text-sm text-muted">
        {Array.isArray(mvs) ? `${mvs.length} 3D MVs from Project SEKAI, with their dances, cameras and vocals` : " "}
      </p>
      {mvs === "failed" ? (
        <p role="status" className="mt-3 text-sm text-muted">
          The list didn’t load.{" "}
          <button type="button" onClick={() => location.reload()} className={linkClass}>
            Reload the page
          </button>
        </p>
      ) : (
        <>
          <label className="mt-3 flex h-11 max-w-sm items-center gap-2 rounded-lg border border-line bg-surface px-3 focus-within:outline focus-within:outline-2 focus-within:outline-action">
            <Search size={16} className="shrink-0 text-muted" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a song"
              aria-label="Find a song"
              className="min-w-0 flex-1 bg-transparent text-[16px] text-fg placeholder:text-muted focus:outline-none"
            />
          </label>
          <ol className="mt-3 grid border-t border-line sm:grid-cols-2 sm:gap-x-8 lg:grid-cols-3">
            {shown.map(([id, name, title, seconds, dancers]) => (
              <li key={id} className="border-b border-line">
                <a
                  href={`${BASE}live.html?mv=${id}`}
                  className="group flex items-center gap-3 py-2.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm group-hover:underline group-hover:underline-offset-4">{title ?? name}</span>
                    {title && <span className="block truncate font-jp text-xs text-muted">{name}</span>}
                  </span>
                  <span className="shrink-0 text-right text-xs tabular-nums text-muted">
                    {clock(seconds)}
                    <span className="block">{dancers === 1 ? "1 dancer" : `${dancers} dancers`}</span>
                  </span>
                </a>
              </li>
            ))}
          </ol>
          {Array.isArray(mvs) && shown.length === 0 && <p className="mt-3 text-sm text-muted">No song matches “{query}”.</p>}
        </>
      )}
    </section>
  );
}
