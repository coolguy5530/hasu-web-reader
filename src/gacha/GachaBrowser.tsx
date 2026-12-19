import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Filter, Search, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { HomeLink } from "../components/HomeLink";
import { MemberBadge } from "../components/MemberBadge";
import { Popup, RadioRow, SectionLabel } from "../components/GamePopup";
import { MEMBER_NAMES_EN } from "../live/memberColors";
import { jstDate } from "../live/format";
import { bannerArt, loadGachaIndex, MEMBER_ORDER, type GachaBanner, type GachaIndex, type LimitedType } from "./catalog";

/**
 * The gacha simulator's banner list (#156, docs/gacha.md): every banner the game ran, from its data, to pick one to
 * pull on. The game itself only showed the banners running at the time, in its top screen's carousel; the list is
 * the site's, with the archive list's look (docs/ui.md) and its filter popup (src/components/GamePopup).
 *  - sorted by start date, newest or oldest first; grouped by school year (期) or by member (a banner under each
 *    member it features), or not at all
 *  - the member row: tap a member for the banners featuring her
 *  - one search box over banner titles, card names and member names (Japanese and English)
 *  - the filter popup: kind, limited type, top rarity, a guaranteed 10th card, and per member featured / in the pool
 *  - all of it in the address (`?q=&m=&sort=&group=&…`), so a filtered list can be shared
 */

type Lang = "ja" | "en";
const LANG_KEY = "live-browser:lang"; // the site's lists share the choice
type Group = "term" | "member" | "none";
type Kind = "" | "normal" | "standard" | "paid" | "ticket";
type Tri = 0 | 1 | 2;
/** per member: 1 featured, 2 anywhere in the pool */
type MemberWant = 0 | 1 | 2;

interface ListState {
  q: string;
  members: Record<number, MemberWant>;
  kind: Kind;
  limited: LimitedType | "";
  top: string;
  guaranteed: Tri;
  descending: boolean;
  group: Group;
}

const EMPTY: ListState = { q: "", members: {}, kind: "", limited: "", top: "", guaranteed: 0, descending: true, group: "term" };
const LIMITED: LimitedType[] = ["spring", "summer", "autumn", "winter", "graduation", "birthday", "party", "collab"];
const TOPS = ["UR", "BR", "LR", "mUR"];

const NAMES_EN: Record<number, string> = { ...MEMBER_NAMES_EN, 1011: "Sachi" };

