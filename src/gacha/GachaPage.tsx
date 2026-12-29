import { Component, createContext, lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, ChevronLeft, ChevronRight, Filter, Menu, Search, Volume2, VolumeX, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { HEADER_OUTER_PX, useSiteNav } from "../home/HomeNav";
import { MemberBadge } from "../components/MemberBadge";
import { GAME_GRADIENT, Popup, RadioRow, SectionLabel } from "../components/GamePopup";
import { formatD, jstDay, monthOfDay } from "../calendar/model";
import { jstDate } from "../live/format";
import {
  bannerArt, cardArt, homeBgmNow, loadGachaDetail, loadGachaIndex, loadSelectTickets, MEMBER_ORDER, ticketBanner, type GachaBanner, type GachaDetail,
  type GachaIndex, type GachaPrize, type LimitedType, type SelectTicket,
} from "./catalog";
import {
  EMPTY, filterAndSort, fromUrl, isFiltering, LIMITED, LIST_KINDS, popupFiltering, searchText, toSearch, TOPS, type ListState, type MemberWant, type Tri,
} from "./listState";
import { useEscape } from "./escape";
import { cryptoInt, drawPurchase } from "./rng";

/** the rarities UR-or-better mode guarantees */
const URISH_R = new Set(["UR", "BR", "LR"]);
import { bannerFromPath, sharePath } from "./share";
import { launchersOnThisDay, useLaunchers } from "./onThisDay";
import { addItems, applyExchange, applyPetalExchange, applyPull, applySelectTicket, emptySave, HISTORY_MAX, loadSave, pointsOf, onSaveChangedElsewhere, receivePrize, storageWorks, storeSave, type GachaSave, type HistoryEntry, type PulledCard } from "./state";
import { storeLang, STRINGS, type Lang, type Strings } from "./strings";
import { GameResult } from "./GameResult";
import { ExchangeList } from "./GameExchange";
import { PrizeList, PrizeReceived } from "./GamePrize";
import { SelectTicketShop } from "./GameSelectTicket";
import { PetalShop, ShopList } from "./GamePetalExchange";
import { GameMenu, type MenuEntry } from "./GameMenu";
import { ShopButton, TicketDescription } from "./GameTicketEntry";
import { PullConfirm } from "./GameConfirm";
import { PhoneTop } from "./PhoneTop";
import { bgmPath, gachaSound, startBgm, useBgmLoading, useSoundOn } from "./sound";
import { topMedia } from "./movieVariant";
import { LoadingHub, NOW_LOADING, useLoadingTask } from "./loading";
import { notePull, trackMedia } from "./telemetry";
import { prefetchAnimation, prefetchPack } from "./anim/assets";

// the pull animation (three.js), loaded at the first pull
const GachaAnimation = lazy(() => import("./anim/GachaAnimation").then((m) => ({ default: m.GachaAnimation })));
// the collection, only when the browser won't keep the save (else collection.html is its own page); beta only (the
// live site's first release has the card view instead, the user 2026-12-21), so the site's build leaves it out
const CollectionPage = __BETA__ ? lazy(() => import("./CollectionPage")) : null;
import { CardHoverLayer, CardViewer, cardHover } from "./CardViewer";
import { HeaderPill, PointsRoot, SelectButton, SwipeButton, TimePill, TopButton, type SelectButtonProps } from "./GameTop";
import { setUiLang, useUiLang } from "../i18n/lang";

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
/** dev builds only: ?force=<series> makes a pull's last card that one (to check an animation); read before the page
 * rewrites its address */
const FORCE = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get("force")) || 0 : 0;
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
  | { kind: "result"; button: PullButton; cards: PulledCard[]; reached: number | null; points: [number, number] | null }
  | { kind: "anim"; button: PullButton; cards: PulledCard[]; reached: number | null; points: [number, number] | null; ownedBefore: Set<number> }
  | { kind: "rates" }
  | { kind: "history" }
  | { kind: "exchange" }
  /** the prize list, and the prize just received over it */
  | { kind: "prizes"; received?: GachaPrize }
  | { kind: "exchanging"; card: PulledCard; ownedBefore: Set<number> }
  | { kind: "exchanged"; card: PulledCard }
  | { kind: "collection" }
  | { kind: "menu" }
  // the shop list and the petal coin exchange (GamePetalExchange.tsx)
  | { kind: "shops" }
  | { kind: "petal" }
  // the select-ticket exchange (GameSelectTicket.tsx), with the simulator's own ticket list over it (`get`)
  | { kind: "select"; fromShops?: true }
  /** a select ticket's 説明 (its entry on the top screen) */
  | { kind: "ticketDesc" }
  | { kind: "selectExchanging"; card: PulledCard; ownedBefore: Set<number>; fromShops?: true };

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
  const [selected, setSelected] = useState<number | null>(bannerFromPath(location.pathname) ?? initial.g);
  // from the front page's Gacha link (gacha.html?today=1): this day's latest gacha on screen and the list at its This day
  // section, until a banner is picked
  const pinToday = useRef(new URLSearchParams(location.search).has("today"));
  const launchers = useLaunchers();
  // the site's UI language, kept in step with Settings and the other pages (src/i18n/lang.ts)
  const lang: Lang = useUiLang();
  const setLang = setUiLang;
  const t = STRINGS[lang];
  // arriving at This day, a wide screen's strip shows it, for this visit: the saved choice is the handle's
  const [stripOpen, setStripOpen] = useState(() => pinToday.current || loadStripOpen());
  const stripChosen = useRef(!pinToday.current);
  // a phone's banner list: a drawer over the game's top screen, opened from its header
  const [listOpen, setListOpen] = useState(false);
  const [searching, setSearching] = useState(!!initial.state.q);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // UR-or-better mode (the simulator's own): saved on the device
  const [guarantee, setGuaranteeState] = useState(() => {
    try {
      return localStorage.getItem("gacha:guarantee") === "1";
    } catch {
      return false;
    }
  });
  const setGuarantee = (on: boolean) => {
    setGuaranteeState(on);
    try {
      localStorage.setItem("gacha:guarantee", on ? "1" : "0");
    } catch {
      // private mode: for this page only
    }
  };
  const [save, setSave] = useState<GachaSave>(loadSave);
  // whether this browser keeps the save: else the collection opens over this page (it holds the only copy)
  const [storage] = useState(storageWorks);
  const [detail, setDetail] = useState<GachaDetail | null>(null);
  // a card opened big (CardViewer), over whatever is on screen
  const [viewCard, setViewCard] = useState<number | null>(null);
  const titles = useMemo(() => new Map(index?.banners.map((b) => [b.id, b.title]) ?? []), [index]);
  const nav = useSiteNav("gacha");
  const rootRef = useRef<HTMLDivElement>(null);
  const win = useViewport();
  const [stageSize, setStageSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const sync = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) setStageSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [nav.wide, error]);
  const view = stageSize ?? { w: win.w, h: Math.max(1, win.h - (nav.wide ? HEADER_OUTER_PX : 0)) };
  // wider than 4:5: the top screen is the game's portrait frame; with room for it beside the frame, the info panel too
  const wide = view.w / view.h >= 0.8;
  const stripPx = stripOpen ? Math.min(272, Math.max(124, view.w * 0.32)) : 0;
  const panel = wide && view.w - stripPx - view.h * FRAME_ASPECT >= 300 + 64;

  useEffect(() => {
    setError(null);
    loadGachaIndex().then(setIndex, (e) => setError(String(e)));
  }, [attempt]);
  // the select tickets: loaded when something needs them (the menu, the history, the exchange), so a shared link that
  // only looks at a banner doesn't fetch them; a failed load is tried again the next time
  const [tickets, setTickets] = useState<SelectTicket[] | null>(null);
  const [ticketTry, setTicketTry] = useState(0);
  const wantTickets = dialog?.kind === "menu" || dialog?.kind === "history" || dialog?.kind === "select";
  useEffect(() => {
    if (!wantTickets || tickets) return;
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    loadSelectTickets().then(
      (f) => live && setTickets(f.tickets),
      () => {
        if (live) retry = setTimeout(() => setTicketTry((n) => n + 1), 3000);
      },
    );
    return () => {
      live = false;
      clearTimeout(retry);
    };
  }, [wantTickets, tickets, ticketTry]);
  // a save that received a prize before prizes kept their items (PR #294): its tickets, once
  useEffect(() => {
    if (!tickets || save.prizeItems) return;
    const owed: [number, number][] = tickets.flatMap((tk) => (tk.from ?? []).filter((src) => src.p && src.p in save.prizes).map((): [number, number] => [tk.item, 1]));
    setSave((s) => ({ ...addItems(s, owed), prizeItems: 1 }));
  }, [tickets, save.prizeItems, save.prizes]);
  // a save read back from storage isn't written again (it's what's there, and writing it a render later could put it
  // over a newer one from the other tab)
  const reloaded = useRef<GachaSave | null>(null);
  useEffect(() => {
    if (save !== reloaded.current) storeSave(save);
  }, [save]);
  // another tab pulling: this page's copy follows, or its next store would put the other's pulls back
  useEffect(
    () =>
      storage
        ? onSaveChangedElsewhere((s) => {
            reloaded.current = s;
            setSave(s);
          })
        : undefined,
    [storage],
  );
  useEffect(() => {
    if (!stripChosen.current) return;
    try {
      localStorage.setItem(STRIP_KEY, stripOpen ? "open" : "closed");
    } catch {
      // storage blocked: it lasts for this page
    }
  }, [stripOpen]);

  // the gachas and the select tickets' entries (GachaSceneController.SetGachaInfoList: InfoType 0 and 1), one list
  const entries = useMemo(() => (index ? [...index.banners, ...(index.tickets ?? []).map(ticketBanner)] : []), [index]);
  const haystacks = useMemo(() => new Map(index ? entries.map((b) => [b.id, searchText(b, index)]) : []), [index, entries]);
  const shown = useMemo(() => filterAndSort(entries, state, haystacks), [entries, state, haystacks]);
  // the gachas the game's home button showed at this moment in earlier years (onThisDay.ts), the list's This day section
  const today = useMemo(
    () =>
      launchers
        ? launchersOnThisDay(launchers, new Date()).flatMap(({ year, row }) => {
            const b = entries.find((e) => e.id === row[4]);
            return b ? [{ year, banner: b }] : [];
          })
        : [],
    [launchers, entries],
  );
  // arriving from the front page's Gacha link: the latest of them on screen; with none (or no launchers), the list as usual
  const todayFirst = today[0]?.banner.id;
  useEffect(() => {
    if (!pinToday.current || launchers === undefined || !index) return;
    if (todayFirst === undefined) pinToday.current = false;
    else setSelected(todayFirst);
  }, [todayFirst, launchers, index]);
  // a banner picked by hand (the list, a step, the carousel): the list follows it from then on
  const pick = useCallback((id: number) => {
    pinToday.current = false;
    setSelected(id);
  }, []);
  // the banner on screen: the one picked, else the list's first (it stays on screen when a filter hides it in the list)
  const banner = useMemo(() => {
    if (!index) return null;
    return entries.find((b) => b.id === selected) ?? shown[0] ?? index.banners[0];
  }, [index, entries, selected, shown]);

  useEffect(() => {
    if (!banner) return;
    setDetail(null);
    // a select ticket's entry has no rates or prices
    if (banner.select) return;
    let live = true;
    loadGachaDetail(banner.id).then((d) => live && setDetail(d), () => {});
    return () => {
      live = false;
    };
  }, [banner]);

  // the address follows (replaced, not pushed: Back leaves the page rather than stepping through banners), the banner
  // as its own page, gacha/<id>.html, whose link preview shows it
  useEffect(() => {
    // a select ticket's entry has no page of its own (the share pages are the gachas'): gacha.html?g=<id>
    const url = banner?.select
      ? `${sharePath(import.meta.env.BASE_URL, null)}${toSearch(state, banner.id)}${location.hash}`
      : `${sharePath(import.meta.env.BASE_URL, banner?.id ?? selected)}${toSearch(state, null)}${location.hash}`;
    if (url !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(history.state, "", url);
  }, [state, banner, selected]);

  const toggleLang = useCallback(() => {
    const next: Lang = lang === "ja" ? "en" : "ja";
    storeLang(next);
    setLang(next);
  }, [lang]);

  // on a wide screen the popups centre on the game's frame, not the window: its centre as --gacha-popup-x on the page
  // (GameDialog and the exchange's popups shift by it); the strip's slide moves the frame, so it's measured again after
  const frameRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      const f = frameRef.current?.getBoundingClientRect();
      if (wide && f) root.style.setProperty("--gacha-popup-x", `${f.left + f.width / 2}px`);
      else root.style.removeProperty("--gacha-popup-x");
    };
    measure();
    const id = setTimeout(measure, 350);
    return () => clearTimeout(id);
  });

  // which way the last prev / next went (the frame slides the next banner in from that side), 0 for a pick from the list
  const slide = useRef(0);
  // the strip keeps the banner on screen in view: a step glides it to the middle, anything else jumps there if it's off
  const stripRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // the list alone (scrollIntoView would scroll the page's fixed frame too)
    const list = stripRef.current;
    // (not returned: scrollTo may return a promise, which React would take for a cleanup)
    if (list && pinToday.current) {
      list.scrollTo({ top: 0 });
      return;
    }
    // its rows: in This day and in the list (the list's for a step's glide; none moves while either is in view)
    const els = list ? [...list.querySelectorAll<HTMLElement>(`[data-g="${banner?.id}"]`)] : [];
    const el = els[els.length - 1];
    if (!list || !el) return;
    // a This day row's top is its badge's, which stands above the button by the row's top margin
    const topOf = (e: HTMLElement) => e.offsetTop - list.offsetTop - parseFloat(getComputedStyle(e).marginTop);
    const inView = (e: HTMLElement) => topOf(e) >= list.scrollTop && topOf(e) + e.offsetHeight <= list.scrollTop + list.clientHeight;
    const middle = topOf(el) - (list.clientHeight - el.offsetHeight) / 2;
    if (slide.current) list.scrollTo({ top: middle, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    else if (!els.some(inView)) list.scrollTo({ top: middle });
  }, [banner, stripOpen, shown, listOpen]);
  // the slide is for the step that set it
  useEffect(() => {
    const id = setTimeout(() => (slide.current = 0), 400);
    return () => clearTimeout(id);
  }, [banner]);

  // GachaTopUI.OnButtonPrevBanner / OnButtonNextBanner, over the strip's order
  const step = useCallback(
    (d: number) => {
      if (!banner || !shown.length) return;
      const i = shown.findIndex((b) => b.id === banner.id);
      const next = shown[(i < 0 ? 0 : i + d + shown.length) % shown.length];
      slide.current = d;
      pick(next.id);
    },
    [banner, shown, pick],
  );

  // Escape closes the dialog (a ticket's card reveal goes back to the exchange), below every popup over it (escape.ts)
  useEscape(() => setDialog((d) => (d?.kind === "selectExchanging" ? { kind: "select", fromShops: d.fromShops } : null)), !!dialog, { base: true });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      // a card viewer on top takes the arrows; a dialog's Escape is below (useEscape)
      if (viewCard || dialog) return;
      if (e.key === "ArrowUp" || e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowDown" || e.key === "ArrowRight") step(1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog, step, viewCard]);

  const pull = useCallback(
    (button: PullButton) => {
      if (!index || !banner || !detail) return;
      const before = pointsOf(save, banner);
      let drawn = drawPurchase(detail, button.count, banner.price.gift, cryptoInt, guarantee ? (s) => URISH_R.has(index.cards[s]?.r) : undefined);
      if (FORCE && index.cards[FORCE]) drawn = drawn.map((d, i) => (i === drawn.length - 1 ? { ...d, series: FORCE } : d));
      const r = applyPull(save, index, banner, detail, drawn, button.cost);
      setSave(r.save);
      // GachaResultNewUI.CheckExchangePointMax: the "reached" popup when the points cross the next multiple of
      // ExchangePointNoticeNum
      const notice = banner.exchange?.[1] ?? 0;
      const after = pointsOf(r.save, banner);
      const reached = notice > 0 && after >= (Math.floor(before / notice) + 1) * notice ? Math.floor(after / notice) * notice : null;
      // the pull animation first (three.js loads then), then the result
      const ownedBefore = new Set(Object.keys(save.owned).map(Number));
      notePull(r.cards.length);
      setDialog({ kind: "anim", button, cards: r.cards, reached, points: banner.exchange ? [before, after] : null, ownedBefore });
    },
    [index, banner, detail, save, guarantee],
  );

  // the pull animation's shared files once the page is up; the banner's pack when its confirm opens (anim/assets.ts)
  useEffect(() => {
    if (index) prefetchAnimation();
  }, [index]);
  const confirmBanner = dialog?.kind === "confirm" ? banner?.id : undefined;
  useEffect(() => {
    if (confirmBanner) prefetchPack(confirmBanner);
  }, [confirmBanner]);
  // a banner's own pull BGM once it's on screen, as prefetchAnimation fetches the default (1–2.8 MB: by the confirm it
  // would still be loading on a phone)
  const bannerBgm = banner?.startBgm;
  useEffect(() => {
    if (bannerBgm && gachaSound.on) gachaSound.preload([bgmPath(startBgm(bannerBgm))]);
  }, [bannerBgm]);

  // BgmPlayManager: the top screen's BGM, the result's, and during the animation its own (GachaAnimation). Browsers
  // start sound only from a tap, so it begins with the first one (gachaSound.unlock).
  const bgmRef = useRef("bgm_gacha_home_0001");
  useEffect(() => {
    const k = dialog?.kind;
    if (k === "anim" || k === "exchanging" || k === "selectExchanging") return;
    if (k === "result" || k === "exchanged") bgmRef.current = "bgm_gacha_result_0001";
    // the exchange list is the top screen's, even from the result's reached popup (OnGoTopToExchange: SetPhase(Top))
    else if (!k || k === "exchange") bgmRef.current = "bgm_gacha_home_0001";
    // the select-ticket exchange: the shop's, which is the home screen's (BgmPlayManager.PlaySceneChange → PlayHome:
    // the homebgms row of the time, day or night); its reveal plays the card's own, then back to it
    else if (k === "select" || k === "shops" || k === "petal") bgmRef.current = homeBgmNow(index?.homeBgm) ?? "bgm_gacha_home_0001";
    // (the gacha's top BGM where a home BGM's file doesn't load, as PlayGachaStart falls back)
    gachaSound.playBgm(bgmRef.current, "bgm_gacha_home_0001");
  }, [dialog?.kind, index]);
  // the BGM from the start where the browser allows sound before a tap, else at the first tap, click or key anywhere
  // (sound.ts autoStart; this runs after the effect above has said which BGM is wanted)
  useEffect(() => gachaSound.autoStart(), []);

  // a change to the list (search, filters, order) lets it go from This day, as a pick does
  const setList = (next: ListState | ((s: ListState) => ListState)) => {
    pinToday.current = false;
    setState(next);
  };
  const update = (patch: Partial<ListState>) => setList((s) => ({ ...s, ...patch }));
  // a phone: the canvas scaled to the screen's width or its height. 1000 units across: the points row and its button
  // (600 + 371) are the widest thing (the game's 1080 canvas fits them beside its 150-unit padding)
  const phoneU = Math.min(view.w / 1000, view.h / 1920);
  const topProps: TopProps | null = banner
    ? {
        banner, detail, save, t, onStep: step,
        onButton: (button) => setDialog({ kind: "confirm", button }),
        onOpen: (kind) => setDialog({ kind } as Dialog),
      }
    : null;
  const listMembers = useMemo(() => MEMBER_ORDER.filter((m) => entries.some((b) => b.fm.includes(m))), [entries]);

  if (error) {
    return (
      <div className="flex min-h-dvh flex-col bg-ink text-fg">
        {nav.header}
        <div role="alert" className="flex flex-1 items-center justify-center p-6 font-jp text-sm text-fg">
          {t.loadError(error)}
          <button type="button" onClick={() => setAttempt((a) => a + 1)} className={`ml-2 underline underline-offset-4 ${FOCUS}`}>
            {t.retry}
          </button>
        </div>
        {nav.menu}
      </div>
    );
  }

  return (
    <OpenCard.Provider value={setViewCard}>
    <LoadingHub>
    <BgmLoading />
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-black text-fg" lang={lang}>
    {nav.header}
    <div ref={rootRef} className="relative min-h-0 flex-1 overflow-hidden bg-black" onPointerDown={() => gachaSound.unlock()}>
      {banner && wide && <Backdrop banner={banner} live />}
      {/* a phone: the game's own top screen (PhoneTop), the banner carousel and all; a wider screen: the strip of banners
          beside the game's portrait frame */}
      {banner && index && topProps && !wide && (
        <PhoneTop
          banners={shown.length ? shown : [banner]}
          banner={banner}
          detail={detail}
          save={save}
          t={t}
          u={view.h / 1920}
          buttons={buttonsOf(banner).map((b) => ({
            props: { kind: b.key, count: b.count, cost: b.cost, pop: banner.price.pops?.[b.key], paidButton: b.key === "paid" && !banner.price.single && !banner.price.multi ? banner.price.paidButton : undefined },
            cost: b.cost,
          }))}
          onSelect={pick}
          onButton={(i) => setDialog({ kind: "confirm", button: buttonsOf(banner)[i] })}
          onOpen={(kind) => setDialog({ kind } as Dialog)}
          onList={() => setListOpen(true)}
          listBadge={today.length > 0}
        />
      )}

      {/* the banner list, translucent down the left (Project SEKAI's left tab list) */}
      {!wide && listOpen && <div className="absolute inset-0 z-20 bg-black/50" onClick={() => setListOpen(false)} />}
      {(wide || listOpen) && (
      <aside
        aria-label={t.title}
        className={`absolute bottom-0 left-0 top-0 flex flex-col border-r border-white/10 backdrop-blur-[3px] transition-transform duration-300 ${
          wide ? `z-10 bg-[#0b0e14]/55 ${stripOpen ? "" : "-translate-x-full"}` : "z-30 bg-[#0b0e14]/90"
        }`}
        style={{
          width: wide ? STRIP_W : "min(86vw, 360px)",
          paddingTop: nav.wide ? undefined : "env(safe-area-inset-top)",
          paddingLeft: "env(safe-area-inset-left)",
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
      >
        <div className="flex shrink-0 items-center gap-0.5 px-1 pt-1">
          {nav.homeOrMenu({ size: 17, className: `h-9 w-9 rounded-md text-white/80 hover:bg-white/10 hover:text-white touch:h-10 touch:w-10 ${FOCUS}` })}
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
        {/* the members: tap for the banners featuring her; a swipe row on a touch screen, wrapped onto more lines for a
            mouse, which can't swipe (docs/ui.md, "A mouse can't swipe"; the chips are too small for EdgeArrows) */}
        <div className="mt-1 flex shrink-0 gap-1 overflow-x-auto px-1.5 pb-1 [scrollbar-width:none] [@media(hover:hover)_and_(pointer:fine)]:flex-wrap [@media(hover:hover)_and_(pointer:fine)]:overflow-visible">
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
            <button type="button" onClick={() => setList({ ...EMPTY, descending: state.descending })} className={`underline underline-offset-2 hover:text-white ${FOCUS}`}>
              {t.clear}
            </button>
          )}
        </div>
        <BannerList
          scrollRef={stripRef}
          banners={shown}
          today={today}
          selected={banner?.id ?? null}
          onSelect={(id) => {
            pick(id);
            setListOpen(false);
          }}
          t={t}
        />
      </aside>
      )}

      {/* the strip's handle */}
      {wide && <button
        type="button"
        onClick={() => {
          stripChosen.current = true;
          setStripOpen((o) => !o);
        }}
        aria-label={stripOpen ? t.hideList : t.showList}
        aria-expanded={stripOpen}
        title={stripOpen ? t.hideList : t.showList}
        className={`absolute top-1/2 z-10 flex h-16 w-5 -translate-y-1/2 items-center justify-center rounded-r-md border border-l-0 border-white/10 bg-[#0b0e14]/55 text-white/80 backdrop-blur-[3px] transition-[left] duration-300 hover:text-white ${FOCUS}`}
        style={{ left: stripOpen ? STRIP_W : "env(safe-area-inset-left)" }}
      >
        {stripOpen ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
      </button>}

      {banner && index && topProps && wide && (
        <div className="absolute inset-y-0 right-0 flex justify-center gap-[clamp(16px,3vw,48px)] px-4 transition-[left] duration-300" style={{ left: stripOpen ? STRIP_W : "0px" }}>
          {/* the game's portrait frame at the height of the screen, its parts in canvas units scaled by height (the gacha
              canvas's CanvasScaler: 1080 × 1920, match height) */}
          <div ref={frameRef} className="relative h-full shrink-0 overflow-hidden shadow-2xl" style={{ aspectRatio: String(FRAME_ASPECT), maxWidth: panel ? undefined : "100%" }}>
            {/* a step slides the next banner in from the side it came from */}
            <div
              key={banner.id}
              className={`absolute inset-0 ${slide.current > 0 ? "motion-safe:animate-[gachaSlideFromRight_320ms_ease-out_both]" : slide.current < 0 ? "motion-safe:animate-[gachaSlideFromLeft_320ms_ease-out_both]" : ""}`}
            >
              <TopBackground banner={banner} />
              <GameTopScreen {...topProps} u={Math.min(view.h / 1920, (view.w - stripPx - 32) / 1080)} />
            </div>
          </div>
          {panel && <InfoPanel banner={banner} index={index} t={t} onCard={setViewCard} />}
        </div>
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
            setList(dialog.draft);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "confirm" && banner && (
        <PullConfirm
          cost={dialog.button.cost}
          count={dialog.button.count}
          points={banner.exchange ? pointsOf(save, banner) : null}
          ready={!!detail}
          note={guarantee ? t.guaranteeMode : undefined}
          t={t}
          onCancel={() => setDialog(null)}
          onPull={() => detail && pull(dialog.button)}
        />
      )}
      {dialog?.kind === "anim" && banner && index && (
        <Suspense fallback={<AnimationLoading />}>
          <GachaAnimation
            bannerId={banner.id}
            cards={dialog.cards}
            index={index}
            ownedBefore={dialog.ownedBefore}
            t={t}
            onDone={() => setDialog({ kind: "result", button: dialog.button, cards: dialog.cards, reached: dialog.reached, points: dialog.points })}
          />
        </Suspense>
      )}
      {dialog?.kind === "result" && banner && index && (
        <GameResult
          cards={dialog.cards}
          index={index}
          t={t}
          points={dialog.points}
          reached={dialog.reached}
          retryLabel={dialog.button.count === 1 ? t.retry1 : t.retry10(dialog.button.count)}
          onRetry={() => setDialog({ kind: "confirm", button: dialog.button })}
          onTop={() => setDialog(null)}
          onExchange={() => setDialog({ kind: "exchange" })}
          onCard={setViewCard}
        />
      )}
      {dialog?.kind === "rates" && detail && index && <RatesDialog detail={detail} index={index} t={t} onClose={() => setDialog(null)} />}
      {dialog?.kind === "history" && index && <HistoryDialog save={save} index={index} tickets={tickets} t={t} onClose={() => setDialog(null)} />}
      {dialog?.kind === "exchange" && banner && detail && index && (
        <ExchangeList
          banner={banner}
          detail={detail}
          index={index}
          save={save}
          t={t}
          onClose={() => setDialog(null)}
          viewer={(p) => <CardViewer {...p} lang={lang} save={save} onSave={setSave} titles={titles} gachaHref={(g) => `?g=${g}`} />}
          onExchange={(entry) => {
            // GachaSceneController.ExchangeDirection: the popups close, the card's reveal plays alone
            // (PlayCardAnimation: no pack) and the result comes up with OK alone
            const r = applyExchange(save, index, banner, entry);
            if (r) {
              setSave(r.save);
              setDialog({ kind: "exchanging", card: r.card, ownedBefore: new Set(Object.keys(save.owned).map(Number)) });
            }
          }}
        />
      )}
      {dialog?.kind === "prizes" && banner && detail?.id === banner.id && detail.prizes && (
        <PrizeList
          banner={banner}
          prizes={detail.prizes}
          save={save}
          t={t}
          onClose={() => setDialog(null)}
          onReceive={(prize) => {
            const next = receivePrize(save, banner, prize);
            if (next) {
              setSave(next);
              setDialog({ kind: "prizes", received: prize });
            }
          }}
        />
      )}
      {dialog?.kind === "prizes" && dialog.received && <PrizeReceived prize={dialog.received} t={t} onClose={() => setDialog({ kind: "prizes" })} />}
      {dialog?.kind === "exchanging" && banner && index && (
        <Suspense fallback={<AnimationLoading />}>
          <GachaAnimation
            bannerId={banner.id}
            cards={[dialog.card]}
            index={index}
            ownedBefore={dialog.ownedBefore}
            t={t}
            cardOnly
            onDone={() => setDialog({ kind: "exchanged", card: dialog.card })}
          />
        </Suspense>
      )}
      {dialog?.kind === "exchanged" && index && (
        <GameResult cards={[dialog.card]} index={index} t={t} points={null} reached={null} onTop={() => setDialog(null)} onCard={setViewCard} />
      )}
      {/* the cards you have: the collection page (collection.html), as the game's カード一覧 */}
      {CollectionPage && dialog?.kind === "collection" &&
        (storage ? (
          <GoTo href={`${import.meta.env.BASE_URL}collection.html`} onGo={() => setDialog(null)} />
        ) : (
          // a browser that won't keep the save: collection.html couldn't see it, so the collection opens over this page
          // with the save this page holds
          // (a card's page is taller than the screen: it scrolls in here)
          <div
            data-collection-overlay
            className="absolute inset-0 z-40 overflow-y-auto overscroll-contain"
            onClickCapture={(e) => {
              // a card page's banner links (gacha.html?g=<id>): that banner on this page, not a new one without the save
              const a = (e.target as Element).closest("a[href]") as HTMLAnchorElement | null;
              const url = a && new URL(a.href);
              const g = url && url.pathname.endsWith("/gacha.html") ? Number(url.searchParams.get("g")) : 0;
              if (!g || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              pick(g);
              setDialog(null);
            }}
          >
            <OverlayBoundary onError={() => setDialog(null)}>
              <Suspense fallback={null}>
                <CollectionPage embedded={{ save, onSave: setSave, lang, onLang: toggleLang, onClose: () => setDialog(null) }} />
              </Suspense>
            </OverlayBoundary>
          </div>
        ))}
      {dialog?.kind === "select" && index && tickets && (
        <SelectTicketShop
          tickets={tickets}
          index={index}
          save={save}
          t={t}
          onClose={() => setDialog(null)}
          onBack={dialog.fromShops ? () => setDialog({ kind: "shops" }) : undefined}
          gachaTitle={(g) => titles.get(g) ?? String(g)}
          onTake={(tk) => setSave((s) => addItems(s, [[tk.item, 1]]))}
          viewer={(p) => <CardViewer {...p} lang={lang} save={save} onSave={setSave} titles={titles} gachaHref={(g) => `?g=${g}`} />}
          onExchange={(ticket, series) => {
            const r = applySelectTicket(save, index.cards[series], ticket, series);
            if (r) {
              setSave(r.save);
              setDialog({ kind: "selectExchanging", card: r.card, ownedBefore: new Set(Object.keys(save.owned).map(Number)), fromShops: dialog.fromShops });
            }
          }}
        />
      )}
      {dialog?.kind === "select" && !tickets && <TicketsLoading />}
      {dialog?.kind === "shops" && (
        <ShopList t={t} onOpen={(shop) => setDialog(shop === 3001 ? { kind: "petal" } : { kind: "select", fromShops: true })} onBack={() => setDialog({ kind: "menu" })} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "petal" && index && (
        <PetalShop
          index={index}
          save={save}
          t={t}
          onBack={() => setDialog({ kind: "shops" })}
          onClose={() => setDialog(null)}
          onExchange={(series, count) => setSave((s) => applyPetalExchange(s, index.cards[series], index.petalRates[index.cards[series].r], series, count) ?? s)}
        />
      )}
      {dialog?.kind === "ticketDesc" && banner?.select && <TicketDescription ticket={banner.select} t={t} onClose={() => setDialog(null)} />}
      {dialog?.kind === "selectExchanging" && banner && index && (
        // CardExchangAsync: the card's reveal alone (PlayCardAnimation), then both popups close: back to the tickets
        <Suspense fallback={<AnimationLoading />}>
          <GachaAnimation
            bannerId={banner.id}
            cards={[dialog.card]}
            index={index}
            ownedBefore={dialog.ownedBefore}
            t={t}
            cardOnly
            onDone={() => setDialog({ kind: "select", fromShops: dialog.fromShops })}
          />
        </Suspense>
      )}
      <CardHoverLayer lang={lang} />
      {viewCard && (
        <CardViewer
          series={viewCard}
          lang={lang}
          save={save}
          onSave={setSave}
          titles={titles}
          onClose={() => setViewCard(null)}
          gachaHref={(g) => `?g=${g}`}
        />
      )}
      {dialog?.kind === "menu" && <MenuDialog t={t} save={save} storage={storage} guarantee={guarantee} setGuarantee={setGuarantee} toggleLang={toggleLang}
        onOpen={(kind) => setDialog({ kind })}
        onReset={() => {
          if (confirm(t.resetConfirm)) {
            setSave(emptySave());
            setDialog(null);
          }
        }}
        onClose={() => setDialog(null)} />}

    </div>
    {nav.menu}
    </div>
    </LoadingHub>
    </OpenCard.Provider>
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

/**
 * The banners down the strip, newest first by default, with a divider at each school year. Above them, apart from the
 * list's search, filters and order, This day: the gachas the game's home button showed at this moment in earlier years,
 * under one heading, each with a red pill naming its year over its top-right corner: the game's home menu's badge
 * (ui_homemenu_batch_feslive's #ff7433 -> #fe5055, as the front page's MENU draws its "On this day" badge), drawn rather
 * than a sprite because the game's red text badges (ui_common_new_batch's NEW) have their words baked in.
 */
const BannerList = ({ banners, today, selected, onSelect, t, scrollRef }: {
  banners: GachaBanner[];
  today: { year: number; banner: GachaBanner }[];
  selected: number | null;
  onSelect: (id: number) => void;
  t: Strings;
  scrollRef: React.Ref<HTMLDivElement>;
}) => (
  <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-6 [scrollbar-width:thin]">
    {today.length > 0 && (
      <div className="mb-3 border-b border-white/10 pb-2">
        <StripHeading>{t.today}</StripHeading>
        {/* each row's top margin is its badge's room (the badge stands 8 px above it) */}
        <div className="flex flex-col pb-1">
          {today.map(({ year, banner: b }) => (
            <BannerRow key={year} b={b} on={b.id === selected} onSelect={onSelect} badge={t.thisDay(year)} data-g={b.id} />
          ))}
        </div>
      </div>
    )}
    {banners.length === 0 && <p className="px-1 py-6 text-center font-jp text-xs text-white/60">{t.empty}</p>}
    {banners.map((b, i) => (
      <div key={b.id}>
        {(i === 0 || banners[i - 1].term !== b.term) && <StripHeading sticky>{t.term(b.term)}</StripHeading>}
        <BannerRow b={b} on={b.id === selected} onSelect={onSelect} data-g={b.id} />
      </div>
    ))}
  </div>
);

const StripHeading = ({ sticky, children }: { sticky?: boolean; children: ReactNode }) => (
  <div className={`${sticky ? "sticky top-0 z-[1]" : ""} -mx-1.5 mb-1 mt-2 bg-gradient-to-r from-[#0b0e14]/90 to-transparent px-2 py-0.5 font-jp text-[10px] font-bold tracking-wide text-white/80 first:mt-0`}>
    {children}
  </div>
);

function BannerRow({ b, on, onSelect, badge, "data-g": dataG }: { b: GachaBanner; on: boolean; onSelect: (id: number) => void; badge?: string; "data-g"?: number }) {
  return (
    <button
      type="button"
      data-g={dataG}
      onClick={() => onSelect(b.id)}
      aria-current={on ? "true" : undefined}
      title={b.title}
      className={`relative ${badge ? "mt-3 [container-type:inline-size]" : "mb-1.5"} block w-full rounded-[4px] transition duration-150 ${FOCUS} ${on ? "scale-[1.02] opacity-100" : "opacity-75 hover:opacity-100"}`}
    >
      {/* the game's banner (image_gacha_banner_<id>, 480×168), its frame drawn in */}
      <img src={assetUrl(bannerArt(b.id, !!b.select))} alt={b.title} loading="lazy" decoding="async" className="block w-full" style={{ aspectRatio: "480 / 168" }} />
      {/* half over the banner's top edge, so it covers little of its art; in the button's name after the title. The type
          shrinks with a narrow strip's banner (down to 8 px), and past that the words are cut, never the banner's width */}
      {badge && (
        <span className="pointer-events-none absolute -top-2 right-1 z-[2] block h-4 max-w-[calc(100%-0.5rem)] overflow-hidden text-ellipsis whitespace-nowrap rounded-full bg-gradient-to-r from-[#ff7433] to-[#fe5055] px-1.5 font-sans text-[clamp(8px,4.2cqw,10px)] font-medium leading-4 text-white shadow-[0_1px_2px_rgba(0,0,0,0.35)]">
          {badge}
        </span>
      )}
      {on && <span aria-hidden className={`pointer-events-none absolute -inset-[2px] rounded-[6px] ring-2 ring-white/90 shadow-[0_0_12px_rgba(157,184,255,0.8)]`} />}
    </button>
  );
}

/** While the pull animation's code arrives: the white it loads behind, and the pill. */
/** The select-ticket exchange waiting for its data: the loading pill over the screen as it was. */
function TicketsLoading() {
  useLoadingTask("tickets", true, null, NOW_LOADING);
  return null;
}

function AnimationLoading() {
  useLoadingTask("pull-code", true, null, NOW_LOADING);
  return <div className="absolute inset-0 z-30 bg-white" />;
}

/** The BGM the screen wants while it's still downloading, so its music doesn't start out of nowhere. */
function BgmLoading() {
  const p = useBgmLoading();
  useLoadingTask("bgm", p !== -1, p, "BGM");
  return null;
}

/** Behind everything: the top screen's own picture blurred (what shows around the portrait frame on a wide screen). */
function Backdrop({ banner, live }: { banner: GachaBanner; live: boolean }) {
  const media = topMedia(banner);
  const src = assetUrl(media.url);
  const cls = "absolute inset-0 h-full w-full scale-125 object-cover opacity-70 blur-3xl";
  return (
    <div aria-hidden className="absolute inset-0">
      <img src={assetUrl(bannerArt(banner.id, !!banner.select))} alt="" className={cls} />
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
  useLoadingTask("top", ready !== src, null, NOW_LOADING);
  // the load reports: a movie or still that failed, or that a banner switch left before it showed (telemetry.ts)
  const track = useMemo(() => trackMedia(src), [src]);
  useEffect(() => () => track.leave(), [track]);
  const cls = `absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${ready === src ? "opacity-100" : "opacity-0"}`;
  return media.kind === "movie" ? (
    <video key={src} src={src} muted autoPlay loop playsInline preload="auto" onCanPlay={() => (track.shown(), setReady(src))} onError={track.failed} className={cls} />
  ) : (
    <img key={src} src={src} alt="" onLoad={() => (track.shown(), setReady(src))} onError={track.failed} className={cls} />
  );
}

interface TopProps {
  banner: GachaBanner;
  detail: GachaDetail | null;
  save: GachaSave;
  t: Strings;
  onButton: (b: PullButton) => void;
  onOpen: (kind: "rates" | "history" | "exchange" | "prizes" | "menu" | "select" | "ticketDesc") => void;
  onStep: (d: number) => void;
}

/**
 * GachaTopUI over the background, in the game's canvas units (GameTop.tsx): the header's SIsCa pill and the menu at
 * the top, ガチャ詳細 / ガチャ履歴 top right and the time pill top left, prev / next at the sides, and at the bottom the
 * points row and the select buttons with their pops. (A phone has its own, PhoneTop.tsx.)
 */
function GameTopScreen({ banner, detail, save, t, onButton, onOpen, onStep, u }: TopProps & { u: number }) {
  const p = banner.price;
  const pull = buttonsOf(banner);
  const soundOn = useSoundOn();
  const buttons: SelectButtonProps[] = pull.map((b) => ({
    kind: b.key,
    count: b.count,
    cost: b.cost,
    pop: p.pops?.[b.key],
    paidButton: b.key === "paid" && !p.single && !p.multi ? p.paidButton : undefined,
  }));
  return (
    <div className="pointer-events-none absolute inset-0">
      {/* the header row (GachaHeader, 100 high): what you've spent (the game shows what you have) and the menu */}
      {/* sized for u ≥ 0.36; a shorter frame (a phone on its side) scales the whole row down with it */}
      <div
        className="pointer-events-auto absolute flex origin-top-right items-center justify-end gap-2"
        style={{ top: `calc(env(safe-area-inset-top) + ${30 * u}px)`, right: 30 * u, transform: u < 0.36 ? `scale(${u / 0.36})` : undefined }}
      >
        <HeaderPill u={Math.max(u, 0.36)} label={t.spentShort} value={save.sisca} onClick={() => onOpen("menu")} />
        <button type="button" onClick={() => gachaSound.setOn(!soundOn)} className={ROUND} aria-label={soundOn ? t.soundOff : t.soundOn} aria-pressed={!soundOn} title={soundOn ? t.soundOff : t.soundOn}>
          {soundOn ? <Volume2 size={18} /> : <VolumeX size={18} />}
        </button>
        <button type="button" onClick={() => onOpen("menu")} className={ROUND} aria-label={t.menu} title={t.menu}>
          <Menu size={18} />
        </button>
      </div>
      {/* Body/Top: ガチャ詳細 and ガチャ履歴 (top right), or a select ticket's 説明 alone (ButtonGachaDescription, 216 wide;
          SetGachaInfoUI); the time pill (30, −39 from the top left), which a ticket doesn't fill (SetGachaTimeText
          0x4BDA2B4 returns at once for InfoType 1), so it isn't drawn */}
      <div className="pointer-events-auto absolute flex flex-col items-end" style={{ top: `calc(env(safe-area-inset-top) + ${160 * u}px)`, right: 30 * u, gap: 14 * u }}>
        <div className="flex" style={{ gap: 4 * u }}>
          {banner.select ? (
            <TopButton u={u} w={216} kind="description" onClick={() => onOpen("ticketDesc")}>{t.ticketDesc}</TopButton>
          ) : (
            <>
              <TopButton u={u} kind="ratio" onClick={() => onOpen("rates")} disabled={!detail}>{t.ratesGame}</TopButton>
              <TopButton u={u} kind="history" onClick={() => onOpen("history")}>{t.history}</TopButton>
            </>
          )}
        </div>
      </div>
      {!banner.select && (
        <div className="absolute" style={{ top: `calc(env(safe-area-inset-top) + ${169 * u}px)`, left: 30 * u }}>
          <TimePill u={u} banner={banner} t={t} />
        </div>
      )}
      <div className="absolute inset-x-0 top-1/2 flex -translate-y-1/2 justify-between">
        <span className="pointer-events-auto"><SwipeButton u={u} dir="left" onClick={() => onStep(-1)} label={t.prev} /></span>
        <span className="pointer-events-auto"><SwipeButton u={u} dir="right" onClick={() => onStep(1)} label={t.next} /></span>
      </div>
      {/* Body/Bottom: PointsRoot over the select buttons (GroupNormalGachaButtons, 880 wide) */}
      <div className="absolute inset-x-0 flex flex-col items-center" style={{ bottom: `calc(env(safe-area-inset-bottom) + ${30 * u}px)`, gap: 16 * u }}>
        {(banner.exchange || banner.prize) && (
          <div className="pointer-events-auto">
            <PointsRoot u={u} banner={banner} detail={detail} save={save} t={t} onOpen={onOpen} />
          </div>
        )}
        <div className="pointer-events-auto flex justify-center">
          {banner.select ? (
            // GroupSelectGachaSalesPeriodButtons in place of the pull buttons (GameTicketEntry.tsx)
            <ShopButton u={u} t={t} onClick={() => onOpen("select")} />
          ) : (
            buttons.map((b, i) => <SelectButton key={b.kind} u={u} b={b} t={t} disabled={!detail} onClick={() => onButton(pull[i])} />)
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * On a wide screen, beside the portrait frame: the banner (image_gacha_banner), its name and period, and the featured
 * cards in their image_card_middle_vertical art (what the game's top and pickup screens show of them;
 * PickUpCardSeriesId_1..6, in the game's order).
 */
function InfoPanel({ index, banner, t, onCard }: { index: GachaIndex; banner: GachaBanner; t: Strings; onCard: (series: number) => void }) {
  return (
    <div className="flex h-full w-[clamp(300px,26vw,420px)] shrink-0 flex-col justify-center gap-4 overflow-y-auto py-6 [scrollbar-width:none]">
      <img src={assetUrl(bannerArt(banner.id, !!banner.select))} alt="" className="w-full drop-shadow-xl" style={{ aspectRatio: "480 / 168" }} />
      <div>
        <h2 className="font-jp text-lg font-bold leading-snug text-white drop-shadow">{banner.title}</h2>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 font-jp text-xs text-white/75">
          <span className="font-mono tabular-nums">{period(banner, t)}</span>
          {banner.guaranteed && <span>{t.guaranteedNote(banner.guaranteed)}</span>}
          {__BETA__ && banner.start && !banner.select && (
            // the calendar page at the day it opened (beta only, as the calendar is) (Japan time; it lists the gachas, not the select tickets)
            <a href={`${import.meta.env.BASE_URL}calendar.html?d=${formatD(monthOfDay(jstDay(banner.start)), jstDay(banner.start))}`} className="underline decoration-white/40 underline-offset-2 hover:decoration-white">
              {/* (not in strings.ts, which the gacha's other work edits: the calendar is English only) */}
              {t === STRINGS.ja ? "カレンダー" : "On the calendar"}
            </a>
          )}
        </div>
      </div>
      {banner.featured.length > 0 && (
        <ul className="grid grid-cols-3 gap-2">
          {banner.featured.map((s) => {
            const card = index.cards[s];
            return (
              <li key={s} className="min-w-0">
                <button type="button" onClick={() => onCard(s)} {...cardHover(s)} className={`group block w-full text-left ${FOCUS}`}>
                <div className="relative overflow-hidden rounded-md bg-black/30 shadow-lg ring-1 ring-white/15 transition group-hover:ring-white/50" style={{ aspectRatio: "512 / 704" }}>
                  <img src={assetUrl(cardArt(s))} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                  <span className={`absolute left-1 top-1 rounded-sm bg-black/60 px-1 text-[10px] font-bold ${RARITY_TEXT[card.r] ?? "text-white"}`}>{card.r}</span>
                </div>
                <div className="mt-1 truncate font-jp text-[11px] text-white/90" title={card.name}>{card.name}</div>
                <div className="truncate font-jp text-[10px] text-white/55">{card.m.map((m) => t.memberName(m, index.members[m] ?? "")).join("・")}</div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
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

/** The menu (GameMenu.tsx, the game's MENU): the site's entries in the game's look. */
function MenuDialog({ t, save, storage, guarantee, setGuarantee, toggleLang, onOpen, onReset, onClose }: {
  t: Strings;
  /** this browser keeps the save (storageWorks) */
  storage: boolean;
  save: GachaSave;
  guarantee: boolean;
  setGuarantee: (on: boolean) => void;
  toggleLang: () => void;
  onOpen: (kind: "history" | "shops" | "collection") => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const soundOn = useSoundOn();
  const entries: MenuEntry[] = [
    // the game's コレクション: on the beta the cards you have (collection.html; where the browser won't keep the save, the
    // page's own copy over it: GachaPage's "collection" dialog); on the live site the card view (cards.html), the
    // collection being beta only for now (the user, 2026-12-21)
    !__BETA__
      ? { key: "collection", name: t.cardView, icon: "ui_homemenu_collection", href: `${import.meta.env.BASE_URL}cards.html` }
      : storage
        ? { key: "collection", name: t.collection, icon: "ui_homemenu_collection", href: `${import.meta.env.BASE_URL}collection.html` }
        : { key: "collection", name: t.collection, icon: "ui_homemenu_collection", onClick: () => onOpen("collection") },
    // the game's ショップ: its list of shops (the select-ticket and petal coin exchanges)
    { key: "shop", name: t.shopList, icon: "ui_homemenu_shopicon", onClick: () => onOpen("shops") },
    { key: "history", name: t.history, mini: "ui_homemenu_etcicon_mini", label: t.history, onClick: () => onOpen("history") },
    { key: "sound", name: t.menuSound, mini: "ui_homemenu_soundsettingicon_mini", label: t.menuSound, state: soundOn, onClick: () => gachaSound.setOn(!soundOn) },
    { key: "guarantee", name: `${t.guaranteeMode}: ${t.guaranteeNote}`, mini: "ui_homemenu_settingicon_mini", label: t.menuGuarantee, state: guarantee, onClick: () => setGuarantee(!guarantee) },
    { key: "lang", name: t.switchLang, label: t.switchLang, onClick: toggleLang },
    { key: "reset", name: t.resetSave, label: t.resetSave, danger: true, onClick: onReset },
  ];
  return (
    <GameMenu
      t={t}
      stats={[
        { label: t.spent, value: save.sisca.toLocaleString() },
        { label: t.petal, value: save.petal.toLocaleString() },
      ]}
      entries={entries}
      note={t.guaranteeNote}
      homeHref={import.meta.env.BASE_URL}
      onClose={onClose}
    />
  );
}

/** The embedded collection's chunk failing to load (a redeploy, the network) closes it rather than taking the page, and
 * the only copy of the save, down with it. */
class OverlayBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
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
        // centred on the game's frame where the page says where it is (--gacha-popup-x), else on the window
        style={{ transform: "translateX(calc(var(--gacha-popup-x, 50vw) - 50vw))" }}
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
      <RadioRow label={t.kind} value={draft.kind} onChange={(kind) => setDraft({ ...draft, kind })} options={LIST_KINDS.map((value) => ({ value, label: value ? t.kinds[value] : t.any }))} />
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

/** Opens a card in the viewer (the page's CardViewer), for the lists inside the dialogs. */
const OpenCard = createContext<(series: number) => void>(() => {});

function CardLine({ series, index, t, extra }: { series: number; index: GachaIndex; t: Strings; extra?: ReactNode }) {
  const card = index.cards[series];
  const open = useContext(OpenCard);
  return (
    <div className="flex items-center gap-2 py-1">
      <span className={`w-9 shrink-0 text-xs font-bold ${RARITY_TEXT[card.r] ?? "text-white/80"}`}>{card.r}</span>
      <span className="flex shrink-0 -space-x-1">
        {card.m.map((m) => (
          <MemberBadge key={m} characterId={m} size={18} decorative />
        ))}
      </span>
      <button type="button" onClick={() => open(series)} {...cardHover(series)} className={`min-w-0 flex-1 truncate text-left font-jp text-xs hover:underline ${FOCUS}`}>
        {card.name} <span className="text-white/55">{card.m.map((m) => t.memberName(m, index.members[m] ?? "")).join("・")}</span>
      </button>
      {extra}
    </div>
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
function HistoryDialog({ save, index, tickets, t, onClose }: { save: GachaSave; index: GachaIndex; tickets: SelectTicket[] | null; t: Strings; onClose: () => void }) {
  const titles = useMemo(() => new Map(index.banners.map((b) => [b.id, b.title])), [index]);
  const ticketNames = useMemo(() => new Map(tickets?.map((tk) => [tk.id, tk.name]) ?? []), [tickets]);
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
                <span className="truncate">{h.st ? t.selectHistory(ticketNames.get(h.st) ?? String(h.st)) : (titles.get(h.g) ?? h.g)}</span>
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

/** Opens another page of the site (a menu entry that leads off the gacha page), clearing the entry's dialog state first,
 * so the page Back returns to (from the back-forward cache) has no dialog open. */
function GoTo({ href, onGo }: { href: string; onGo: () => void }) {
  useEffect(() => {
    onGo();
    location.assign(href);
  }, [href, onGo]);
  return null;
}

