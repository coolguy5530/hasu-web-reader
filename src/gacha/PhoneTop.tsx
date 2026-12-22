import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { List, Menu, House, Volume2, VolumeX } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { bannerArt, type GachaBanner, type GachaDetail } from "./catalog";
import { topMedia } from "./movieVariant";
import { HeaderPill, PointsRoot, pointsRootHeight, SelectButton, TimePill, TopButton, type SelectButtonProps } from "./GameTop";
import { ShopButton } from "./GameTicketEntry";
import { gachaSound, useSoundOn } from "./sound";
import { NOW_LOADING, useLoadingTask } from "./loading";
import { trackMedia } from "./telemetry";
import type { GachaSave, HistoryEntry } from "./state";
import type { Strings } from "./strings";

/**
 * The gacha top screen on a phone, as the game draws it (GachaTopUI in the client's level4; rects from its prefab tree,
 * .inspect-tmp/gacha156/phase0/prefab_trees/GachaTopUI_layout_full.md): the canvas is 1080 × 1920 matched by height, so
 * `u` = screen height / 1920 and the canvas is as wide as the phone. From the top:
 *  - GachaHeader (100): ui_common_title_bg with 「ガチャ」, and the header pill (here what you've spent)
 *  - Body/Top: the time pill (30, −39) and ガチャ詳細 / ガチャ履歴 (top right)
 *  - the background: the banner's movie or still, 1440 × 2020, centred 70 lower (GachaTopBackground)
 *  - Body/Bottom (from 320 up): the select buttons (880 × 320 at 127) and the points row (centred at 55)
 *  - Footer (280 at 16): GachaBannerCarouselView over ui_common_carousel_base, the banners 576 × 202 a
 *    cellInterval of 0.37 apart (scrollOffset 0.5), each animated by its position p across the view
 *    (the GachaBannerCell clip: scale 0.8 → 1 → 0.8 and alpha 0.5 → 1 → 0.5, its anchor riding left to right with the
 *    pivot right to left), snapping in 0.3 s; prev / next (ui_gacha_main_swipe_left / right, 42 × 84 at ±30); the
 *    CommonCarouselIndicator's dots (16 × 16, 12 apart) at 20: the game's carousel held the handful of banners on at the
 *    time; this one holds every banner the list shows (215), too many for dots, so a scrubber stands there instead
 * Ours on top of the game's: home, the list (the site's banner list, search and filters) and the menu, in the header.
 */

const ui = (name: string) => assetUrl(`/assets/gacha/ui/${name}.webp`);
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-white";
const CELL_INTERVAL = 0.37;
const SCROLL_OFFSET = 0.5;

export interface PhoneTopProps {
  banners: GachaBanner[];
  banner: GachaBanner;
  detail: GachaDetail | null;
  save: GachaSave;
  t: Strings;
  u: number;
  buttons: { props: SelectButtonProps; cost: HistoryEntry["cost"] }[];
  onSelect: (id: number) => void;
  onButton: (i: number) => void;
  onOpen: (kind: "rates" | "history" | "exchange" | "prizes" | "menu" | "select" | "ticketDesc") => void;
  onList: () => void;
  /** the list has a This day section: the game's red badge on its button */
  listBadge?: boolean;
}