const STRINGS = {
  ja: {
    title: "ガチャ",
    count: (n: number) => `${n}件`,
    search: "タイトル・カード名・メンバーで検索",
    clearSearch: "検索をクリア",
    filter: "絞り込み",
    newestFirst: "新しい順",
    oldestFirst: "古い順",
    groupBy: "まとめ方",
    groups: { term: "期ごと", member: "メンバーごと", none: "まとめない" } as Record<Group, string>,
    empty: "該当するガチャはありません。",
    clear: "条件を解除",
    loading: "読み込み中…",
    loadError: (e: string) => `ガチャ一覧を読み込めませんでした: ${e}`,
    retry: "再読み込み",
    reset: "リセット",
    cancel: "キャンセル",
    ok: "OK",
    any: "指定なし",
    yes: "あり",
    no: "なし",
    kindSection: "ガチャ",
    kind: "種類",
    kinds: { normal: "通常", standard: "恒常", paid: "有償限定", ticket: "チケット" } as Record<Exclude<Kind, "">, string>,
    limited: "限定",
    limiteds: {
      spring: "春", summer: "夏", autumn: "秋", winter: "冬", graduation: "卒業", birthday: "誕生日", party: "PARTY!", gp: "GP", collab: "コラボ",
    } as Record<LimitedType, string>,
    top: "最高レア",
    guaranteed: "10枚目確定",
    members: "メンバー",
    featured: "ピックアップ",
    inPool: "排出",
    term: (n: number) => `${n}期`,
    termYears: (n: number) => `${n + 1920}年4月〜${n + 1921}年3月`,
    noDates: "開催期間不明",
    open: "常設",
    guaranteedBadge: (r: string) => `10枚目${r}確定`,
    paidBadge: "有償SIsCa限定",
    ticketBadge: "チケット",
    switchLang: "EN",
    switchLangTip: "Switch to English",
    memberName: (id: number, ja: string) => ja.replace(/\s+/g, ""),
    memberTip: (name: string, on: boolean) => (on ? `${name}の絞り込みを解除` : `${name}がピックアップのガチャ`),
  },
  en: {
    title: "Gacha",
    count: (n: number) => `${n} ${n === 1 ? "banner" : "banners"}`,
    search: "Search titles, cards, members",
    clearSearch: "Clear the search",
    filter: "Filter",
    newestFirst: "Newest first",
    oldestFirst: "Oldest first",
    groupBy: "Group",
    groups: { term: "By year", member: "By member", none: "No groups" } as Record<Group, string>,
    empty: "No banners match.",
    clear: "Clear all",
    loading: "Loading…",
    loadError: (e: string) => `Couldn't load the banner list: ${e}`,
    retry: "Try again",
    reset: "Reset",
    cancel: "Cancel",
    ok: "OK",
    any: "Any",
    yes: "Yes",
    no: "No",
    kindSection: "Banner",
    kind: "Kind",
    kinds: { normal: "Normal", standard: "Standard", paid: "Paid only", ticket: "Ticket" } as Record<Exclude<Kind, "">, string>,
    limited: "Limited",
    limiteds: {
      spring: "Spring", summer: "Summer", autumn: "Autumn", winter: "Winter", graduation: "Graduation", birthday: "Birthday",
      party: "PARTY!", gp: "GP", collab: "Collab",
    } as Record<LimitedType, string>,
    top: "Top rarity",
    guaranteed: "10th card",
    members: "Members",
    featured: "Featured",
    inPool: "In pool",
    term: (n: number) => `${n}th term`,
    termYears: (n: number) => `April ${n + 1920} – March ${n + 1921}`,
    noDates: "Dates unknown",
    open: "No end date",
    guaranteedBadge: (r: string) => `${r} 10th card`,
    paidBadge: "Paid SIsCa only",
    ticketBadge: "Ticket",
    switchLang: "日本語",
    switchLangTip: "日本語に切り替え",
    memberName: (id: number, ja: string) => NAMES_EN[id] ?? ja,
    memberTip: (name: string, on: boolean) => (on ? `Stop filtering by ${name}` : `Banners featuring ${name}`),
  },
};
type Strings = (typeof STRINGS)["ja"];

function loadLang(): Lang {
  try {
    return localStorage.getItem(LANG_KEY) === "en" ? "en" : "ja";
  } catch {
    return "ja";
  }
}

/** The list's state from the address, field by field over the defaults (a hand-edited link can't break the page). */
function fromUrl(search: string): ListState {
  const p = new URLSearchParams(search);
  const members: Record<number, MemberWant> = {};
  for (const [key, want] of [["m", 1], ["pool", 2]] as const) {
    for (const id of (p.get(key) ?? "").split(",").map(Number)) if (MEMBER_ORDER.includes(id)) members[id] = want;
  }
  const kind = p.get("kind") as Kind;
  const limited = p.get("lt") as LimitedType;
  const group = p.get("group") as Group;
  return {
    q: p.get("q") ?? "",
    members,
    kind: (["normal", "standard", "paid", "ticket"] as Kind[]).includes(kind) ? kind : "",
    limited: LIMITED.includes(limited) ? limited : "",
    top: TOPS.includes(p.get("top") ?? "") ? p.get("top")! : "",
    guaranteed: p.get("g10") === "1" ? 1 : p.get("g10") === "0" ? 2 : 0,
    descending: p.get("sort") !== "asc",
    group: (["term", "member", "none"] as Group[]).includes(group) ? group : "term",
  };
}

