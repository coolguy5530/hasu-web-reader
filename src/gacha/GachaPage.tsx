import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, ChevronLeft, ChevronRight, Filter, Menu, Search, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { HomeLink } from "../components/HomeLink";
import { MemberBadge } from "../components/MemberBadge";
import { GAME_GRADIENT, Popup, RadioRow, SectionLabel } from "../components/GamePopup";
import { jstDate } from "../live/format";
import {
  bannerArt, cardArt, loadGachaDetail, loadGachaIndex, MEMBER_ORDER, topMedia, type GachaBanner, type GachaDetail, type GachaIndex, type LimitedType,
} from "./catalog";
import {
  EMPTY, filterAndSort, fromUrl, isFiltering, KINDS, LIMITED, popupFiltering, searchText, toSearch, TOPS, type ListState, type MemberWant, type Tri,
} from "./listState";
import { drawPurchase } from "./rng";
import { applyExchange, applyPull, emptySave, HISTORY_MAX, loadSave, pointsOf, storeSave, type GachaSave, type HistoryEntry, type PulledCard } from "./state";
import { loadLang, storeLang, STRINGS, type Lang, type Strings } from "./strings";

/**
 * The gacha simulator (#156, docs/gacha.md), laid out like Project SEKAI's gacha screen (ScreenLayerGachaSelect in
 * its 7.2.0 client: a UIPartsLeftTabList of banner logos down the left over the selected banner's appeal content,
 * which fills the screen): the strip lists every banner the game ran, translucent over the banner on screen.
 * The banner itself is the game's own top screen (GachaTopUI): its movie (picture_gacha_top_<id>, the featured cards'
 * art in turn) or still behind, the previous / next banner buttons at the sides, the rates / history / exchange
 * buttons and the select buttons at the game's prices. The strip's sort, filter and search are the site's (the game
 * only showed the banners on at the time).
 */

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";
const ROUND = `flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition hover:bg-black/65 touch:h-11 touch:w-11 ${FOCUS}`;
const STRIP_KEY = "gacha:strip";
/** the strip's width: about a third of a phone, wider on big screens */
const STRIP_W = "clamp(124px,32vw,272px)";
/** the game's canvas (picture_gacha_top is 1440 × 2020): on a screen wider than that the top screen is a portrait frame */
const FRAME_ASPECT = 1440 / 2020;

