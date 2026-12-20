import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { assetUrl } from "../remoteAssets";
import { cardArt, cardFrame, type GachaIndex } from "./catalog";
import type { GiftItem } from "./rng";
import type { PulledCard } from "./state";
import type { Strings } from "./strings";
import { cardHover } from "./CardViewer";
import { NOW_LOADING, useLoadingTask } from "./loading";
import { ExchangeReach } from "./GameExchange";
import { MuteButton } from "./MuteButton";
import { loadFailed } from "./telemetry";

/**
 * GachaResultNewUI (the client's level4; layout from its prefab tree, docs/gacha.md): on ui_gacha_result_bg_image,
 * the cards (GroupGachaResultSingle: one GachaCardResultCell at (0, 155); GroupGachaResultMultiple: ten in two
 * staggered rows of five), each its art (CardView 290 × 394, image_card_middle_vertical) in its rarity frame with NEW
 * and the 解放Pt. / coin strips; the exchange points before → after; then 次へ to the gift bonus when there is one
 * (SetPhase 3 → 5), and OK / もう1回引く (OK alone after an exchange: IsExchange hides Retry). In the game's canvas units,
 * scaled to fit the screen.
 */

const INK = "#5E6C75";
const ui = (name: string) => assetUrl(`/assets/gacha/ui/${name}.webp`);
const JP: CSSProperties = { fontFamily: '"Noto Sans JP", sans-serif', fontWeight: 500, color: INK };
const NUM: CSSProperties = { fontFamily: "Poppins, sans-serif", fontWeight: 500 };

/** GachaCardResultCell0–9's anchoredPosition in GroupGachaResultMultiple (Body's centre, y up). */
const MULTI: [number, number][] = [
  [-366, 520], [-183, 460], [0, 400], [183, 340], [366, 280],
  [-366, -10], [-183, -70], [5, -130], [183, -190], [366, -250],
];

function box(u: number, x: number, y: number, w: number, h: number): CSSProperties {
  return { position: "absolute", left: `calc(50% + ${(x - w / 2) * u}px)`, top: `calc(50% - ${(y + h / 2) * u}px)`, width: w * u, height: h * u };
}

/** GroupGachaBonusItemMultiple: 10 cells of 180 in two rows of five (x below, y +300 and −100 in Body) */
const GIFT_X = [-390, -195, 0, 195, 390];
const item = (name: string) => assetUrl(`/assets/gacha/item/${name}.webp`);

/**
 * GachaGiftBonusIcon: the item's icon (icon_item_<id>, inset 6.25 %) in its rarity's frame (icon_itemframe_item_<r>),
 * the rank's badge (ui_gacha_icon_giftbonus_<rank>, 1等–6等, 140 × 104 over the top edge) and its count in the
 * CommonItemIcon pill (sliced ui_itemlist_base_blue, 40 high, bottom right). A save from before the icons has only the
 * name and count: those show as the name.
 */
function GiftCell({ u, item: [name, count, rank, id, rarity], x, y, size }: { u: number; item: GiftItem; x: number; y: number; size: number }) {
  const s = 180; // the icon inside a single pull's 188 cell is 180 too
  return (
    <div style={box(u, x, y, size, size)} title={name} className="motion-safe:animate-[gachaCellIn_320ms_ease-out_both]">
      <div className="absolute" style={{ left: ((size - s) / 2) * u, top: ((size - s) / 2) * u, width: s * u, height: s * u }}>
        {id ? (
          <>
            {rarity && <img src={item(`frame_${rarity}`)} alt="" className="absolute inset-0 h-full w-full" />}
            <img src={item(String(id))} alt={name} className="absolute" style={{ inset: `${6.25}%`, width: `${87.5}%`, height: `${87.5}%` }} />
          </>
        ) : (
          <div className="flex h-full w-full items-center justify-center rounded-full bg-white/90 text-center" style={{ ...JP, fontSize: 24 * u, padding: 16 * u }}>{name}</div>
        )}
        {rank && rank <= 6 && <img src={item(`grade_${rank}`)} alt={`${rank}等`} className="absolute" style={{ left: `calc(50% - ${70 * u}px)`, top: `calc(50% - ${(142 + 52) * u}px)`, width: 140 * u, height: 104 * u }} />}
        <div
          className="absolute flex items-center"
          style={{
            right: 10 * u,
            bottom: 10 * u,
            height: 40 * u,
            borderStyle: "solid",
            borderWidth: `0 ${26 * u}px`,
            borderImage: `url("${ui("ui_itemlist_base_blue")}") 0 26 fill / 0 ${26 * u}px stretch`,
          }}
        >
          {/* padding 15 left, 10 right inside the pill: the 26-unit slices less those */}
          <span style={{ ...NUM, color: INK, fontSize: 30 * u, lineHeight: 1, margin: `0 ${-16 * u}px 0 ${-11 * u}px` }}>×{count}</span>
        </div>
      </div>
    </div>
  );
}