export function PhoneTop({ banners, banner, detail, save, t, u, buttons, onSelect, onButton, onOpen, onList, listBadge }: PhoneTopProps) {
  // the canvas's width in its units (matched by height: a phone narrower than 9:16 has less than the game's 1080)
  const canvasW = (typeof innerWidth === "number" ? innerWidth : 1080 * u) / u;
  const soundOn = useSoundOn();
  const media = topMedia(banner);
  const src = assetUrl(media.url);
  const [ready, setReady] = useState<string | null>(null);
  useLoadingTask("top", ready !== src, null, NOW_LOADING);
  const track = useMemo(() => trackMedia(src), [src]);
  useEffect(() => () => track.leave(), [track]);
  const bg = `absolute transition-opacity duration-500 ${ready === src ? "opacity-100" : "opacity-0"}`;
  const bgBox: CSSProperties = { left: "50%", top: `calc(50% + ${70 * u}px)`, width: 1440 * u, height: 2020 * u, transform: "translate(-50%, -50%)", objectFit: "cover" };
  return (
    // its own stacking context: the carousel's cells order themselves with z-index, under the list drawer
    <div className="absolute inset-0 isolate overflow-hidden bg-black">
      {/* GachaTopBackground: the movie (the featured cards' art in turn) or the still */}
      <img src={assetUrl(bannerArt(banner.id, !!banner.select))} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-2xl" />
      {media.kind === "movie" ? (
        <video key={src} src={src} muted autoPlay loop playsInline onCanPlay={() => (track.shown(), setReady(src))} onError={track.failed} className={bg} style={bgBox} />
      ) : (
        <img key={src} src={src} alt="" onLoad={() => (track.shown(), setReady(src))} onError={track.failed} className={bg} style={bgBox} />
      )}

      <div className="absolute inset-x-0 top-0" style={{ paddingTop: "env(safe-area-inset-top)" }}>
        {/* GachaHeader: the title bar (ui_common_title_bg, its right 200 sliced) */}
        <div
          className="relative flex items-center"
          style={{ height: 100 * u, borderStyle: "solid", borderWidth: `0 ${200 * u}px 0 0`, borderImage: `url("${ui("ui_common_title_bg")}") 0 200 0 0 fill / 0 ${200 * u}px 0 0 stretch` }}
        >
          <a href={import.meta.env.BASE_URL} aria-label="Home" title="Home" className={`flex items-center justify-center text-white ${FOCUS}`} style={{ width: 90 * u, height: 100 * u }}>
            <House size={Math.max(16, 40 * u)} />
          </a>
          <span className="font-jp text-white" style={{ fontSize: 42 * u, fontWeight: 500 }}>
            {t.title}
          </span>
        </div>
        {/* the header pill (the game's at −30 from the right), then ours: the banner list and the menu */}
        <div className="absolute flex items-center" style={{ right: 4, top: "env(safe-area-inset-top)", height: 100 * u, gap: 4 }}>
          <HeaderPill u={Math.max(u, 0.34)} label={t.spentShort} value={save.sisca} onClick={() => onOpen("menu")} />
          <button type="button" onClick={() => gachaSound.setOn(!soundOn)} aria-label={soundOn ? t.soundOff : t.soundOn} aria-pressed={!soundOn} title={soundOn ? t.soundOff : t.soundOn} className={`flex h-full items-center justify-center text-white ${FOCUS}`} style={{ width: Math.max(36, 70 * u) }}>
            {soundOn ? <Volume2 size={Math.max(18, 40 * u)} /> : <VolumeX size={Math.max(18, 40 * u)} />}
          </button>
          <button type="button" onClick={onList} aria-label={listBadge ? t.showListToday : t.showList} title={listBadge ? t.showListToday : t.showList} className={`relative flex h-full items-center justify-center text-white ${FOCUS}`} style={{ width: Math.max(36, 70 * u) }}>
            <List size={Math.max(18, 40 * u)} />
            {listBadge && <img src={ui("ui_common_badgeicone")} alt="" className="absolute" style={{ right: 2, top: "18%", width: Math.max(12, 26 * u), height: Math.max(12, 26 * u) }} />}
          </button>
          <button type="button" onClick={() => onOpen("menu")} aria-label={t.menu} title={t.menu} className={`flex h-full items-center justify-center text-white ${FOCUS}`} style={{ width: Math.max(36, 70 * u) }}>
            <Menu size={Math.max(18, 40 * u)} />
          </button>
        </div>

        {/* Body/Top: the time pill, ガチャ詳細 / ガチャ履歴 */}
        {/* a select ticket's entry: no time (SetGachaTimeText returns for InfoType 1) and 説明 alone (SetGachaInfoUI) */}
        {!banner.select && (
          <div className="absolute" style={{ left: 30 * u, top: `calc(env(safe-area-inset-top) + ${139 * u}px)` }}>
            {/* 495 wide in the game's 1080-unit canvas; a phone narrower than 9:16 has less room before the buttons */}
            <TimePill u={u} banner={banner} t={t} width={Math.min(495, canvasW - 30 - 464 - 20)} />
          </div>
        )}
        <div className="absolute flex" style={{ right: 30 * u, top: `calc(env(safe-area-inset-top) + ${130 * u}px)`, gap: 4 * u }}>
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

      <div className="absolute inset-x-0 bottom-0" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        <div className="relative" style={{ height: 1000 * u }}>
          {/* GroupNormalGachaButtons: 880 × 320, bottom at 447 */}
          <div className="absolute inset-x-0 flex justify-center" style={{ bottom: 447 * u }}>
            {banner.select ? (
              // GroupSelectGachaSalesPeriodButtons in place of the pull buttons (GameTicketEntry.tsx)
              <ShopButton u={u} t={t} onClick={() => onOpen("select")} />
            ) : (
              buttons.map((b, i) => <SelectButton key={b.props.kind} u={u} b={b.props} t={t} disabled={!detail} onClick={() => onButton(i)} />)
            )}
          </div>
          {/* PointsRoot: centred at 375 (320 + 55) with 150 of padding on the right, so the 600-wide row's centre is at
              (width − 150) / 2 and its button (371) is centred 150 past its right end. A canvas narrower than the game's
              1080 scales the pair down to fit */}
          {pointsRootHeight(banner) > 0 && (() => {
            // the rows and their buttons as PointsRow draws them: 600 + 371, the button overlapping by 2%; with both an
            // exchange and prizes, two rows (PointsRoot), still centred at 375
            const total = 600 + 371 - 19;
            const h = pointsRootHeight(banner);
            // between the pull buttons (bottom at 447) and the carousel (top at 296), 6 clear of each: two rows (170)
            // centred at 375, as the game has them, ran over both on a phone (1050318, 2026-12-20), so where the pair
            // doesn't fit it's scaled to the gap and kept inside it; one row fits as the game places it
            const ceil = 447 - 6;
            const floor = 296 + 6;
            const k = Math.min(1, (canvasW - 20) / total, (ceil - floor) / h);
            const centre = Math.min(Math.max(375, floor + (h * k) / 2), ceil - (h * k) / 2);
            const left = Math.min(Math.max(10, (canvasW - 150) / 2 - 300 * k), canvasW - 10 - total * k);
            return (
              <div className="absolute" style={{ bottom: (centre - (h / 2) * k) * u, left: left * u, transform: `scale(${k})`, transformOrigin: "0 100%" }}>
                <PointsRoot u={u} banner={banner} detail={detail} save={save} t={t} onOpen={onOpen} />
              </div>
            );
          })()}
          {/* Footer: the carousel and its indicator */}
          <Carousel banners={banners} banner={banner} u={u} onSelect={onSelect} t={t} />
        </div>
      </div>
    </div>
  );
}