function toSearch(s: ListState): string {
  const p = new URLSearchParams();
  if (s.q) p.set("q", s.q);
  const want = (w: MemberWant) => MEMBER_ORDER.filter((id) => s.members[id] === w).join(",");
  if (want(1)) p.set("m", want(1));
  if (want(2)) p.set("pool", want(2));
  if (s.kind) p.set("kind", s.kind);
  if (s.limited) p.set("lt", s.limited);
  if (s.top) p.set("top", s.top);
  if (s.guaranteed) p.set("g10", s.guaranteed === 1 ? "1" : "0");
  if (!s.descending) p.set("sort", "asc");
  if (s.group !== "term") p.set("group", s.group);
  const q = p.toString();
  return q ? `?${q}` : "";
}

/** For search: NFKC (full-width letters, half-width kana), lower case, no spaces. */
const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

function kindOf(b: GachaBanner): Exclude<Kind, ""> {
  if (b.kinds.includes("ticket")) return "ticket";
  if (b.kinds.includes("paid")) return "paid";
  if (b.kinds.includes("standard")) return "standard";
  return "normal";
}

function isFiltering(s: ListState): boolean {
  return !!(s.q || s.kind || s.limited || s.top || s.guaranteed || Object.values(s.members).some(Boolean));
}

/** Every word of the search has to be somewhere in the banner: its title, or the name of a card or member it
 * features. */
function searchText(b: GachaBanner, index: GachaIndex): string {
  const names = b.fm.flatMap((m) => [index.members[m] ?? "", NAMES_EN[m] ?? ""]);
  const cards = [...new Set(b.featured.map((c) => index.cards[c]?.name ?? ""))];
  return fold([b.title, b.short, ...names, ...cards].join("\u0000"));
}

function matches(b: GachaBanner, s: ListState, haystack: string): boolean {
  if (s.kind && kindOf(b) !== s.kind) return false;
  if (s.limited && !b.limited.includes(s.limited)) return false;
  if (s.top && !b.rarities.includes(s.top)) return false;
  if (s.guaranteed && !!b.guaranteed !== (s.guaranteed === 1)) return false;
  for (const [id, want] of Object.entries(s.members)) {
    if (want === 1 && !b.fm.includes(Number(id))) return false;
    if (want === 2 && !b.members.includes(Number(id))) return false;
  }
  for (const word of s.q.split(/\s+/).map(fold).filter(Boolean)) {
    if (!haystack.includes(word)) return false;
  }
  return true;
}

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";
const CONTROL = `inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md border px-3 font-jp text-xs transition-colors touch:h-11 disabled:opacity-40 ${FOCUS} focus-visible:outline-offset-2`;
const ICON_BUTTON = `flex h-10 w-10 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-fg touch:h-11 touch:w-11 ${FOCUS}`;

/** "2023.05.20 – 06.01", Japan time (the year again only when it changes); the game's end is 1 s before the hour. */
function period(b: GachaBanner, t: Strings): string {
  if (!b.start) return t.noDates;
  const start = jstDate(b.start);
  if (!b.end) return `${start} – ${t.open}`;
  const end = jstDate(b.end);
  return `${start} – ${end.slice(0, 4) === start.slice(0, 4) ? end.slice(5) : end}`;
}

function BannerCell({ b, t, href }: { b: GachaBanner; t: Strings; href: string }) {
  const badges = [
    b.guaranteed && t.guaranteedBadge(b.guaranteed),
    b.kinds.includes("paid") && t.paidBadge,
    b.kinds.includes("ticket") && t.ticketBadge,
  ].filter(Boolean) as string[];
  return (
    <a href={href} className={`group block rounded-lg ${FOCUS} focus-visible:outline-offset-4 [contain-intrinsic-size:auto_9rem] [content-visibility:auto]`}>
      {/* the game's banner (image_gacha_banner_<id>, 480×168), its frame and rounded corners drawn in */}
      <img src={assetUrl(bannerArt(b.id))} alt="" loading="lazy" decoding="async" className="block w-full" style={{ aspectRatio: "480 / 168" }} />
      <div className="mt-1.5 line-clamp-2 font-jp text-[13px] font-semibold leading-snug group-hover:underline group-hover:underline-offset-2">{b.title}</div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
        <span className="font-mono tabular-nums">{period(b, t)}</span>
        {badges.map((x) => (
          <span key={x} className="rounded-sm border border-line px-1 font-jp leading-[16px]">
            {x}
          </span>
        ))}
        {b.fm.length > 0 && (
          <span className="ml-auto flex -space-x-1">
            {b.fm.map((m) => (
              <MemberBadge key={m} characterId={m} size={16} decorative className="ring-1 ring-ink" />
            ))}
          </span>
        )}
      </div>
    </a>
  );
}