const skill = (name: string) => assetUrl(`/assets/gacha/skill/${name}.webp`);

/**
 * CardView's top-left corner (CardView.Initialize: SetSpriteAssetText): the skill's AP cost in the card's mood's digits
 * (one glyph per digit, centred on (35.6, 34) of the 290 × 394 card) over its skill icon (64.9 × 64.2 at (−1.5, 63.3)).
 * The digits' size and spacing follow TextMeshPro's autosize in the 71.2 × 68.1 box (font size 54.3 for one digit,
 * 45.6 for two; each glyph 1.05 × that, 0.51 × that apart), worked out from TMP's layout rules rather than read off the game.
 */
export function CardCorner({ u, card }: { u: number; card: GachaIndex["cards"][string] }) {
  const digits = card.ap === undefined ? [] : String(card.ap).split("");
  const f = digits.length > 1 ? 45.6 : 54.3;
  const sq = 1.05 * f;
  const step = 0.51 * f;
  const x0 = 35.6 - (sq + step * (digits.length - 1)) / 2;
  return (
    <>
      {card.sk && <img src={skill(String(card.sk))} alt="" className="absolute" style={{ left: -1.5 * u, top: 63.3 * u, width: 64.9 * u, height: 64.2 * u }} />}
      {card.md &&
        digits.map((d, i) => (
          <img key={i} src={skill(`ap_${card.md}_${d}`)} alt={i === 0 ? `AP ${card.ap}` : ""} className="absolute" style={{ left: (x0 + i * step) * u, top: (34 - sq / 2) * u, width: sq * u, height: sq * u }} />
        ))}
    </>
  );
}

/** GachaCardResultCell, 290 × 444: shadow, CardView (art + frame), ImageNew, GachaPrizeResult0/1. */
function Cell({ u, c, index, t, x, y, delay, onCard, onArt }: { u: number; c: PulledCard; index: GachaIndex; t: Strings; x: number; y: number; delay: number; onCard: (s: number) => void; onArt: () => void }) {
  const card = index.cards[c.series];
  return (
    <div style={{ ...box(u, x, y, 290, 444), animationDelay: `${delay}ms` }} className="motion-safe:animate-[gachaCellIn_320ms_ease-out_both]">
      {/* shadow: ui_gacha_result_card_base (sliced 48) tinted black, 330 × 434 at (0, −25) */}
      <div
        style={{
          ...box(u, 0, -25, 330, 434),
          borderStyle: "solid",
          borderWidth: 48 * u,
          borderImage: `url("${ui("ui_gacha_result_card_base")}") 48 fill / ${48 * u}px stretch`,
          filter: "brightness(0)",
          opacity: 0.35,
        }}
      />
      {/* ButtonCell: the game opens the card's details on a tap */}
      <button
        type="button"
        onClick={() => onCard(c.series)}
        {...cardHover(c.series)}
        style={{ ...box(u, 0, -25, 290, 394), borderRadius: (394 / 22) * u }}
        className="overflow-hidden transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
        title={`${card.r} ${card.name}`}
      >
        <img src={assetUrl(cardArt(c.series))} alt={`${card.r} ${card.name}`} onLoad={onArt} onError={(e) => (loadFailed(e.currentTarget.src), onArt())} className="absolute inset-0 h-full w-full object-cover" />
        <img src={assetUrl(cardFrame(card))} alt="" className="absolute inset-0 h-full w-full" />
        <CardCorner u={u} card={card} />
      </button>
      {c.isNew && <img src={ui("ui_common_new_batch")} alt={t.isNew} style={{ position: "absolute", left: 0, top: 396 * u, width: 96 * u, height: 48 * u }} />}
      {c.limitBreak > 0 && (
        <Strip u={u} x={-24}>
          <img src={ui("ui_gacha_limitbreak_icon")} alt="" style={{ width: 32 * u, height: 32 * u }} />
          <span style={{ ...NUM, color: INK, fontSize: 26 * u }}>{c.limitBreak}</span>
        </Strip>
      )}
      {c.petal > 0 && (
        <Strip u={u} x={90}>
          <span style={{ ...NUM, color: INK, fontSize: 26 * u }} title={t.petal}>
            +{c.petal}
          </span>
        </Strip>
      )}
    </div>
  );
}

