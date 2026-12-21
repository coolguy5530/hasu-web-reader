import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { assetUrl } from "../remoteAssets";
import { CardCorner } from "./CardCorner";
import { giftFrame, giftGrade } from "./sheets";
import { cardArt, cardFrame, type GachaIndex } from "./catalog";
import type { GiftItem } from "./rng";
import type { PulledCard } from "./state";
import type { Strings } from "./strings";
import { cardHover } from "./CardViewer";
import { NOW_LOADING, useLoadingTask } from "./loading";
import { ExchangeReach } from "./GameExchange";
import { MuteButton } from "./MuteButton";
import { loadFailed } from "./telemetry";
import { useResultClip, type ResultClipName, type Sample } from "./resultAnim";

/**
 * GachaResultNewUI (the client's level4; layout from its prefab tree, docs/gacha.md): on ui_gacha_result_bg_image,
 * the cards (GroupGachaResultSingle: one GachaCardResultCell at (0, 155); GroupGachaResultMultiple: ten in two
 * staggered rows of five), each its art (CardView 290 × 394, image_card_middle_vertical) in its rarity frame with NEW
 * and the 解放Pt. / coin strips; the exchange points before → after; then 次へ to the gift bonus when there is one
 * (SetPhase 3 → 5), and OK / もう1回引く (OK alone after an exchange: IsExchange hides Retry). In the game's canvas units,
 * scaled to fit the screen. Each phase plays its Animator clip (resultAnim.ts): the cards slide in from the top left, the
 * prize strips, points and 次へ fade in after them; 次へ slides the cards off to the right, then the gifts grow in and the
 * buttons rise; OK lets them go before the top screen.
 */

const INK = "#5E6C75";
const ui = (name: string) => assetUrl(`/assets/gacha/ui/${name}.webp`);
const JP: CSSProperties = { fontFamily: '"Noto Sans JP", sans-serif', fontWeight: 500, color: INK };
const NUM: CSSProperties = { fontFamily: "Poppins, sans-serif", fontWeight: 500 };

/** GachaCardResultCell0–9's anchoredPosition in GroupGachaResultMultiple (Body's centre, y up); GachaResult_In ends cell 4
 * at x 372.3, where it holds until the next clip */
const MULTI: [number, number][] = [
  [-366, 520], [-183, 460], [0, 400], [183, 340], [366, 280],
  [-366, -10], [-183, -70], [5, -130], [183, -190], [366, -250],
];

function box(u: number, x: number, y: number, w: number, h: number): CSSProperties {
  return { position: "absolute", left: `calc(50% + ${(x - w / 2) * u}px)`, top: `calc(50% - ${(y + h / 2) * u}px)`, width: w * u, height: h * u };
}

/** GroupGachaBonusItemMultiple: 10 cells of 180 in two rows of five (x below, y +300 and −100 in Body) */
const GIFT_X = [-390, -195, 0, 195, 390];

// the clips' paths (relative to GachaResultNewUI) of what they move
const MULTI_CELL = (i: number) => `Body/GroupMultiple/Body/GroupGachaResultMultiple/GachaCardResultCell${i}`;
const SINGLE_GROUP = "Body/GroupSingle/Body/GroupGachaResultSingle";
const SINGLE_CELL = `${SINGLE_GROUP}/GachaCardResultCell`;
const MULTI_GIFT = (i: number) => `Body/GroupMultiple/Body/GroupGachaBonusItemMultiple/GachaGiftBonusIcon${i}`;
const SINGLE_GIFT = "Body/GroupSingle/Body/GroupGachaBonusItemSingle/GachaGiftBonusIcon";
const footer = (single: boolean) => (single ? "Body/GroupSingle/Footer" : "Body/GroupMultiple/Footer");
const item = (name: string) => assetUrl(`/assets/gacha/item/${name}.webp`);

/**
 * GachaGiftBonusIcon: the item's icon (icon_item_<id>, inset 6.25 %) in its rarity's frame (icon_itemframe_item_<r>),
 * the rank's badge (ui_gacha_icon_giftbonus_<rank>, 1等–6等, 140 × 104 over the top edge) and its count in the
 * CommonItemIcon pill (sliced ui_itemlist_base_blue, 40 high, bottom right). A save from before the icons has only the
 * name and count: those show as the name.
 */