/** The window's size, for the wide layouts. */
function useViewport(): { w: number; h: number } {
  const [size, setSize] = useState(() => ({ w: innerWidth, h: innerHeight }));
  useEffect(() => {
    const on = () => setSize({ w: innerWidth, h: innerHeight });
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  return size;
}

type Dialog =
  | { kind: "filter"; draft: ListState }
  | { kind: "confirm"; button: PullButton }
  | { kind: "result"; button: PullButton; cards: PulledCard[]; reached: number | null }
  | { kind: "rates" }
  | { kind: "history" }
  | { kind: "exchange" }
  | { kind: "collection" }
  | { kind: "menu" };

interface PullButton {
  key: "one" | "ten" | "paid" | "ticket";
  count: number;
  cost: HistoryEntry["cost"];
}

/** The banner's buttons (GachaTopUI.SetGachaButton; prices GachaInfoData.GetGachaPrice / GetGachaTimes from its
 * gift bonus, giftless or ticket-only record). Whether each was enabled came from the server: shown where there's a
 * price. */
function buttonsOf(b: GachaBanner): PullButton[] {
  const p = b.price;
  const out: PullButton[] = [];
  if (p.paid) out.push({ key: "paid", count: p.paid[1], cost: ["paid", p.paid[0]] });
  if (p.single) out.push({ key: "one", count: 1, cost: ["sisca", p.single] });
  if (p.multi) out.push({ key: "ten", count: p.multi[1], cost: ["sisca", p.multi[0]] });
  if (p.ticket) out.push({ key: "ticket", count: p.ticket[2], cost: ["ticket", p.ticket[1], p.ticket[0]] });
  return out;
}

function costText(cost: HistoryEntry["cost"], t: Strings): string {
  const [kind, n] = cost;
  if (kind === "ticket") return `${t.ticket}×${n}`;
  if (kind === "exchange") return t.points(n);
  return `${kind === "paid" ? t.paidOnly : t.sisca} ${n.toLocaleString()}`;
}

/** "2023.05.20 – 06.01", Japan time (the year again only when it changes). */
function period(b: GachaBanner, t: Strings): string {
  if (!b.start) return t.noDates;
  const start = jstDate(b.start);
  if (!b.end) return `${start} – ${t.open}`;
  const end = jstDate(b.end);
  return `${start} – ${end.slice(0, 4) === start.slice(0, 4) ? end.slice(5) : end}`;
}

function loadStripOpen(): boolean {
  try {
    return localStorage.getItem(STRIP_KEY) !== "closed";
  } catch {
    return true;
  }
}

export default function GachaPage() {
  const [index, setIndex] = useState<GachaIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const initial = useMemo(() => fromUrl(location.search), []);
  const [state, setState] = useState<ListState>(initial.state);
  const [selected, setSelected] = useState<number | null>(initial.g);
  const [lang, setLang] = useState<Lang>(loadLang);
  const t = STRINGS[lang];
  const [stripOpen, setStripOpen] = useState(loadStripOpen);
  const [searching, setSearching] = useState(!!initial.state.q);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [save, setSave] = useState<GachaSave>(loadSave);
  const [detail, setDetail] = useState<GachaDetail | null>(null);
  const view = useViewport();
  // wider than 4:5: the top screen is the game's portrait frame; with room for it beside the frame, the info panel too
  const wide = view.w / view.h >= 0.8;
  const stripPx = stripOpen ? Math.min(272, Math.max(124, view.w * 0.32)) : 0;
  const panel = wide && view.w - stripPx - view.h * FRAME_ASPECT >= 300 + 64;

  useEffect(() => {
    setError(null);
    loadGachaIndex().then(setIndex, (e) => setError(String(e)));
  }, [attempt]);
  useEffect(() => storeSave(save), [save]);
  useEffect(() => {
    try {
      localStorage.setItem(STRIP_KEY, stripOpen ? "open" : "closed");
    } catch {
      // storage blocked: it lasts for this page
    }
  }, [stripOpen]);

  const haystacks = useMemo(() => new Map(index ? index.banners.map((b) => [b.id, searchText(b, index)]) : []), [index]);
  const shown = useMemo(() => (index ? filterAndSort(index, state, haystacks) : []), [index, state, haystacks]);
  // the banner on screen: the one picked, else the list's first (it stays on screen when a filter hides it in the list)
  const banner = useMemo(() => {
    if (!index) return null;
    return index.banners.find((b) => b.id === selected) ?? shown[0] ?? index.banners[0];
  }, [index, selected, shown]);

  useEffect(() => {
    if (!banner) return;
    setDetail(null);
    let live = true;
    loadGachaDetail(banner.id).then((d) => live && setDetail(d), () => {});
    return () => {
      live = false;
    };
  }, [banner]);

  // the address follows (replaced, not pushed: Back leaves the page rather than stepping through banners)
  useEffect(() => {
    const url = `${location.pathname}${toSearch(state, banner?.id ?? selected)}${location.hash}`;
    if (url !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(history.state, "", url);
  }, [state, banner, selected]);

  const toggleLang = useCallback(() => {
    const next: Lang = lang === "ja" ? "en" : "ja";
    storeLang(next);
    setLang(next);
  }, [lang]);

  // the strip keeps the banner on screen in view
  const stripRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // the list alone (scrollIntoView would scroll the page's fixed frame too)
    const list = stripRef.current;
    const el = list?.querySelector<HTMLElement>(`[data-g="${banner?.id}"]`);
    if (!list || !el) return;
    const top = el.offsetTop - list.offsetTop;
    if (top < list.scrollTop || top + el.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTo({ top: top - (list.clientHeight - el.offsetHeight) / 2 });
    }
  }, [banner, stripOpen, shown]);

  // GachaTopUI.OnButtonPrevBanner / OnButtonNextBanner, over the strip's order
  const step = useCallback(
    (d: number) => {
      if (!banner || !shown.length) return;
      const i = shown.findIndex((b) => b.id === banner.id);
      const next = shown[(i < 0 ? 0 : i + d + shown.length) % shown.length];
      setSelected(next.id);
    },
    [banner, shown],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (dialog) {
        if (e.key === "Escape") setDialog(null);
        return;
      }
      if (e.key === "ArrowUp" || e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowDown" || e.key === "ArrowRight") step(1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog, step]);

  const pull = useCallback(
    (button: PullButton) => {
      if (!index || !banner || !detail) return;
      const before = pointsOf(save, banner);
      const drawn = drawPurchase(detail, button.count, banner.price.gift);
      const r = applyPull(save, index, banner, detail, drawn, button.cost);
      setSave(r.save);
      // GachaResultNewUI.CheckExchangePointMax: the "reached" popup when the points cross the next multiple of
      // ExchangePointNoticeNum
      const notice = banner.exchange?.[1] ?? 0;
      const after = pointsOf(r.save, banner);
      const reached = notice > 0 && after >= (Math.floor(before / notice) + 1) * notice ? Math.floor(after / notice) * notice : null;
      setDialog({ kind: "result", button, cards: r.cards, reached });
    },
    [index, banner, detail, save],
  );

  const update = (patch: Partial<ListState>) => setState((s) => ({ ...s, ...patch }));
  const listMembers = useMemo(() => (index ? MEMBER_ORDER.filter((m) => index.banners.some((b) => b.fm.includes(m))) : []), [index]);

  if (error) {
    return (
      <div role="alert" className="flex min-h-dvh items-center justify-center bg-ink p-6 font-jp text-sm text-fg">
        {t.loadError(error)}
        <button type="button" onClick={() => setAttempt((a) => a + 1)} className={`ml-2 underline underline-offset-4 ${FOCUS}`}>
          {t.retry}
        </button>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 overflow-hidden bg-black text-fg" lang={lang}>
      {banner && <Backdrop banner={banner} live={wide} />}
      {/* on a phone the top screen fills the screen behind the strip; on a wider screen it's the game's portrait frame,
          centred right of the strip */}
      {banner && !wide && <TopBackground banner={banner} />}

      {/* the banner list, translucent down the left (Project SEKAI's left tab list) */}
      <aside
        aria-label={t.title}
        className={`absolute inset-y-0 left-0 z-10 flex flex-col border-r border-white/10 bg-[#0b0e14]/55 backdrop-blur-[3px] transition-transform duration-300 ${
          stripOpen ? "" : "-translate-x-full"
        }`}
        style={{ width: STRIP_W, paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)", paddingLeft: "env(safe-area-inset-left)" }}
      >
        <div className="flex shrink-0 items-center gap-0.5 px-1 pt-1">
          <HomeLink size={17} className={`h-9 w-9 rounded-md text-white/80 hover:bg-white/10 hover:text-white touch:h-10 touch:w-10 ${FOCUS}`} />
          <h1 className="min-w-0 flex-1 truncate font-jp text-sm font-bold text-white">{t.title}</h1>
          <StripButton label={t.search} on={searching || !!state.q} onClick={() => setSearching((s) => !s)}>
            <Search size={16} />
          </StripButton>
          <StripButton label={t.filter} on={popupFiltering(state)} onClick={() => setDialog({ kind: "filter", draft: state })}>
            <Filter size={16} fill={popupFiltering(state) ? "currentColor" : "none"} />
          </StripButton>
          <StripButton label={state.descending ? t.newestFirst : t.oldestFirst} onClick={() => update({ descending: !state.descending })}>
            {state.descending ? <ArrowDownWideNarrow size={16} /> : <ArrowUpNarrowWide size={16} />}
          </StripButton>
        </div>
        {searching && (
          <label className="relative mx-1.5 mt-1 block shrink-0">
            <input
              type="search"
              autoFocus={!state.q}
              value={state.q}
              onChange={(e) => update({ q: e.target.value })}
              placeholder={t.searchPlaceholder}
              aria-label={t.search}
              enterKeyHint="search"
              className={`h-9 w-full rounded-md border border-white/15 bg-black/40 pl-2.5 pr-8 font-jp text-xs text-white placeholder:text-white/50 ${FOCUS} [&::-webkit-search-cancel-button]:hidden`}
            />
            {state.q && (
              <button type="button" onClick={() => update({ q: "" })} aria-label={t.clearSearch} className={`absolute right-0 top-0 flex h-9 w-8 items-center justify-center text-white/70 ${FOCUS}`}>
                <X size={14} />
              </button>
            )}
          </label>
        )}
        {/* the members: tap for the banners featuring her */}
        <div className="mt-1 flex shrink-0 gap-1 overflow-x-auto px-1.5 pb-1 [scrollbar-width:none]">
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
                  aria-label={t.memberTip(name, on)}
                  onClick={() => update({ members: { ...state.members, [m]: on ? 0 : 1 } })}
                  className={`shrink-0 rounded-full p-0.5 transition ${FOCUS} ${on ? "bg-white" : "opacity-70 hover:opacity-100"}`}
                >
                  <MemberBadge characterId={m} size={26} decorative />
                </button>
              );
            })}
        </div>
        <div className="flex shrink-0 items-center justify-between px-2 pb-1 font-jp text-[10px] text-white/60">
          <span className="tabular-nums">{index ? t.count(shown.length) : t.loading}</span>
          {isFiltering(state) && (
            <button type="button" onClick={() => setState({ ...EMPTY, descending: state.descending })} className={`underline underline-offset-2 hover:text-white ${FOCUS}`}>
              {t.clear}
            </button>
          )}
        </div>
        <BannerList scrollRef={stripRef} banners={shown} selected={banner?.id ?? null} onSelect={setSelected} t={t} />
      </aside>

      {/* the strip's handle */}
      <button
        type="button"
        onClick={() => setStripOpen((o) => !o)}
        aria-label={stripOpen ? t.hideList : t.showList}
        aria-expanded={stripOpen}
        title={stripOpen ? t.hideList : t.showList}
        className={`absolute top-1/2 z-10 flex h-16 w-5 -translate-y-1/2 items-center justify-center rounded-r-md border border-l-0 border-white/10 bg-[#0b0e14]/55 text-white/80 backdrop-blur-[3px] transition-[left] duration-300 hover:text-white ${FOCUS}`}
        style={{ left: stripOpen ? STRIP_W : "env(safe-area-inset-left)" }}
      >
        {stripOpen ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
      </button>

      {banner && index && wide && (
        <div className="absolute inset-y-0 right-0 flex justify-center gap-[clamp(16px,3vw,48px)] px-4 transition-[left] duration-300" style={{ left: stripOpen ? STRIP_W : "0px" }}>
          {/* the game's portrait frame, at the height of the screen */}
          <div className="relative h-full shrink-0 overflow-hidden shadow-2xl" style={{ aspectRatio: String(FRAME_ASPECT), maxWidth: panel ? undefined : "100%" }}>
            <TopBackground banner={banner} />
            {panel ? (
              <div className="pointer-events-none absolute inset-0">
                <StepButtons t={t} onStep={step} />
              </div>
            ) : (
              <TopScreen banner={banner} detail={detail} save={save} left="0px" t={t} onStep={step}
                onButton={(button) => setDialog({ kind: "confirm", button })} onOpen={(kind) => setDialog({ kind } as Dialog)} />
            )}
          </div>
          {panel && (
            <InfoPanel banner={banner} index={index} detail={detail} save={save} t={t}
              onButton={(button) => setDialog({ kind: "confirm", button })} onOpen={(kind) => setDialog({ kind } as Dialog)} />
          )}
        </div>
      )}
      {banner && index && !wide && (
        <TopScreen
          banner={banner}
          detail={detail}
          save={save}
          left={stripOpen ? STRIP_W : "0px"}
          t={t}
          onStep={step}
          onButton={(button) => setDialog({ kind: "confirm", button })}
          onOpen={(kind) => setDialog({ kind } as Dialog)}
        />
      )}

      {dialog?.kind === "filter" && index && (
        <FilterPopup
          draft={dialog.draft}
          setDraft={(draft) => setDialog({ kind: "filter", draft })}
          members={listMembers}
          index={index}
          t={t}
          onCancel={() => setDialog(null)}
          onOk={() => {
            setState(dialog.draft);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "confirm" && banner && (
        <GameDialog title={t.confirmTitle} onClose={() => setDialog(null)} t={t}
          footer={
            <>
              <GameButton onClick={() => setDialog(null)}>{t.cancel}</GameButton>
              <GameButton primary onClick={() => pull(dialog.button)} disabled={!detail}>
                {t.pull}
              </GameButton>
            </>
          }
        >
          <p className="whitespace-pre-line py-4 text-center font-jp text-sm leading-relaxed">{t.confirmText(costText(dialog.button.cost, t), dialog.button.count)}</p>
          <p className="pb-2 text-center font-jp text-xs text-white/60">
            {t.spent}: {save.sisca.toLocaleString()} → {(save.sisca + (dialog.button.cost[0] === "ticket" ? 0 : dialog.button.cost[1])).toLocaleString()}
          </p>
        </GameDialog>
      )}
      {dialog?.kind === "result" && banner && index && (
        <ResultScreen
          cards={dialog.cards}
          index={index}
          reached={dialog.reached}
          t={t}
          retry={dialog.button}
          onRetry={() => setDialog({ kind: "confirm", button: dialog.button })}
          onTop={() => setDialog(null)}
          onExchange={() => setDialog({ kind: "exchange" })}
        />
      )}
      {dialog?.kind === "rates" && detail && index && <RatesDialog detail={detail} index={index} t={t} onClose={() => setDialog(null)} />}
      {dialog?.kind === "history" && index && <HistoryDialog save={save} index={index} t={t} onClose={() => setDialog(null)} />}
      {dialog?.kind === "exchange" && banner && detail && index && (
        <ExchangeDialog
          banner={banner}
          detail={detail}
          index={index}
          save={save}
          t={t}
          onClose={() => setDialog(null)}
          onExchange={(entry) => {
            const r = applyExchange(save, index, banner, entry);
            if (r) setSave(r.save);
          }}
        />
      )}
      {dialog?.kind === "collection" && index && <CollectionDialog save={save} index={index} t={t} onClose={() => setDialog(null)} />}
      {dialog?.kind === "menu" && (
        <GameDialog title={t.menu} onClose={() => setDialog(null)} t={t} footer={<GameButton onClick={() => setDialog(null)}>{t.close}</GameButton>}>
          <div className="space-y-1 py-2 font-jp text-sm">
            <div className="flex justify-between py-1"><span className="text-white/70">{t.spent}</span><span className="tabular-nums">{save.sisca.toLocaleString()}</span></div>
            <div className="flex justify-between py-1"><span className="text-white/70">{t.petal}</span><span className="tabular-nums">{save.petal.toLocaleString()}</span></div>
            <MenuItem onClick={() => setDialog({ kind: "collection" })}>{t.collection}</MenuItem>
            <MenuItem onClick={() => setDialog({ kind: "history" })}>{t.history}</MenuItem>
            <MenuItem onClick={toggleLang}>{t.switchLang}</MenuItem>
            <MenuItem
              onClick={() => {
                if (confirm(t.resetConfirm)) {
                  setSave(emptySave());
                  setDialog(null);
                }
              }}
            >
              <span className="text-rose-300">{t.resetSave}</span>
            </MenuItem>
          </div>
        </GameDialog>
      )}

      {/* top right: SIsCa spent (the game's header shows what you have; here what you've spent) and the menu */}
      <div className="absolute right-2 top-2 z-20 flex items-center gap-1.5" style={{ marginTop: "env(safe-area-inset-top)", marginRight: "env(safe-area-inset-right)" }}>
        <button type="button" onClick={() => setDialog({ kind: "menu" })} className={`flex h-9 items-center gap-1.5 rounded-full bg-black/45 pl-3 pr-3 font-jp text-xs text-white backdrop-blur-sm hover:bg-black/65 touch:h-10 ${FOCUS}`} title={t.spent}>
          <span className="text-white/70">{t.sisca}</span>
          <span className="font-semibold tabular-nums">{save.sisca.toLocaleString()}</span>
        </button>
        <button type="button" onClick={() => setDialog({ kind: "menu" })} className={ROUND} aria-label={t.menu} title={t.menu}>
          <Menu size={18} />
        </button>
      </div>
    </div>
  );
}

function StripButton({ label, on, onClick, children }: { label: string; on?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={on}
      className={`flex h-9 w-8 shrink-0 items-center justify-center rounded-md transition touch:h-10 ${FOCUS} ${on ? "text-action" : "text-white/80 hover:bg-white/10 hover:text-white"}`}
    >
      {children}
    </button>
  );
}

/** The banners down the strip, newest first by default, with a divider at each school year. */
const BannerList = ({ banners, selected, onSelect, t, scrollRef }: {
  banners: GachaBanner[];
  selected: number | null;
  onSelect: (id: number) => void;
  t: Strings;
  scrollRef: React.Ref<HTMLDivElement>;
}) => (
  <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-6 [scrollbar-width:thin]">
    {banners.length === 0 && <p className="px-1 py-6 text-center font-jp text-xs text-white/60">{t.empty}</p>}
    {banners.map((b, i) => {
      const on = b.id === selected;
      return (
        <div key={b.id}>
          {(i === 0 || banners[i - 1].term !== b.term) && (
            <div className="sticky top-0 z-[1] -mx-1.5 mb-1 mt-2 bg-gradient-to-r from-[#0b0e14]/90 to-transparent px-2 py-0.5 font-jp text-[10px] font-bold tracking-wide text-white/80 first:mt-0">
              {t.term(b.term)}
            </div>
          )}
          <button
            type="button"
            data-g={b.id}
            onClick={() => onSelect(b.id)}
            aria-current={on ? "true" : undefined}
            title={b.title}
            className={`relative mb-1.5 block w-full rounded-[4px] transition duration-150 ${FOCUS} ${on ? "scale-[1.02] opacity-100" : "opacity-75 hover:opacity-100"}`}
          >
            {/* the game's banner (image_gacha_banner_<id>, 480×168), its frame drawn in */}
            <img src={assetUrl(bannerArt(b.id))} alt={b.title} loading="lazy" decoding="async" className="block w-full" style={{ aspectRatio: "480 / 168" }} />
            {on && <span aria-hidden className={`pointer-events-none absolute -inset-[2px] rounded-[6px] ring-2 ring-white/90 shadow-[0_0_12px_rgba(157,184,255,0.8)]`} />}
          </button>
        </div>
      );
    })}
  </div>
);

/** Behind everything: the top screen's own picture blurred (what shows around the portrait frame on a wide screen). */
function Backdrop({ banner, live }: { banner: GachaBanner; live: boolean }) {
  const media = topMedia(banner);
  const src = assetUrl(media.url);
  const cls = "absolute inset-0 h-full w-full scale-125 object-cover opacity-70 blur-3xl";
  return (
    <div aria-hidden className="absolute inset-0">
      <img src={assetUrl(bannerArt(banner.id))} alt="" className={cls} />
      {/* the movie a second time, blurred, only where it shows (a wide screen) */}
      {live && (media.kind === "movie" ? <video key={src} src={src} muted autoPlay loop playsInline className={cls} /> : <img key={src} src={src} alt="" className={cls} />)}
      <div className="absolute inset-0 bg-black/45" />
    </div>
  );
}

/**
 * GachaTopUI's background, filling its box: the movie (picture_gacha_top_<id>, the featured cards' art in turn; muted,
 * its audio track is silent; looped) or the still (image_gacha_top_<id>), fading in once it can play.
 */
function TopBackground({ banner }: { banner: GachaBanner }) {
  const media = topMedia(banner);
  const [ready, setReady] = useState<string | null>(null);
  const src = assetUrl(media.url);
  const cls = `absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${ready === src ? "opacity-100" : "opacity-0"}`;
  return media.kind === "movie" ? (
    <video key={src} src={src} muted autoPlay loop playsInline preload="auto" onCanPlay={() => setReady(src)} className={cls} />
  ) : (
    <img key={src} src={src} alt="" onLoad={() => setReady(src)} className={cls} />
  );
}

/** GachaTopUI._buttonPrevBanner / _buttonNextBanner (here over the strip's order). */
function StepButtons({ t, onStep }: { t: Strings; onStep: (d: number) => void }) {
  return (
    <>
      <button type="button" onClick={() => onStep(-1)} aria-label={t.prev} title={t.prev} className={`pointer-events-auto absolute left-6 top-1/2 -translate-y-1/2 ${ROUND}`}>
        <ChevronLeft size={20} />
      </button>
      <button type="button" onClick={() => onStep(1)} aria-label={t.next} title={t.next} className={`pointer-events-auto absolute right-2 top-1/2 -translate-y-1/2 ${ROUND}`}>
        <ChevronRight size={20} />
      </button>
    </>
  );
}

interface TopProps {
  banner: GachaBanner;
  detail: GachaDetail | null;
  save: GachaSave;
  t: Strings;
  onButton: (b: PullButton) => void;
  onOpen: (kind: "rates" | "history" | "exchange") => void;
}

/** The banner's name and period, the rates / history / exchange buttons and the select buttons. */
function TopInfo({ banner, detail, save, t, onButton, onOpen, large }: TopProps & { large?: boolean }) {
  return (
    <>
      <h2 className={`font-jp font-bold leading-snug text-white drop-shadow ${large ? "text-lg" : "text-sm"}`}>{banner.title}</h2>
      <div className={`mt-0.5 flex flex-wrap items-center gap-x-2 font-jp text-white/75 ${large ? "text-xs" : "text-[11px]"}`}>
        <span className="font-mono tabular-nums">{period(banner, t)}</span>
        {banner.fm.length > 0 && (
          <span className="flex -space-x-1">
            {banner.fm.map((m) => (
              <MemberBadge key={m} characterId={m} size={large ? 20 : 16} decorative className="ring-1 ring-black/60" />
            ))}
          </span>
        )}
      </div>
      {/* _buttonGachaRatio, _buttonGachaHistory, _groupExchangePoint */}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Chip onClick={() => onOpen("rates")} disabled={!detail}>{t.rates}</Chip>
        <Chip onClick={() => onOpen("history")}>{t.history}</Chip>
        {banner.exchange && (
          <Chip onClick={() => onOpen("exchange")} disabled={!detail}>
            {t.exchange} <span className="tabular-nums text-white/70">{t.points(pointsOf(save, banner))}</span>
          </Chip>
        )}
      </div>
      {/* GachaSelectButton: Limited (paid only), One, Ten, ticket */}
      <div className="mt-2.5 grid auto-cols-fr grid-flow-col gap-2">
        {buttonsOf(banner).map((b) => (
          <button
            key={b.key}
            type="button"
            onClick={() => onButton(b)}
            disabled={!detail}
            className={`flex flex-col items-center justify-center rounded-full px-2 py-1 font-jp text-white shadow-lg transition hover:brightness-110 disabled:opacity-50 ${FOCUS} ${large ? "min-h-14" : "min-h-12"} ${
              b.key === "paid" ? "bg-gradient-to-r from-[#f7a3c8] to-[#c88cff]" : GAME_GRADIENT
            }`}
          >
            <span className={`font-bold leading-tight ${large ? "text-base" : "text-sm"}`}>{b.key === "one" ? t.one : t.ten(b.count)}</span>
            <span className="text-[10px] leading-tight opacity-90">{costText(b.cost, t)}</span>
          </button>
        ))}
      </div>
      {banner.guaranteed && <p className="mt-1.5 text-center font-jp text-[10px] text-white/70">{t.guaranteedNote(banner.guaranteed)}</p>}
    </>
  );
}

/** On a phone: the top screen's parts over the background, right of the strip. */
function TopScreen({ left, onStep, ...props }: TopProps & { left: string; onStep: (d: number) => void }) {
  return (
    <div className="pointer-events-none absolute inset-y-0 right-0 transition-[left] duration-300" style={{ left }}>
      <StepButtons t={props.t} onStep={onStep} />
      <div className="pointer-events-auto absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/55 to-transparent px-3 pb-3 pt-16" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
        <div className="mx-auto max-w-md">
          <TopInfo {...props} />
        </div>
      </div>
    </div>
  );
}

/**
 * On a wide screen, beside the portrait frame: the banner (image_gacha_banner), its name and buttons, and the featured
 * cards in their image_card_middle_vertical art (what the game's top and pickup screens show of them;
 * PickUpCardSeriesId_1..6, in the game's order). Tap a card for its rates line.
 */
function InfoPanel({ index, ...props }: TopProps & { index: GachaIndex }) {
  const { banner, t } = props;
  return (
    <div className="flex h-full w-[clamp(300px,26vw,420px)] shrink-0 flex-col justify-center gap-4 overflow-y-auto py-6 [scrollbar-width:none]">
      <img src={assetUrl(bannerArt(banner.id))} alt="" className="w-full drop-shadow-xl" style={{ aspectRatio: "480 / 168" }} />
      {banner.featured.length > 0 && (
        <ul className="grid grid-cols-3 gap-2">
          {banner.featured.map((s) => {
            const card = index.cards[s];
            return (
              <li key={s} className="min-w-0">
                <div className="relative overflow-hidden rounded-md bg-black/30 shadow-lg ring-1 ring-white/15" style={{ aspectRatio: "512 / 704" }}>
                  <img src={assetUrl(cardArt(s))} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                  <span className={`absolute left-1 top-1 rounded-sm bg-black/60 px-1 text-[10px] font-bold ${RARITY_TEXT[card.r] ?? "text-white"}`}>{card.r}</span>
                </div>
                <div className="mt-1 truncate font-jp text-[11px] text-white/90" title={card.name}>{card.name}</div>
                <div className="truncate font-jp text-[10px] text-white/55">{card.m.map((m) => t.memberName(m, index.members[m] ?? "")).join("・")}</div>
              </li>
            );
          })}
        </ul>
      )}
      <div>
        <TopInfo {...props} large />
      </div>
    </div>
  );
}

function Chip({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex h-8 items-center gap-1.5 rounded-full border border-white/25 bg-black/40 px-3 font-jp text-xs text-white backdrop-blur-sm transition hover:bg-black/60 disabled:opacity-50 touch:h-9 ${FOCUS}`}
    >
      {children}
    </button>
  );
}

function MenuItem({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={`block w-full rounded-md px-2 py-2.5 text-left hover:bg-white/10 ${FOCUS}`}>
      {children}
    </button>
  );
}

function GameButton({ onClick, primary, disabled, children }: { onClick: () => void; primary?: boolean; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex-1 rounded-full py-2 font-jp text-sm disabled:opacity-50 ${FOCUS} ${primary ? `font-bold text-white shadow hover:brightness-110 ${GAME_GRADIENT}` : "border border-slate-600 text-slate-200 hover:bg-slate-800"}`}
    >
      {children}
    </button>
  );
}

/** The game's popup frame (the TPopup look the archive filter keeps: a gradient header). */
function GameDialog({ title, children, footer, onClose, t, wide }: { title: string; children: ReactNode; footer?: ReactNode; onClose: () => void; t: Strings; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 p-3" onClick={onClose}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-full w-full flex-col overflow-hidden rounded-2xl border border-slate-700 bg-[#111723] text-white shadow-2xl outline-none ${wide ? "max-w-xl" : "max-w-sm"}`}
      >
        <div className={`relative flex items-center justify-center overflow-hidden py-2.5 ${GAME_GRADIENT}`}>
          <span aria-hidden className="absolute -left-4 top-1/2 h-12 w-12 -translate-y-1/2 rotate-45 bg-white/10" />
          <span aria-hidden className="absolute left-5 top-1/2 h-12 w-12 -translate-y-1/2 rotate-45 bg-white/10" />
          <span className="relative font-jp text-sm font-bold drop-shadow-sm">{title}</span>
          <button type="button" onClick={onClose} aria-label={t.close} className={`absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full hover:bg-white/15 ${FOCUS}`}>
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">{children}</div>
        {footer && <div className="flex gap-2 border-t border-slate-800 px-4 py-2.5">{footer}</div>}
      </div>
    </div>
  );
}

function FilterPopup({ draft, setDraft, members, index, t, onCancel, onOk }: {
  draft: ListState;
  setDraft: (s: ListState) => void;
  members: number[];
  index: GachaIndex;
  t: Strings;
  onCancel: () => void;
  onOk: () => void;
}) {
  return (
    <Popup title={t.filter} labels={t} onCancel={onCancel} onReset={() => setDraft({ ...EMPTY, q: draft.q, descending: draft.descending })} onOk={onOk}>
      <SectionLabel>{t.kindSection}</SectionLabel>
      <RadioRow label={t.kind} value={draft.kind} onChange={(kind) => setDraft({ ...draft, kind })} options={KINDS.map((value) => ({ value, label: value ? t.kinds[value] : t.any }))} />
      <RadioRow
        label={t.limited}
        value={draft.limited}
        onChange={(limited) => setDraft({ ...draft, limited })}
        options={(["", ...LIMITED] as (LimitedType | "")[]).map((value) => ({ value, label: value ? t.limiteds[value] : t.any }))}
      />
      <RadioRow label={t.top} value={draft.top} onChange={(top) => setDraft({ ...draft, top })} options={["", ...TOPS].map((value) => ({ value, label: value || t.any }))} />
      <RadioRow
        label={t.guaranteed}
        value={draft.guaranteed}
        onChange={(guaranteed) => setDraft({ ...draft, guaranteed })}
        options={([[0, t.any], [1, t.yes], [2, t.no]] as [Tri, string][]).map(([value, label]) => ({ value, label }))}
      />
      <SectionLabel>{t.members}</SectionLabel>
      {members.map((m) => (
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
  );
}

const RARITY_TEXT: Record<string, string> = { UR: "text-amber-300", BR: "text-pink-300", LR: "text-fuchsia-300", mUR: "text-amber-300", SR: "text-sky-300", mSR: "text-sky-300" };

function CardLine({ series, index, t, extra }: { series: number; index: GachaIndex; t: Strings; extra?: ReactNode }) {
  const card = index.cards[series];
  return (
    <div className="flex items-center gap-2 py-1">
      <span className={`w-9 shrink-0 text-xs font-bold ${RARITY_TEXT[card.r] ?? "text-white/80"}`}>{card.r}</span>
      <span className="flex shrink-0 -space-x-1">
        {card.m.map((m) => (
          <MemberBadge key={m} characterId={m} size={18} decorative />
        ))}
      </span>
      <span className="min-w-0 flex-1 truncate font-jp text-xs">
        {card.name} <span className="text-white/55">{card.m.map((m) => t.memberName(m, index.members[m] ?? "")).join("・")}</span>
      </span>
      {extra}
    </div>
  );
}

/** GachaResultNewUI: the cards (GroupGachaResultSingle / Multiple, GachaCardResultCell 0–9) with NEW, coins and
 * 解放Pt., the gift bonus, then Retry or OK. The exchange "reached" note when the points crossed the notice line. */
function ResultScreen({ cards, index, reached, t, retry, onRetry, onTop, onExchange }: {
  cards: PulledCard[];
  index: GachaIndex;
  reached: number | null;
  t: Strings;
  retry: PullButton;
  onRetry: () => void;
  onTop: () => void;
  onExchange: () => void;
}) {
  const items = cards.flatMap((c) => (c.item ? [c.item] : []));
  const gifts = new Map<string, number>();
  for (const [name, q] of items) gifts.set(name, (gifts.get(name) ?? 0) + q);
  return (
    <GameDialog title={t.resultTitle} onClose={onTop} t={t} wide
      footer={
        <>
          <GameButton onClick={onRetry}>{retry.count === 1 ? t.retry1 : t.retry10(retry.count)}</GameButton>
          <GameButton primary onClick={onTop}>{t.toTop}</GameButton>
        </>
      }
    >
      <ol className={`grid gap-1.5 py-2 ${cards.length === 1 ? "grid-cols-1" : "grid-cols-2 sm:grid-cols-5"}`}>
        {cards.map((c, i) => {
          const card = index.cards[c.series];
          return (
            <li key={i} className="relative rounded-md border border-white/10 bg-white/5 p-1.5 font-jp text-[11px] leading-tight">
              <div className="flex items-center gap-1">
                <span className={`font-bold ${RARITY_TEXT[card.r] ?? ""}`}>{card.r}</span>
                <span className="flex -space-x-1">
                  {card.m.map((m) => (
                    <MemberBadge key={m} characterId={m} size={14} decorative />
                  ))}
                </span>
                {c.isNew && <span className="ml-auto rounded-sm bg-rose-500 px-1 text-[9px] font-bold text-white">{t.isNew}</span>}
              </div>
              <div className="mt-1 line-clamp-2">{card.name}</div>
              {(c.petal > 0 || c.limitBreak > 0) && (
                <div className="mt-0.5 text-[10px] text-white/60">
                  {c.petal > 0 && <div>{t.coins(c.petal)}</div>}
                  {c.limitBreak > 0 && <div>{t.lb(c.limitBreak)}</div>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {gifts.size > 0 && (
        <div className="pb-2">
          <SectionLabel>{t.gifts}</SectionLabel>
          <ul className="flex flex-wrap gap-x-3 gap-y-0.5 font-jp text-[11px] text-white/80">
            {[...gifts].map(([name, q]) => (
              <li key={name}>
                {name} ×{q}
              </li>
            ))}
          </ul>
        </div>
      )}
      {reached !== null && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-md border border-action/40 bg-action/10 px-3 py-2 font-jp text-xs">
          {t.reached(reached)}
          <button type="button" onClick={onExchange} className={`shrink-0 rounded-full px-3 py-1 font-bold text-white ${GAME_GRADIENT} ${FOCUS}`}>
            {t.toExchange}
          </button>
        </div>
      )}
    </GameDialog>
  );
}

/** The rates: in the game a web page (/explain/provided_gacha/{id}) the dump doesn't have; drawn from the same data
 * (GetGachaDetailResponse), slot by slot. */
function RatesDialog({ detail, index, t, onClose }: { detail: GachaDetail; index: GachaIndex; t: Strings; onClose: () => void }) {
  const pct = (o: number) => `${(Math.floor(o / 100) / 1000).toFixed(3)}%`; // 「小数点第3位以下を切り捨て」
  return (
    <GameDialog title={t.rates} onClose={onClose} t={t} wide footer={<GameButton onClick={onClose}>{t.close}</GameButton>}>
      <p className="py-1 font-jp text-[11px] text-white/60">{t.ratesNote}</p>
      {detail.tiers.map((tier) => (
        <section key={tier.min} className="pb-2">
          <SectionLabel>{t.slots(tier.min, tier.max)}</SectionLabel>
          <div className="mb-1 flex flex-wrap gap-x-3 font-jp text-xs">
            {tier.rarities.map(([r, o]) => (
              <span key={r}>
                <span className={`font-bold ${RARITY_TEXT[r] ?? ""}`}>{r}</span> {pct(o)}
              </span>
            ))}
          </div>
          {tier.cards.map(([s, o, pickup]) => (
            <CardLine key={s} series={s} index={index} t={t} extra={<span className={`shrink-0 text-[11px] tabular-nums ${pickup ? "font-bold text-action" : "text-white/70"}`}>{pct(o)}</span>} />
          ))}
        </section>
      ))}
    </GameDialog>
  );
}

/** TPopupGachaHistory, from this device's record. */
function HistoryDialog({ save, index, t, onClose }: { save: GachaSave; index: GachaIndex; t: Strings; onClose: () => void }) {
  const titles = useMemo(() => new Map(index.banners.map((b) => [b.id, b.title])), [index]);
  return (
    <GameDialog title={t.history} onClose={onClose} t={t} wide footer={<GameButton onClick={onClose}>{t.close}</GameButton>}>
      {save.history.length === 0 ? (
        <p className="py-6 text-center font-jp text-sm text-white/60">{t.historyEmpty}</p>
      ) : (
        <>
          <p className="py-1 font-jp text-[11px] text-white/50">{t.historyNote(HISTORY_MAX)}</p>
          {save.history.map((h, i) => (
            <section key={i} className="border-b border-white/10 py-2 last:border-0">
              <div className="flex items-baseline justify-between gap-2 font-jp text-[11px] text-white/60">
                <span className="truncate">{titles.get(h.g) ?? h.g}</span>
                <span className="shrink-0 tabular-nums">{new Date(h.at).toLocaleString()}</span>
              </div>
              {h.cards.map(([s, isNew], j) => (
                <CardLine key={j} series={s} index={index} t={t} extra={isNew ? <span className="shrink-0 rounded-sm bg-rose-500 px-1 text-[9px] font-bold">{t.isNew}</span> : null} />
              ))}
            </section>
          ))}
        </>
      )}
    </GameDialog>
  );
}

/** TPopupGachaExchangeList: the exchange point's cards (exchangepointrate) at their prices, LimitedCount times each. */
function ExchangeDialog({ banner, detail, index, save, t, onClose, onExchange }: {
  banner: GachaBanner;
  detail: GachaDetail;
  index: GachaIndex;
  save: GachaSave;
  t: Strings;
  onClose: () => void;
  onExchange: (entry: { card: number; price: number }) => void;
}) {
  const points = pointsOf(save, banner);
  const id = banner.exchange?.[0];
  return (
    <GameDialog title={t.exchangeTitle} onClose={onClose} t={t} wide footer={<GameButton onClick={onClose}>{t.close}</GameButton>}>
      <p className="py-1 text-right font-jp text-xs tabular-nums">{t.points(points)}</p>
      {detail.exchange.map((e) => {
        const used = save.exchanged[`${id}:${e.card}`] ?? 0;
        const left = e.limit ? e.limit - used : null;
        const can = points >= e.price && (left === null || left > 0);
        return (
          <CardLine
            key={e.card}
            series={e.card}
            index={index}
            t={t}
            extra={
              <span className="flex shrink-0 items-center gap-1.5">
                {String(e.card) in save.owned && <span className="text-[10px] text-white/50">{t.owned}</span>}
                {left !== null && <span className="text-[10px] text-white/50">{t.remaining(left)}</span>}
                <button
                  type="button"
                  disabled={!can}
                  onClick={() => onExchange(e)}
                  className={`rounded-full px-2.5 py-1 font-jp text-[11px] font-bold text-white disabled:opacity-40 ${GAME_GRADIENT} ${FOCUS}`}
                >
                  {e.price}pt
                </button>
              </span>
            }
          />
        );
      })}
    </GameDialog>
  );
}

function CollectionDialog({ save, index, t, onClose }: { save: GachaSave; index: GachaIndex; t: Strings; onClose: () => void }) {
  const owned = Object.keys(save.owned).filter((s) => index.cards[s]);
  const order = ["LR", "BR", "mBR", "UR", "mUR", "DR", "SR", "mSR", "R", "mR"];
  owned.sort((a, b) => order.indexOf(index.cards[a].r) - order.indexOf(index.cards[b].r) || save.owned[a] - save.owned[b]);
  return (
    <GameDialog title={t.collection} onClose={onClose} t={t} wide footer={<GameButton onClick={onClose}>{t.close}</GameButton>}>
      <p className="py-1 font-jp text-xs text-white/60">{t.collectionCount(owned.length, Object.keys(index.cards).length)}</p>
      {owned.map((s) => (
        <CardLine key={s} series={Number(s)} index={index} t={t} extra={save.lb[s] ? <span className="shrink-0 text-[10px] tabular-nums text-white/60">{t.lb(save.lb[s])}</span> : null} />
      ))}
    </GameDialog>
  );
}