/** GachaBannerCell's clip at position p (0 left .. 1 right): [scale, alpha]. */
function cellLook(p: number): [number, number] {
  const bump = (1 - Math.cos(2 * Math.PI * Math.max(0, Math.min(1, p)))) / 2;
  return [0.8 + 0.2 * bump, 0.5 + 0.5 * bump];
}

/** GachaBannerCarouselView: the filtered banners, dragged or stepped, snapping to one in 0.3 s. */
function Carousel({ banners, banner, u, onSelect, t }: { banners: GachaBanner[]; banner: GachaBanner; u: number; onSelect: (id: number) => void; t: Strings }) {
  const index = Math.max(0, banners.findIndex((b) => b.id === banner.id));
  const [pos, setPos] = useState(index);
  const posRef = useRef(pos);
  posRef.current = pos;
  const viewRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; start: number } | null>(null);
  // the click that ends a drag lands on the pressed cell; it mustn't snap back to it
  const dragged = useRef(false);
  const anim = useRef(0);

  // follow the banner on screen when it changes from elsewhere (the list, a filter)
  useEffect(() => {
    if (!drag.current && Math.round(posRef.current) !== index) snapTo(index);
  }, [index]);

  function snapTo(target: number) {
    cancelAnimationFrame(anim.current);
    const from = posRef.current;
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 300);
      const e = 1 - (1 - k) ** 3; // ease out over the prefab's 0.3 s snap
      setPos(from + (target - from) * e);
      if (k < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
    const b = banners[Math.max(0, Math.min(banners.length - 1, target))];
    if (b && b.id !== banner.id) onSelect(b.id);
  }
  const go = (d: number) => snapTo(Math.max(0, Math.min(banners.length - 1, Math.round(posRef.current) + d)));

  const width = () => viewRef.current?.clientWidth ?? 1;
  const onDown = (e: ReactPointerEvent) => {
    cancelAnimationFrame(anim.current);
    drag.current = { x: e.clientX, start: posRef.current };
    dragged.current = false;
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 4) dragged.current = true;
    setPos(Math.max(-0.4, Math.min(banners.length - 0.6, d.start - dx / (width() * CELL_INTERVAL))));
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d) snapTo(Math.max(0, Math.min(banners.length - 1, Math.round(posRef.current))));
  };

  const near = banners.map((b, i) => ({ b, i })).filter(({ i }) => Math.abs(i - pos) < 2.2);
  // the scrubber: where the banner on screen is in the list; a tap or a drag along it goes there
  const trackRef = useRef<HTMLDivElement>(null);
  const scrubTo = (clientX: number) => {
    const r = trackRef.current?.getBoundingClientRect();
    if (!r || banners.length < 2) return;
    const i = Math.round(Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * (banners.length - 1));
    if (i !== Math.round(posRef.current)) snapTo(i);
  };
  const at = banners.length > 1 ? index / (banners.length - 1) : 0;
  return (
    <div className="absolute inset-x-0" style={{ bottom: 16 * u, height: 280 * u }}>
      {/* ui_common_carousel_base (sliced 8 / 20) */}
      <div
        className="absolute inset-0"
        style={{ borderStyle: "solid", borderWidth: `${20 * u}px ${8 * u}px`, borderImage: `url("${ui("ui_common_carousel_base")}") 20 8 fill / ${20 * u}px ${8 * u}px stretch` }}
      />
      {/* Viewport / Content (inset 40, 15 up) */}
      <div
        ref={viewRef}
        className="absolute inset-x-0 isolate touch-pan-y select-none overflow-hidden"
        style={{ top: 5 * u, bottom: 35 * u }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        {near.map(({ b, i }) => {
          const p = (i - pos) * CELL_INTERVAL + SCROLL_OFFSET;
          const [scale, alpha] = cellLook(p);
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => !dragged.current && i !== Math.round(pos) && snapTo(i)}
              aria-label={b.title}
              aria-current={i === index ? "true" : undefined}
              title={b.title}
              className={`absolute ${FOCUS}`}
              style={{
                // anchor at p across the view, pivot (1 − p): it rides from off the left edge to off the right
                left: `${p * 100}%`,
                bottom: "50%",
                width: 576 * u,
                height: 202 * u,
                transform: `translate(${-(1 - p) * 100}%, 50%) scale(${scale})`,
                transformOrigin: `${(1 - p) * 100}% 50%`,
                opacity: alpha,
                zIndex: Math.round(100 - Math.abs(i - pos) * 10),
              }}
            >
              <img src={assetUrl(bannerArt(b.id, !!b.select))} alt="" draggable={false} className="h-full w-full" />
            </button>
          );
        })}
      </div>
      {/* ButtonPrevBanner / ButtonNextBanner */}
      <button type="button" onClick={() => go(-1)} aria-label={t.prev} title={t.prev} disabled={index === 0} className={`absolute top-1/2 z-10 -translate-y-1/2 disabled:opacity-30 ${FOCUS}`} style={{ left: 30 * u, width: 42 * u, height: 84 * u }}>
        <img src={ui("ui_gacha_main_swipe_left")} alt="" className="h-full w-full" />
      </button>
      <button type="button" onClick={() => go(1)} aria-label={t.next} title={t.next} disabled={index >= banners.length - 1} className={`absolute top-1/2 z-10 -translate-y-1/2 disabled:opacity-30 ${FOCUS}`} style={{ right: 30 * u, width: 42 * u, height: 84 * u }}>
        <img src={ui("ui_gacha_main_swipe_right")} alt="" className="h-full w-full" />
      </button>
      {/* where CommonCarouselIndicator's dots were: a scrubber over the whole list, and the count */}
      <div className="absolute inset-x-0 flex items-center justify-center" style={{ bottom: 4 * u, height: 32 * u, gap: 18 * u }}>
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label={t.title}
          aria-valuemin={1}
          aria-valuemax={banners.length}
          aria-valuenow={index + 1}
          aria-valuetext={`${index + 1} / ${banners.length}: ${banner.title}`}
          onPointerDown={(e) => {
            (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
            scrubTo(e.clientX);
          }}
          onPointerMove={(e) => e.buttons && scrubTo(e.clientX)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") go(-1);
            else if (e.key === "ArrowRight") go(1);
            else return;
            e.preventDefault();
          }}
          className={`relative flex touch-none items-center ${FOCUS}`}
          style={{ width: 460 * u, height: 32 * u }}
        >
          <span className="absolute inset-x-0 rounded-full bg-[#5E6C75]/25" style={{ height: 8 * u }} />
          <span
            className="absolute rounded-full bg-[#ff8aca] shadow"
            style={{ left: `calc(${at * 100}% - ${at * 64 * u}px)`, width: 64 * u, height: 14 * u }}
          />
        </div>
        <span className="font-sans tabular-nums text-[#5E6C75]" style={{ fontSize: 22 * u, minWidth: 110 * u }}>
          {index + 1} / {banners.length}
        </span>
      </div>
    </div>
  );
}