/** GachaPrizeResult: ui_common_obi_white_h40 (sliced 24), 110 × 40, at the cell's top. */
function Strip({ u, x, children }: { u: number; x: number; children: ReactNode }) {
  return (
    <div
      className="flex items-center justify-center"
      style={{
        position: "absolute",
        left: `calc(50% + ${(x - 55) * u}px)`,
        top: 0,
        width: 110 * u,
        height: 40 * u,
        gap: 4 * u,
        borderStyle: "solid",
        borderWidth: `0 ${24 * u}px`,
        borderImage: `url("${ui("ui_common_obi_white_h40")}") 0 24 fill / 0 ${24 * u}px stretch`,
      }}
    >
      {children}
    </div>
  );
}

function GameButton({ u, positive, onClick, children }: { u: number; positive?: boolean; onClick: () => void; children: ReactNode }) {
  const [name, b] = positive ? ["ui_common_btn_390x120_positive", 56] : ["ui_common_btn_negative", 56];
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center justify-center transition active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
      style={{
        width: 428 * u,
        height: 158 * u,
        borderStyle: "solid",
        borderWidth: `${(positive ? 46 : 56) * u}px ${b * u}px`,
        borderImage: `url("${ui(name)}") ${positive ? 46 : 56} ${b} fill / ${(positive ? 46 : 56) * u}px ${b * u}px stretch`,
      }}
    >
      <span style={{ ...JP, color: positive ? "#fff" : INK, fontSize: 36 * u, whiteSpace: "nowrap", lineHeight: 1 }}>{children}</span>
    </button>
  );
}

export interface ResultProps {
  cards: PulledCard[];
  index: GachaIndex;
  t: Strings;
  /** exchange points before and after, when the banner has an exchange */
  points: [number, number] | null;
  /** the points crossed the notice line (TPopupGachaExchangeReach) */
  reached: number | null;
  /** もう1回引く; none after an exchange (GachaResultData.IsExchange) */
  retryLabel?: string;
  onRetry?: () => void;
  onTop: () => void;
  /** the reached popup's カード引き換えへ */
  onExchange?: () => void;
  /** open a card in the viewer */
  onCard: (series: number) => void;
}