function GiftCell({ u, item: [name, count, rank, id, rarity], x, y, size, path, at }: { u: number; item: GiftItem; x: number; y: number; size: number; path: string; at: Sample }) {
  const s = 180; // the icon inside a single pull's 188 cell is 180 too
  // GachaBonus_In: from 50 higher, at 0.9 and clear, each icon on its own timing (icon 5 doesn't grow)
  const scale = at(path, "localScale.x", 1);
  return (
    <div
      style={{ ...box(u, x, at(path, "m_AnchoredPosition.y", y), size, size), opacity: at(path, "m_Alpha", 1), transform: scale !== 1 ? `scale(${scale})` : undefined }}
      title={name}
    >
      <div className="absolute" style={{ left: ((size - s) / 2) * u, top: ((size - s) / 2) * u, width: s * u, height: s * u }}>
        {id ? (
          <>
            {rarity && <span className="absolute inset-0" style={giftFrame(rarity)} />}
            <img src={item(String(id))} alt={name} className="absolute" style={{ inset: `${6.25}%`, width: `${87.5}%`, height: `${87.5}%` }} />
          </>
        ) : (
          <div className="flex h-full w-full items-center justify-center rounded-full bg-white/90 text-center" style={{ ...JP, fontSize: 24 * u, padding: 16 * u }}>{name}</div>
        )}
        {rank && rank <= 6 && <span role="img" aria-label={`${rank}等`} className="absolute" style={{ ...giftGrade(rank), left: `calc(50% - ${70 * u}px)`, top: `calc(50% - ${(142 + 52) * u}px)`, width: 140 * u, height: 104 * u }} />}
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

/** GachaCardResultCell, 290 × 444: shadow, CardView (art + frame), ImageNew, GachaPrizeResult0/1. */
function Cell({ u, c, index, t, x, y, path, at, onCard, onArt }: { u: number; c: PulledCard; index: GachaIndex; t: Strings; x: number; y: number; path: string; at: Sample; onCard: (s: number) => void; onArt: () => void }) {
  const card = index.cards[c.series];
  // GachaPrizeResult0 (解放Pt.) / 1 (coins): fading in 15 above their place, then settling
  const prize = (i: number) => ({ alpha: at(`${path}/GachaPrizeResult${i}`, "m_Color.a", 1), dy: at(`${path}/GachaPrizeResult${i}`, "m_AnchoredPosition.y", 0) });
  return (
    <div style={box(u, x, y, 290, 444)}>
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
        <CardCorner sk={card.sk} mood={card.md} ap={card.ap} />
      </button>
      {c.isNew && <img src={ui("ui_common_new_batch")} alt={t.isNew} style={{ position: "absolute", left: 0, top: 396 * u, width: 96 * u, height: 48 * u }} />}
      {c.limitBreak > 0 && (
        <Strip u={u} x={-24} {...prize(0)}>
          <img src={ui("ui_gacha_limitbreak_icon")} alt="" style={{ width: 32 * u, height: 32 * u }} />
          <span style={{ ...NUM, color: INK, fontSize: 26 * u }}>{c.limitBreak}</span>
        </Strip>
      )}
      {c.petal > 0 && (
        <Strip u={u} x={90} {...prize(1)}>
          <span style={{ ...NUM, color: INK, fontSize: 26 * u }} title={t.petal}>
            +{c.petal}
          </span>
        </Strip>
      )}
    </div>
  );
}

/** GachaPrizeResult: ui_common_obi_white_h40 (sliced 24), 110 × 40, at the cell's top. */
function Strip({ u, x, alpha, dy, children }: { u: number; x: number; alpha: number; dy: number; children: ReactNode }) {
  return (
    <div
      className="flex items-center justify-center"
      style={{
        position: "absolute",
        left: `calc(50% + ${(x - 55) * u}px)`,
        top: -dy * u,
        opacity: alpha,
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
  // GachaResultNewUI.SetPhase: the cards come in (Result_In); with a gift bonus 次へ sends them off (Result_Out, SetPhase
  // 4) and the gifts come in when that ends (OnStateExit → 5, BonusItem_In); OK plays BonusItem_Out (SetPhase 7 in
  // WaitEnd) and goes to the top 800 ms later. The reached popup comes up 930 ms after CheckExchangePointMax: at Init
  // without a gift bonus, at 次へ with one (b__53_2)
  const [stage, setStage] = useState<"cards" | "cardsOut" | "gifts">("cards");
  const [leaving, setLeaving] = useState(false);
  // Result_In over (OnStateExit → SetPhase 3, Next): only then does 次へ take a tap
  const [inDone, setInDone] = useState(false);
  const [reachAt, setReachAt] = useState<"cards" | "gifts" | null>(reached !== null ? (gifts.length ? "gifts" : "cards") : null);
  const [showReach, setShowReach] = useState(false);
  const single = cards.length === 1;
  const done = stage === "gifts" || gifts.length === 0;
  // the cards' art arriving (loading.tsx)
  const [arts, setArts] = useState(0);
  const art = () => setArts((n) => n + 1);
  useLoadingTask("result", stage === "cards" && arts < cards.length, arts / cards.length, NOW_LOADING);
  // the game has the art loaded before the result comes up: here the cards come in once it is
  const cardsIn = stage !== "cards" || arts >= cards.length;
  const reachFrom = !leaving && (reachAt === "gifts" ? stage !== "cards" : reachAt === "cards" && cardsIn);
  useEffect(() => {
    if (!reachFrom) return;
    const id = setTimeout(() => setShowReach(true), 930);
    return () => clearTimeout(id);
  }, [reachFrom]);
  const one = single ? "OneShot" : "";
  const clip: ResultClipName = leaving
    ? `${one}GachaBonus_Out`
    : stage === "cards"
      ? `${one}GachaResult_In`
      : stage === "cardsOut"
        ? `${one}GachaResult_Out`
        : `${one}GachaBonus_In`;
  const { at, ready } = useResultClip(clip, cardsIn, () => {
    if (leaving) return;
    if (stage === "cards") setInDone(true);
    else if (stage === "cardsOut") setStage("gifts");
  });
  const leaveTimer = useRef(0);
  useEffect(() => () => clearTimeout(leaveTimer.current), []);
  const leave = () => {
    if (leaving) return;
    setLeaving(true);
    leaveTimer.current = window.setTimeout(onTop, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 800);
  };
  const foot = footer(single);
  // ImageExchangePointBack and its children each fade on their own curve (Unity's per-Graphic alpha)
  const pt = (child: string, prop = "m_Color.a") => at(`${foot}/ImageExchangePointBack${child}`, prop, 1);
  const moreBase = single ? -400 : 20;
  const moreDy = at(`${foot}/GroupMoreButtons`, "m_AnchoredPosition.y", moreBase) - moreBase;
  const singleDx = at(SINGLE_GROUP, "m_AnchoredPosition.x", 0);
  const singleDy = at(SINGLE_GROUP, "m_AnchoredPosition.y", 100) - 100;

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center overflow-hidden bg-black" role="dialog" aria-modal="true" aria-label={t.resultTitle}>
      <img src={ui("ui_gacha_result_bg_image")} alt="" className="absolute inset-0 h-full w-full object-cover" />
      <MuteButton t={t} />
      {/* the canvas: what slides in from beyond its edges comes from off the game's screen */}
      <div className="relative h-full overflow-hidden" style={{ width: 1080 * u, visibility: ready ? undefined : "hidden" }}>
        {/* Body: the column below the header (100) */}
        <div className="absolute inset-x-0" style={{ top: `calc(env(safe-area-inset-top) + ${100 * u}px)`, bottom: "env(safe-area-inset-bottom)" }}>
          {stage !== "gifts" &&
            (single ? (
              // GroupGachaResultSingle ends at (0, 100), its cell 55 above that
              <Cell u={u} c={cards[0]} index={index} t={t} x={singleDx} y={155 + singleDy} path={SINGLE_CELL} at={at} onCard={onCard} onArt={art} />
            ) : (
              cards.map((c, i) => (
                <Cell
                  key={i}
                  u={u}
                  c={c}
                  index={index}
                  t={t}
                  x={at(MULTI_CELL(i), "m_AnchoredPosition.x", MULTI[i][0])}
                  y={at(MULTI_CELL(i), "m_AnchoredPosition.y", MULTI[i][1])}
                  path={MULTI_CELL(i)}
                  at={at}
                  onCard={onCard}
                  onArt={art}
                />
              ))
            ))}
          {/* GroupGachaBonusItemMultiple / …Single: each card's gift where its card was, left to right, top row first */}
          {stage === "gifts" &&
            (single
              ? cards[0].item && <GiftCell u={u} item={cards[0].item} x={0} y={0} size={188} path={SINGLE_GIFT} at={at} />
              : cards.map((c, i) => c.item && <GiftCell key={i} u={u} item={c.item} x={GIFT_X[i % 5]} y={i < 5 ? 300 : -100} size={180} path={MULTI_GIFT(i)} at={at} />))}
          {/* ImageExchangePointBack: 800 × 48, before → after; it stays through the gift bonus (InitGiftBonusUI leaves
              groupExchangePoints on) */}
          {points && (
            <div
              className="absolute flex items-center"
              style={{
                left: `calc(50% - ${400 * u}px)`,
                // single: centre-anchored in Body at y −190; ten: bottom-anchored at y 220
                bottom: single ? `calc(50% - ${(190 + 24) * u}px)` : (220 - 24) * u,
                width: 800 * u,
                height: 48 * u,
                padding: `0 ${26 * u}px`,
              }}
            >
              <div
                className="absolute inset-0"
                style={{
                  opacity: pt(""),
                  borderStyle: "solid",
                  borderWidth: `0 ${26 * u}px`,
                  borderImage: `url("${ui("ui_gacha_result10_continue_change_box")}") 0 26 fill / 0 ${26 * u}px stretch`,
                }}
              />
              <span className="relative" style={{ ...JP, fontSize: 26 * u, marginLeft: -6 * u, opacity: pt("/TextExchangePointName", "m_fontColor.a") }}>{t.exchangePoints}</span>
              <span className="relative ml-auto" style={{ ...NUM, color: INK, fontSize: 30 * u, opacity: pt("/TextExchangePointValueBefore") }}>{points[0].toLocaleString()}</span>
              <img src={ui("ui_gacha_result_10_continue_arrow")} alt="→" className="relative" style={{ width: 16 * u, height: 24 * u, margin: `0 ${40 * u}px`, opacity: pt("/ImageExchangeImageArrow") }} />
              <span className="relative" style={{ ...NUM, color: "#FF8ACA", fontSize: 32 * u, minWidth: 120 * u, textAlign: "right", opacity: pt("/TextExchangePointValueAfter") }}>
                {points[1].toLocaleString()}
              </span>
            </div>
          )}
          {/* GroupMoreButtons (OK, もう1回引く) or GroupNextButton (次へ) */}
          {done ? (
            // GroupMoreButtons: rising with the gifts (BonusItem_In), dropping away on OK (BonusItem_Out)
            <div className="absolute inset-x-0 flex justify-center" style={{ bottom: single ? `calc(50% - ${(400 - moreDy) * u}px)` : (20 + moreDy) * u, gap: 30 * u }}>
              <GameButton u={u} onClick={leave}>{t.toTop}</GameButton>
              {onRetry && <GameButton u={u} positive onClick={() => !leaving && onRetry()}>{retryLabel}</GameButton>}
            </div>
          ) : (
            // GroupNextButton: 次へ fades in after the cards (Result_In) and out with them (Result_Out)
            <div
              className="absolute inset-x-0 flex justify-center"
              style={{ bottom: single ? `calc(50% - ${400 * u}px)` : 20 * u, opacity: at(`${foot}/GroupNextButton/ButtonGachaNext`, "m_Color.a", 1) }}
            >
              <GameButton u={u} onClick={() => stage === "cards" && inDone && setStage("cardsOut")}>{t.nextStep}</GameButton>
            </div>
          )}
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

