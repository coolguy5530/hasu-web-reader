import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { HomeLink } from "../components/HomeLink";
import { MemberBadge } from "../components/MemberBadge";
import { MEMBER_ORDER, loadGachaIndex, type GachaIndex, type LimitedType } from "./catalog";
import { NAMES_EN, LIMITED } from "./listState";
import { frameOf, loadCards, RARITY_ORDER, thumb, type CardsFile } from "./cards";
import { CardHoverLayer, CardViewer, cardHover } from "./CardViewer";
import { loadSave } from "./state";
import { loadLang, storeLang, STRINGS, type Lang } from "./strings";

/**
 * The card viewer (cards.html, #156): every card series the game had (public/data/cards.json; the two 「？？？」
 * placeholders without art left out), by member, with search and filters; a card opens big (CardViewer: its art
 * before / after training, the home movie, the UR get movie, its banners). `?c=<series>` opens one; the other filters
 * ride in the address too (`q`, `m`, `r`, `lt`, `own`).
 */

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";

const PAGE = {
  ja: {
    title: "カード", search: "カード名・メンバー", count: (n: number) => `${n}枚`, all: "すべて", rarity: "レアリティ", limited: "限定",
    pulled: "ガチャで引いたカード", empty: "該当するカードはありません", loading: "読み込み中…", gacha: "ガチャ",
  },
  en: {
    title: "Cards", search: "Card or member", count: (n: number) => `${n} cards`, all: "All", rarity: "Rarity", limited: "Limited",
    pulled: "Pulled in the gacha", empty: "No cards match", loading: "Loading…", gacha: "Gacha",
  },
};

const RARITIES = ["UR", "BR", "LR", "DR", "SR", "R", "mUR", "mSR"];