export function GameResult({ cards, index, t, points, reached, retryLabel, onRetry, onTop, onExchange, onCard }: ResultProps) {
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => {
    const on = () => setSize({ w: innerWidth, h: innerHeight });
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  // the sky fills the screen; the canvas (1080 units across) is a full-height column, fitted by width on a phone and by
  // height on a wider screen. Body is the column under the 100-unit header: the cards centred in it, the ten-card
  // buttons at its bottom (so on a tall phone they sit at the bottom of the screen, as the game anchors them)
  const u = Math.min(size.h / 1920, size.w / 1080);
  const gifts = cards.filter((c) => c.item);
  // GachaResultNewUI.SetPhase: the cards, then (with a gift bonus) 次へ → the gift bonus; the reached popup comes up
  // over the cards (CheckExchangePointMax, at Init without a gift bonus, at 次へ with one), 930 ms later (b__53_2)
  const [phase, setPhase] = useState<"cards" | "gifts">("cards");
  const [reachAt, setReachAt] = useState<"cards" | "gifts" | null>(reached !== null ? (gifts.length ? "gifts" : "cards") : null);
  const [showReach, setShowReach] = useState(false);
  const single = cards.length === 1;
  const done = phase === "gifts" || gifts.length === 0;
  // the cards' art arriving (loading.tsx)
  const [arts, setArts] = useState(0);
  const art = () => setArts((n) => n + 1);
  useLoadingTask("result", phase === "cards" && arts < cards.length, arts / cards.length, NOW_LOADING);
  // the reached popup's 930 ms count from when the cards' art is in (the game has it loaded before the result comes up)
  const cardsIn = phase === "gifts" || arts >= cards.length;
  useEffect(() => {
    if (reachAt !== phase || !cardsIn) return;
    const id = setTimeout(() => setShowReach(true), 930);
    return () => clearTimeout(id);
  }, [reachAt, phase, cardsIn]);

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center overflow-hidden bg-black" role="dialog" aria-modal="true" aria-label={t.resultTitle}>
      <img src={ui("ui_gacha_result_bg_image")} alt="" className="absolute inset-0 h-full w-full object-cover" />
      <MuteButton t={t} />
      <div className="relative h-full" style={{ width: 1080 * u }}>
        {/* Body: the column below the header (100) */}
        <div className="absolute inset-x-0" style={{ top: `calc(env(safe-area-inset-top) + ${100 * u}px)`, bottom: "env(safe-area-inset-bottom)" }}>
          {phase === "cards" &&
            (single ? (
              <Cell u={u} c={cards[0]} index={index} t={t} x={0} y={155} delay={0} onCard={onCard} onArt={art} />
            ) : (
              cards.map((c, i) => <Cell key={i} u={u} c={c} index={index} t={t} x={MULTI[i][0]} y={MULTI[i][1]} delay={i * 60} onCard={onCard} onArt={art} />)
            ))}
          {/* GroupGachaBonusItemMultiple / …Single: each card's gift where its card was, left to right, top row first */}
          {phase === "gifts" &&
            (single
              ? cards[0].item && <GiftCell u={u} item={cards[0].item} x={0} y={0} size={188} />
              : cards.map((c, i) => c.item && <GiftCell key={i} u={u} item={c.item} x={GIFT_X[i % 5]} y={i < 5 ? 300 : -100} size={180} />))}
          {/* ImageExchangePointBack: 800 × 48, before → after */}
          {points && phase === "cards" && (
            <div
              className="absolute flex items-center"
              style={{
                left: `calc(50% - ${400 * u}px)`,
                // single: centre-anchored in Body at y −190; ten: bottom-anchored at y 220
                bottom: single ? `calc(50% - ${(190 + 24) * u}px)` : (220 - 24) * u,
                width: 800 * u,
                height: 48 * u,
                borderStyle: "solid",
                borderWidth: `0 ${26 * u}px`,
                borderImage: `url("${ui("ui_gacha_result10_continue_change_box")}") 0 26 fill / 0 ${26 * u}px stretch`,
              }}
            >
              <span style={{ ...JP, fontSize: 26 * u, marginLeft: -6 * u }}>{t.exchangePoints}</span>
              <span className="ml-auto" style={{ ...NUM, color: INK, fontSize: 30 * u }}>{points[0].toLocaleString()}</span>
              <img src={ui("ui_gacha_result_10_continue_arrow")} alt="→" style={{ width: 16 * u, height: 24 * u, margin: `0 ${40 * u}px` }} />
              <span style={{ ...NUM, color: "#FF8ACA", fontSize: 32 * u, minWidth: 120 * u, textAlign: "right" }}>{points[1].toLocaleString()}</span>
            </div>
          )}
          {/* GroupMoreButtons (OK, もう1回引く) or GroupNextButton (次へ) */}
          <div className="absolute inset-x-0 flex justify-center" style={{ bottom: single ? `calc(50% - ${400 * u}px)` : 20 * u, gap: 30 * u }}>
            {done ? (
              <>
                <GameButton u={u} onClick={onTop}>{t.toTop}</GameButton>
                {onRetry && <GameButton u={u} positive onClick={onRetry}>{retryLabel}</GameButton>}
              </>
            ) : (
              <GameButton
                u={u}
                onClick={() => setPhase("gifts")}
              >
                {t.nextStep}
              </GameButton>
            )}
          </div>
        </div>
      </div>
      {/* over the whole screen, not just the canvas column */}
      {showReach && points && (
        <ExchangeReach
          points={points[1]}
          t={t}
          onCancel={() => {
            setShowReach(false);
            setReachAt(null);
          }}
          onExchange={() => onExchange?.()}
        />
      )}
    </div>
  );
}