interface Section {
  key: string;
  title: string;
  sub?: string;
  member?: number;
  banners: GachaBanner[];
}

export default function GachaBrowser() {
  const [index, setIndex] = useState<GachaIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ListState>(() => fromUrl(location.search));
  const [draft, setDraft] = useState<ListState | null>(null);
  const [lang, setLang] = useState<Lang>(loadLang);
  const t = STRINGS[lang];
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setError(null);
    loadGachaIndex().then(setIndex, (e) => setError(String(e)));
  }, [attempt]);

  // the address follows the list (replaced, not pushed: Back leaves the page rather than stepping through filters)
  useEffect(() => {
    const url = `${location.pathname}${toSearch(state)}${location.hash}`;
    if (url !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(history.state, "", url);
  }, [state]);

  const toggleLang = useCallback(() => {
    const next: Lang = lang === "ja" ? "en" : "ja";
    try {
      localStorage.setItem(LANG_KEY, next);
    } catch {
      // storage blocked or full: the choice just lasts for this page
    }
    setLang(next);
  }, [lang]);

  const update = useCallback((patch: Partial<ListState>) => {
    setState((s) => ({ ...s, ...patch }));
    listRef.current?.scrollTo({ top: 0 });
  }, []);

  // the search text of each banner, built once
  const haystacks = useMemo(() => new Map(index ? index.banners.map((b) => [b.id, searchText(b, index)]) : []), [index]);

  const sections = useMemo((): Section[] => {
    if (!index) return [];
    const list = index.banners.filter((b) => matches(b, state, haystacks.get(b.id)!));
    const time = (b: GachaBanner) => Date.parse(b.sort);
    list.sort((a, b) => (state.descending ? time(b) - time(a) || b.id - a.id : time(a) - time(b) || a.id - b.id));
    if (state.group === "none") return [{ key: "all", title: "", banners: list }];
    if (state.group === "member") {
      // with members picked in the row, just theirs
      const picked = MEMBER_ORDER.filter((m) => state.members[m]);
      return (picked.length ? picked : MEMBER_ORDER).map((m) => ({
        key: `m${m}`,
        title: t.memberName(m, index.members[m] ?? ""),
        member: m,
        banners: list.filter((b) => (state.members[m] === 2 ? b.members : b.fm).includes(m)),
      })).filter((s) => s.banners.length);
    }
    const byTerm = new Map<number, GachaBanner[]>();
    for (const b of list) byTerm.set(b.term, [...(byTerm.get(b.term) ?? []), b]);
    return [...byTerm].map(([term, banners]) => ({ key: `t${term}`, title: t.term(term), sub: t.termYears(term), banners }));
  }, [index, state, haystacks, t]);
  const shownCount = useMemo(() => new Set(sections.flatMap((s) => s.banners.map((b) => b.id))).size, [sections]);
  const filtering = isFiltering(state);
  const listMembers = useMemo(() => (index ? MEMBER_ORDER.filter((m) => index.banners.some((b) => b.fm.includes(m))) : []), [index]);

  // a member picked in the address (a shared link) shows in the row, which scrolls sideways on a phone
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    rowRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
    // once, when the row first fills
  }, [listMembers.length]);

  const href = (id: number) => `?g=${id}${toSearch(state).replace(/^\?/, "&")}`;

  return (
    <div className="flex h-full min-h-dvh justify-center bg-ink text-fg" lang={lang}>
      <div className="relative flex h-dvh w-full max-w-6xl flex-col">
        <header className="flex shrink-0 items-center gap-2 border-b border-line px-1.5 py-1 sm:px-2.5">
          <HomeLink size={18} className={ICON_BUTTON} />
          <h1 className="font-jp text-base font-bold">{t.title}</h1>
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={toggleLang}
              className={`h-10 min-w-10 rounded-md px-3 font-jp text-xs touch:min-w-11 text-muted transition-colors hover:bg-surface hover:text-fg touch:h-11 ${FOCUS}`}
              lang={lang === "ja" ? "en" : "ja"}
              title={t.switchLangTip}
              aria-label={t.switchLangTip}
            >
              {t.switchLang}
            </button>
          </div>
        </header>

        <div ref={listRef} className="flex-1 overflow-y-auto overscroll-contain px-3 pb-10 sm:px-4">
          {/* search and the member row, pinned */}
          <div className="sticky top-0 z-10 -mx-3 border-b border-line bg-ink px-3 pb-2 pt-3 sm:-mx-4 sm:px-4">
            <label className="relative block">
              <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="search"
                value={state.q}
                onChange={(e) => update({ q: e.target.value })}
                placeholder={t.search}
                aria-label={t.search}
                enterKeyHint="search"
                className={`h-10 w-full rounded-md border border-line bg-surface pl-9 pr-10 font-jp text-sm text-fg placeholder:text-muted touch:h-11 ${FOCUS} [&::-webkit-search-cancel-button]:hidden`}
              />
              {state.q && (
                <button type="button" onClick={() => update({ q: "" })} aria-label={t.clearSearch} title={t.clearSearch} className={`absolute right-0 top-0 ${ICON_BUTTON}`}>
                  <X size={16} />
                </button>
              )}
            </label>
            {/* the members, each a toggle for "featured on the banner" (the popup also has "anywhere in the pool") */}
            <div ref={rowRef} className="-mx-3 mt-2 flex gap-1 overflow-x-auto px-3 [scrollbar-width:none] sm:-mx-4 sm:px-4">
              {index &&
                listMembers.map((m) => {
                  const on = !!state.members[m];
                  const name = t.memberName(m, index.members[m] ?? "");
                  return (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={on}
                      title={t.memberTip(name, on)}
                      onClick={() => update({ members: { ...state.members, [m]: on ? 0 : 1 } })}
                      className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full border pl-1 pr-2.5 font-jp text-xs transition-colors touch:h-10 ${FOCUS} ${
                        on ? "border-action bg-action/15 text-fg" : "border-line text-muted hover:text-fg"
                      }`}
                    >
                      <MemberBadge characterId={m} size={24} decorative />
                      {name}
                    </button>
                  );
                })}
            </div>
          </div>

          {/* the list's header row: count, filter, sort, grouping */}
          <div className="flex flex-wrap items-center gap-2 py-3">
            <span className="font-jp text-xs tabular-nums text-muted">{index ? t.count(shownCount) : ""}</span>
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDraft(state)}
                disabled={!index}
                className={`${CONTROL} ${filtering && (state.kind || state.limited || state.top || state.guaranteed) ? "border-action font-semibold text-action" : "border-line text-fg enabled:hover:border-muted"}`}
              >
                <Filter size={14} fill={state.kind || state.limited || state.top || state.guaranteed ? "currentColor" : "none"} aria-hidden />
                {t.filter}
              </button>
              <button
                type="button"
                onClick={() => update({ descending: !state.descending })}
                aria-pressed={state.descending}
                className={`${CONTROL} border-line text-fg hover:border-muted`}
              >
                {state.descending ? <ArrowDownWideNarrow size={14} aria-hidden /> : <ArrowUpNarrowWide size={14} aria-hidden />}
                {/* the arrow alone on a narrow phone, so the row fits */}
                <span className="max-[359px]:sr-only">{state.descending ? t.newestFirst : t.oldestFirst}</span>
              </button>
              <label className="relative">
                <span className="sr-only">{t.groupBy}</span>
                <select
                  value={state.group}
                  onChange={(e) => update({ group: e.target.value as Group })}
                  className={`${CONTROL} appearance-none border-line bg-ink pr-3 text-fg hover:border-muted`}
                >
                  {(["term", "member", "none"] as Group[]).map((g) => (
                    <option key={g} value={g}>
                      {t.groups[g]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {error && (
            <div role="alert" className="my-6 border-l-2 border-action pl-3 font-jp text-sm text-fg">
              {t.loadError(error)}{" "}
              <button type="button" onClick={() => setAttempt((a) => a + 1)} className={`font-medium underline decoration-muted underline-offset-4 hover:decoration-fg ${FOCUS}`}>
                {t.retry}
              </button>
            </div>
          )}
          {!index && !error && (
            <div role="status" className="py-6 font-jp text-sm text-muted">
              {t.loading}
            </div>
          )}
          {index && shownCount === 0 && (
            <div className="py-12 text-center font-jp text-sm text-muted">
              {t.empty}
              {filtering && (
                <div className="mt-4">
                  <button type="button" onClick={() => update({ ...EMPTY, descending: state.descending, group: state.group })} className={`${CONTROL} border-line text-fg hover:border-muted`}>
                    {t.clear}
                  </button>
                </div>
              )}
            </div>
          )}

          {sections.map((s) => (
            <section key={s.key} className="mb-6">
              {s.title && (
                <h2 className="mb-2 flex items-baseline gap-2 border-b border-line pb-1.5">
                  {s.member && <MemberBadge characterId={s.member} size={18} decorative className="self-center" />}
                  <span className="font-jp text-sm font-bold">{s.title}</span>
                  {s.sub && <span className="font-jp text-xs text-muted">{s.sub}</span>}
                  <span className="ml-auto text-xs tabular-nums text-muted">{s.banners.length}</span>
                </h2>
              )}
              {/* as many columns as fit a 240 px banner, at least one */}
              <div className="grid gap-x-3 gap-y-5" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(240px, 100%), 1fr))" }}>
                {s.banners.map((b) => (
                  <BannerCell key={b.id} b={b} t={t} href={href(b.id)} />
                ))}
              </div>
            </section>
          ))}
        </div>

        {draft && index && (
          <Popup
            title={t.filter}
            labels={t}
            onCancel={() => setDraft(null)}
            onReset={() => setDraft({ ...EMPTY, q: draft.q, descending: draft.descending, group: draft.group })}
            onOk={() => {
              update(draft);
              setDraft(null);
            }}
          >
            <SectionLabel>{t.kindSection}</SectionLabel>
            <RadioRow
              label={t.kind}
              value={draft.kind}
              onChange={(kind) => setDraft({ ...draft, kind })}
              options={(["", "normal", "standard", "paid", "ticket"] as Kind[]).map((value) => ({ value, label: value ? t.kinds[value] : t.any }))}
            />
            <RadioRow
              label={t.limited}
              value={draft.limited}
              onChange={(limited) => setDraft({ ...draft, limited })}
              options={(["", ...LIMITED] as (LimitedType | "")[]).map((value) => ({ value, label: value ? t.limiteds[value] : t.any }))}
            />
            <RadioRow
              label={t.top}
              value={draft.top}
              onChange={(top) => setDraft({ ...draft, top })}
              options={["", ...TOPS].map((value) => ({ value, label: value || t.any }))}
            />
            <RadioRow
              label={t.guaranteed}
              value={draft.guaranteed}
              onChange={(guaranteed) => setDraft({ ...draft, guaranteed })}
              options={([[0, t.any], [1, t.yes], [2, t.no]] as [Tri, string][]).map(([value, label]) => ({ value, label }))}
            />
            <SectionLabel>{t.members}</SectionLabel>
            {listMembers.map((m) => (
              <RadioRow
                key={m}
                label={
                  <span className="flex items-center gap-1.5">
                    <MemberBadge characterId={m} decorative />
                    {t.memberName(m, index.members[m] ?? "")}
                  </span>
                }
                value={draft.members[m] ?? 0}
                onChange={(v) => setDraft({ ...draft, members: { ...draft.members, [m]: v } })}
                options={[
                  { value: 0 as MemberWant, label: t.any },
                  { value: 1 as MemberWant, label: t.featured },
                  { value: 2 as MemberWant, label: t.inPool },
                ]}
              />
            ))}
          </Popup>
        )}
      </div>
    </div>
  );
}
