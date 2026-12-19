import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { MemberBadge } from "../components/MemberBadge";
import { jstDate } from "../live/format";
import { bannerArt, loadGachaDetail, loadGachaIndex, type GachaBanner, type GachaDetail, type GachaIndex } from "./catalog";
import { drawPurchase } from "./rng";
import { applyPull, loadSave, pointsOf, storeSave, type GachaSave, type HistoryEntry, type PulledCard } from "./state";

/**
 * One banner's gacha screen (gacha.html?g=<id>): its buttons at the game's prices, the draws, and what they gave.
 * The game's own top screen, result screen and pull animation (GachaTopUI, GachaResultNewUI,
 * GetCardAnimationSceneController) replace this layout as they're exported (docs/gacha.md).
 */

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";

interface Button {
  key: string;
  label: string;
  count: number;
  cost: HistoryEntry["cost"];
}

/** The banner's buttons, from its price table row (giftbonusgachas / giftlessgachas / ticketonlygachas). */
function buttonsOf(b: GachaBanner): Button[] {
  const p = b.price;
  const out: Button[] = [];
  if (p.single) out.push({ key: "one", label: `1回 ${p.single}`, count: 1, cost: ["sisca", p.single] });
  if (p.multi) out.push({ key: "ten", label: `${p.multi[1]}回 ${p.multi[0]}`, count: p.multi[1], cost: ["sisca", p.multi[0]] });
  if (p.paid) out.push({ key: "paid", label: `有償 ${p.paid[1]}回 ${p.paid[0]}`, count: p.paid[1], cost: ["paid", p.paid[0]] });
  if (p.ticket) out.push({ key: "ticket", label: `チケット${p.ticket[1]}枚 ${p.ticket[2]}回`, count: p.ticket[2], cost: ["ticket", p.ticket[1], p.ticket[0]] });
  return out;
}

export default function GachaScreen({ id }: { id: number }) {
  const [index, setIndex] = useState<GachaIndex | null>(null);
  const [detail, setDetail] = useState<GachaDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [save, setSave] = useState<GachaSave>(loadSave);
  const [result, setResult] = useState<PulledCard[] | null>(null);

  useEffect(() => {
    Promise.all([loadGachaIndex(), loadGachaDetail(id)]).then(([i, d]) => {
      setIndex(i);
      setDetail(d);
    }, (e) => setError(String(e)));
  }, [id]);
  useEffect(() => storeSave(save), [save]);

  const banner = useMemo(() => index?.banners.find((b) => b.id === id) ?? null, [index, id]);
  // back to the list with its filters (they ride along in the address after g=)
  const back = useMemo(() => {
    const p = new URLSearchParams(location.search);
    p.delete("g");
    const q = p.toString();
    return `${location.pathname}${q ? `?${q}` : ""}`;
  }, []);

  const pull = useCallback(
    (button: Button) => {
      if (!index || !banner || !detail) return;
      const drawn = drawPurchase(detail, button.count, banner.price.gift);
      const r = applyPull(save, index, banner, detail, drawn, button.cost);
      setSave(r.save);
      setResult(r.cards);
    },
    [index, banner, detail, save],
  );

  if (error) return <div className="p-6 font-jp text-sm">{error}</div>;
  if (!index || !detail) return <div className="p-6 font-jp text-sm text-muted">読み込み中…</div>;
  if (!banner) return <div className="p-6 font-jp text-sm">#{id}: no such banner</div>;

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col bg-ink text-fg" lang="ja">
      <header className="flex items-center gap-2 border-b border-line px-1.5 py-1">
        <a href={back} className={`flex h-10 w-10 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-fg ${FOCUS}`} aria-label="Back to the list">
          <ChevronLeft size={20} />
        </a>
        <h1 className="min-w-0 truncate font-jp text-sm font-bold">{banner.title}</h1>
      </header>
      <div className="space-y-4 p-3">
        <img src={assetUrl(bannerArt(banner.id))} alt="" className="w-full rounded-lg" style={{ aspectRatio: "480 / 168" }} />
        <div className="font-jp text-xs text-muted">
          {banner.start ? `${jstDate(banner.start)} – ${banner.end ? jstDate(banner.end) : "常設"}` : "開催期間不明"}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {banner.featured.map((s) => (
            <span key={s} className="flex items-center gap-1 rounded-full border border-line py-0.5 pl-0.5 pr-2 font-jp text-xs">
              {index.cards[s].m.map((m) => (
                <MemberBadge key={m} characterId={m} size={18} decorative />
              ))}
              <span className="font-semibold">{index.cards[s].r}</span> {index.cards[s].name}
            </span>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {buttonsOf(banner).map((b) => (
            <button key={b.key} type="button" onClick={() => pull(b)} className={`h-11 rounded-md bg-action px-4 font-jp text-sm font-bold text-ink hover:brightness-110 ${FOCUS}`}>
              {b.label}
            </button>
          ))}
        </div>
        <div className="font-jp text-xs text-muted">
          SIsCa {save.sisca.toLocaleString()}（有償 {save.paid.toLocaleString()}）・ペタルコイン {save.petal.toLocaleString()}
          {banner.exchange && ` ・引き換えPt. ${pointsOf(save, banner)}`}
        </div>
        {result && (
          <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
            {result.map((c, i) => {
              const card = index.cards[c.series];
              return (
                <li key={i} className="rounded-md border border-line p-1.5 font-jp text-[11px] leading-tight">
                  <div className="flex items-center gap-1">
                    <span className="font-bold">{card.r}</span>
                    {c.isNew && <span className="rounded-sm bg-action px-1 text-[10px] font-bold text-ink">NEW</span>}
                  </div>
                  <div className="mt-0.5 line-clamp-2">{card.name}</div>
                  {!c.isNew && <div className="mt-0.5 text-muted">+{c.petal} / 解放Pt.+{c.limitBreak}</div>}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
