import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight } from "lucide-react";
import { assetUrl, dataUrl } from "../remoteAssets";
import { costumeCode, letterOf } from "../live/castLetters";
import { TAP_MIN_44 } from "../components/tapArea";

const BASE = import.meta.env.BASE_URL;

/**
 * A member's name under her card on the front page's Members row, as a menu of her outfits: a tap opens a small
 * window of the outfits she wore in her latest lives (the costume picker's pictures, live/costume-thumb/, without names:
 * most are "Live costume NN", which truncated said nothing), each opening
 * the character viewer on her in it (characters.html?c=<costume code>), and "All her outfits", which opens it with the
 * Outfit window up (`open=outfit`). The card itself still opens her as the viewer dresses her.
 *
 * The list is the choreo viewer's costume catalog (public/data/live_costumes.json, about 100 KB), fetched the first time
 * a menu opens: the front page doesn't load it otherwise.
 */

interface Costume {
  id: string;
  characterId: number;
  seriesId: number;
  exported: boolean;
  thumb: boolean;
  wornIn: string[];
  /** A live costume's song (costumeTitle.ts). */
  song?: { ja: string; en: string };
}
interface Catalog {
  series: Record<string, { ja: string; en: string }>;
  costumes: Costume[];
}

let catalog: Promise<Catalog> | null = null;
const loadCatalog = () => {
  catalog ??= fetch(dataUrl("live_costumes.json")).then((r) => {
    if (!r.ok) throw new Error(`live_costumes.json: HTTP ${r.status}`);
    return r.json() as Promise<Catalog>;
  });
  catalog.catch(() => (catalog = null)); // tried again on the next open
  return catalog;
};

/** How many outfits the menu shows: two rows of four. */
const SHOWN = 8;

/** Her outfits by the latest live she wore each in (a series once: its hairstyles are one outfit here), newest first. */
function herOutfits(c: Catalog, cid: number): { id: string; en: string; ja: string }[] {
  const latest = (x: Costume) => x.wornIn.map((l) => l.slice(l.indexOf("-") + 1)).sort().pop() ?? "";
  const seen = new Set<number>();
  return c.costumes
    .filter((x) => x.characterId === cid && x.exported && x.thumb && x.wornIn.length)
    .sort((a, b) => latest(b).localeCompare(latest(a)))
    .filter((x) => !seen.has(x.seriesId) && !!seen.add(x.seriesId))
    .slice(0, SHOWN)
    .map((x) => ({ id: x.id, ...(x.song ?? { en: c.series[String(x.seriesId)]?.en ?? "", ja: c.series[String(x.seriesId)]?.ja ?? "" }) }));
}

export function MemberOutfitsButton({ cid, name, ja }: { cid: number; name: string; ja: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${name}'s outfits`}
        className={`relative mt-1 flex w-full items-center gap-0.5 rounded text-xs text-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action ${open ? "text-fg" : ""} ${TAP_MIN_44}`}
      >
        <span className="truncate">{name}</span>
        <ChevronDown size={12} className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && <OutfitsMenu cid={cid} name={name} ja={ja} anchor={button} onClose={() => setOpen(false)} />}
    </>
  );
}

function OutfitsMenu({ cid, name, ja, anchor, onClose }: {
  cid: number;
  name: string;
  ja: string;
  anchor: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [list, setList] = useState<{ id: string; en: string; ja: string }[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number; width: number } | null>(null);
  useEffect(() => {
    let live = true;
    loadCatalog().then((c) => live && setList(herOutfits(c, cid)), () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [cid]);
  // under her name, inside the screen (over it where there's no room below)
  useLayoutEffect(() => {
    const a = anchor.current?.getBoundingClientRect();
    if (!a) return;
    const vw = document.documentElement.clientWidth;
    const width = Math.min(296, vw - 24);
    const left = Math.min(Math.max(12, a.left + a.width / 2 - width / 2), vw - width - 12);
    const h = box.current?.offsetHeight ?? 300;
    setAt(a.bottom + 6 + h > window.innerHeight - 12 && a.top - 6 - h > 12 ? { left, width, bottom: window.innerHeight - a.top + 6 } : { left, width, top: a.bottom + 6 });
  }, [anchor, list]);
  // closes on a tap outside, Esc (back to her name), or the page or row scrolling under it
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onClose();
      anchor.current?.focus();
    };
    const scrolled = (e: Event) => !box.current?.contains(e.target as Node) && onClose();
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose]);
  const letter = letterOf(cid);
  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-label={`${name}'s outfits`}
      className="fixed z-50 rounded-xl bg-surface p-3 text-fg shadow-xl ring-1 ring-line"
      style={at ? { left: at.left, top: at.top, bottom: at.bottom, width: at.width } : { visibility: "hidden", left: 0, top: 0 }}
    >
      <p className="mb-2 flex items-baseline gap-2 text-sm">
        <span lang="ja" className="font-jp">{ja}</span>
        <span className="text-muted">Outfits</span>
      </p>
      {failed ? (
        <p className="py-2 text-sm text-muted">Couldn&apos;t load her outfits.</p>
      ) : !list ? (
        <p className="py-2 text-sm text-muted">Loading…</p>
      ) : (
        <ul className="grid grid-cols-4 gap-2">
          {list.map((o) => (
            <li key={o.id}>
              <a
                href={`${BASE}characters.html?c=${costumeCode(o.id)}`}
                title={o.ja ? `${o.en} (${o.ja})` : o.en}
                className="group block rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
              >
                <img
                  src={assetUrl(`/assets/live/costume-thumb/${o.id}.webp`)}
                  alt={o.en}
                  width={96}
                  height={128}
                  className="aspect-[3/4] h-auto w-full rounded-lg bg-ink object-cover ring-1 ring-line group-hover:ring-action"
                />
              </a>
            </li>
          ))}
        </ul>
      )}
      <a
        href={`${BASE}characters.html?who=${letter}&open=outfit`}
        className="mt-2 flex min-h-11 items-center justify-between gap-2 border-t border-line pt-1 text-sm text-action hover:underline hover:underline-offset-4"
      >
        All her outfits <ChevronRight size={16} aria-hidden />
      </a>
    </div>,
    document.body,
  );
}