export default function CardsPage() {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const [lang, setLang] = useState<Lang>(loadLang);
  const p = PAGE[lang];
  const t = STRINGS[lang];
  const [cards, setCards] = useState<CardsFile | null>(null);
  const [index, setIndex] = useState<GachaIndex | null>(null);
  const [q, setQ] = useState(params.get("q") ?? "");
  const [member, setMember] = useState<number | null>(Number(params.get("m")) || null);
  const [rarity, setRarity] = useState(params.get("r") ?? "");
  const [limited, setLimited] = useState<LimitedType | "">((params.get("lt") as LimitedType) ?? "");
  const [own, setOwn] = useState(params.get("own") === "1");
  const [open, setOpen] = useState<number | null>(Number(params.get("c")) || null);
  const save = useMemo(loadSave, []);

  useEffect(() => {
    loadCards().then(setCards, () => {});
    loadGachaIndex().then(setIndex, () => {});
  }, []);
  useEffect(() => {
    const s = new URLSearchParams();
    if (open) s.set("c", String(open));
    if (q) s.set("q", q);
    if (member) s.set("m", String(member));
    if (rarity) s.set("r", rarity);
    if (limited) s.set("lt", limited);
    if (own) s.set("own", "1");
    const url = `${location.pathname}${s.toString() ? `?${s}` : ""}`;
    if (url !== location.pathname + location.search) history.replaceState(history.state, "", url);
  }, [open, q, member, rarity, limited, own]);

  const titles = useMemo(() => new Map(index?.banners.map((b) => [b.id, b.title]) ?? []), [index]);
  const groups = useMemo(() => {
    if (!cards) return [];
    const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
    const words = q.split(/\s+/).map(fold).filter(Boolean);
    const list = Object.entries(cards.cards).filter(([s, c]) => {
      if (member && !c.m.includes(member)) return false;
      if (rarity && c.r !== rarity) return false;
      if (limited && c.lt !== limited) return false;
      if (own && !(s in save.owned)) return false;
      const hay = fold([c.name, ...c.m.flatMap((m) => [cards.members[m] ?? "", NAMES_EN[m] ?? ""])].join("\u0000"));
      return words.every((w) => hay.includes(w));
    });
    // by member (a duo or trio card under its first member), rarest first, then the game's series order
    const by = new Map<number, [string, (typeof list)[number][1]][]>();
    for (const [s, c] of list) by.set(c.m[0], [...(by.get(c.m[0]) ?? []), [s, c]]);
    for (const l of by.values()) l.sort(([a, ca], [b, cb]) => RARITY_ORDER.indexOf(ca.r) - RARITY_ORDER.indexOf(cb.r) || Number(a) - Number(b));
    return [...MEMBER_ORDER, ...[...by.keys()].filter((m) => !MEMBER_ORDER.includes(m))].filter((m) => by.has(m)).map((m) => ({ m, list: by.get(m)! }));
  }, [cards, q, member, rarity, limited, own, save]);
  const count = groups.reduce((n, g) => n + g.list.length, 0);

  const chip = (on: boolean) =>
    `flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 font-jp text-xs transition touch:h-9 ${FOCUS} ${on ? "border-action bg-action/15 text-white" : "border-line text-muted hover:text-fg"}`;

  return (
    <div className="min-h-dvh bg-ink text-fg" lang={lang}>
      <header className="sticky top-0 z-20 border-b border-line bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-2 py-1">
          <HomeLink size={18} className={`h-10 w-10 rounded-md text-muted hover:bg-surface hover:text-fg ${FOCUS}`} />
          <h1 className="font-jp text-base font-bold">{p.title}</h1>
          <span className="font-jp text-xs tabular-nums text-muted">{cards ? p.count(count) : p.loading}</span>
          <a href={`${import.meta.env.BASE_URL}gacha.html`} className={`ml-auto rounded-md px-3 py-2 font-jp text-xs text-muted hover:bg-surface hover:text-fg ${FOCUS}`}>
            {p.gacha}
          </a>
          <button
            type="button"
            onClick={() => {
              const next: Lang = lang === "ja" ? "en" : "ja";
              storeLang(next);
              setLang(next);
            }}
            className={`h-10 rounded-md px-3 font-jp text-xs text-muted hover:bg-surface hover:text-fg ${FOCUS}`}
          >
            {t.switchLang}
          </button>
        </div>
        <div className="mx-auto max-w-6xl space-y-2 px-3 pb-2">
          <label className="relative block">
            <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={p.search}
              aria-label={p.search}
              className={`h-10 w-full rounded-md border border-line bg-surface pl-9 pr-9 font-jp text-sm placeholder:text-muted ${FOCUS} [&::-webkit-search-cancel-button]:hidden`}
            />
            {q && (
              <button type="button" onClick={() => setQ("")} aria-label={t.clearSearch} className={`absolute right-0 top-0 flex h-10 w-10 items-center justify-center text-muted ${FOCUS}`}>
                <X size={15} />
              </button>
            )}
          </label>
          <div className="flex gap-1 overflow-x-auto [scrollbar-width:none]">
            {MEMBER_ORDER.map((m) => (
              <button key={m} type="button" aria-pressed={member === m} onClick={() => setMember(member === m ? null : m)} className={`shrink-0 rounded-full p-0.5 ${FOCUS} ${member === m ? "bg-white" : "opacity-70 hover:opacity-100"}`} title={lang === "en" ? NAMES_EN[m] : cards?.members[m]}>
                <MemberBadge characterId={m} size={28} decorative />
              </button>
            ))}
          </div>
          <div className="flex gap-1 overflow-x-auto [scrollbar-width:none]">
            <button type="button" className={chip(!rarity)} onClick={() => setRarity("")}>{p.all}</button>
            {RARITIES.map((r) => (
              <button key={r} type="button" className={chip(rarity === r)} onClick={() => setRarity(rarity === r ? "" : r)}>{r}</button>
            ))}
            <span className="mx-1 w-px shrink-0 bg-line" />
            {LIMITED.map((l) => (
              <button key={l} type="button" className={chip(limited === l)} onClick={() => setLimited(limited === l ? "" : l)}>{t.limiteds[l]}</button>
            ))}
            <span className="mx-1 w-px shrink-0 bg-line" />
            <button type="button" className={chip(own)} onClick={() => setOwn(!own)}>{p.pulled}</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-3 pb-12">
        {cards && count === 0 && <p className="py-12 text-center font-jp text-sm text-muted">{p.empty}</p>}
        {groups.map(({ m, list }) => (
          <section key={m} className="mt-4">
            <h2 className="mb-2 flex items-center gap-2 border-b border-line pb-1.5 font-jp text-sm font-bold">
              <MemberBadge characterId={m} size={18} decorative />
              {lang === "en" ? NAMES_EN[m] : (cards?.members[m] ?? "").replace(/\s+/g, "")}
              <span className="ml-auto text-xs font-normal tabular-nums text-muted">{list.length}</span>
            </h2>
            <ul className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(104px, calc(33% - 6px)), 1fr))" }}>
              {list.map(([s, c]) => (
                <li key={s} className="[contain-intrinsic-size:auto_160px] [content-visibility:auto]">
                  <button type="button" onClick={() => setOpen(Number(s))} {...cardHover(Number(s))} className={`group block w-full text-left ${FOCUS}`} title={`${c.r} ${c.name}`}>
                    <div className={`relative overflow-hidden rounded-md ${own || s in save.owned ? "" : ""}`} style={{ aspectRatio: "512 / 704" }}>
                      <img src={assetUrl(thumb(s))} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover transition group-hover:scale-105" />
                      <img src={assetUrl(frameOf(c))} alt="" loading="lazy" className="absolute inset-0 h-full w-full" />
                    </div>
                    <div className="mt-1 truncate font-jp text-[11px] leading-tight text-fg/90 group-hover:underline">{c.name}</div>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </main>
      <CardHoverLayer lang={lang} />
      {open && (
        <CardViewer
          series={open}
          lang={lang}
          save={save}
          titles={titles}
          onClose={() => setOpen(null)}
          gachaHref={(g) => `${import.meta.env.BASE_URL}gacha.html?g=${g}`}
        />
      )}
    </div>
  );
}
