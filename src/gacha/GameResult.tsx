import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { assetUrl } from "../remoteAssets";
import { cardArt, cardFrame, type GachaIndex } from "./catalog";
import type { PulledCard } from "./state";
import type { Strings } from "./strings";
import { cardHover } from "./CardViewer";

/**
 * GachaResultNewUI (the client's level4; layout from its prefab tree, docs/gacha.md): on ui_gacha_result_bg_image,
 * the cards (GroupGachaResultSingle: one GachaCardResultCell at (0, 155); GroupGachaResultMultiple: ten in two
 * staggered rows of five), each its art (CardView 290 × 394, image_card_middle_vertical) in its rarity frame with NEW
 * and the 解放Pt. / coin strips; the exchange points before → after; then 次へ to the gift bonus when there is one
 * (SetPhase 3 → 5), and OK / もう1回引く. In the game's canvas units, scaled to fit the screen.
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

/** GachaCardResultCell, 290 × 444: shadow, CardView (art + frame), ImageNew, GachaPrizeResult0/1. */
function Cell({ u, c, index, t, x, y, delay, onCard }: { u: number; c: PulledCard; index: GachaIndex; t: Strings; x: number; y: number; delay: number; onCard: (s: number) => void }) {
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
        style={{ ...box(u, 0, -25, 290, 394), borderRadius: 12 * u }}
        className="overflow-hidden transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
        title={`${card.r} ${card.name}`}
      >
        <img src={assetUrl(cardArt(c.series))} alt={`${card.r} ${card.name}`} className="absolute inset-0 h-full w-full object-cover" />
        <img src={assetUrl(cardFrame(card))} alt="" className="absolute inset-0 h-full w-full" />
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
  retryLabel: string;
  onRetry: () => void;
  onTop: () => void;
  onExchange: () => void;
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
  const gifts = new Map<string, number>();
  for (const c of cards) if (c.item) gifts.set(c.item[0], (gifts.get(c.item[0]) ?? 0) + c.item[1]);
  // GachaResultNewUI.SetPhase: the cards, then (with a gift bonus) 次へ → the gift bonus; the reached popup comes up
  // over the cards (CheckExchangePointMax, at Init without a gift bonus, at 次へ with one)
  const [phase, setPhase] = useState<"cards" | "gifts">("cards");
  const [showReach, setShowReach] = useState(reached !== null && gifts.size === 0);
  const single = cards.length === 1;
  const done = phase === "gifts" || gifts.size === 0;

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center overflow-hidden bg-black" role="dialog" aria-modal="true" aria-label={t.resultTitle}>
      <img src={ui("ui_gacha_result_bg_image")} alt="" className="absolute inset-0 h-full w-full object-cover" />
      <div className="relative h-full" style={{ width: 1080 * u }}>
        {/* Body: the column below the header (100) */}
        <div className="absolute inset-x-0" style={{ top: `calc(env(safe-area-inset-top) + ${100 * u}px)`, bottom: "env(safe-area-inset-bottom)" }}>
          {phase === "cards" &&
            (single ? (
              <Cell u={u} c={cards[0]} index={index} t={t} x={0} y={155} delay={0} onCard={onCard} />
            ) : (
              cards.map((c, i) => <Cell key={i} u={u} c={c} index={index} t={t} x={MULTI[i][0]} y={MULTI[i][1]} delay={i * 60} onCard={onCard} />)
            ))}
          {phase === "gifts" && (
            <div className="absolute inset-x-0 flex flex-wrap content-center justify-center" style={{ top: 300 * u, bottom: 600 * u, gap: 24 * u, padding: `0 ${80 * u}px` }}>
              <div className="w-full text-center" style={{ ...JP, color: "#fff", fontSize: 40 * u }}>{t.gifts}</div>
              {[...gifts].map(([name, q]) => (
                <div
                  key={name}
                  className="flex items-center"
                  style={{
                    ...JP,
                    fontSize: 30 * u,
                    height: 72 * u,
                    padding: `0 ${30 * u}px`,
                    borderRadius: 36 * u,
                    background: "rgba(255,255,255,0.92)",
                    gap: 12 * u,
                  }}
                >
                  {name}
                  <span style={{ ...NUM, color: INK }}>×{q}</span>
                </div>
              ))}
            </div>
          )}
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
                <GameButton u={u} positive onClick={onRetry}>{retryLabel}</GameButton>
              </>
            ) : (
              <GameButton
                u={u}
                onClick={() => {
                  setPhase("gifts");
                  if (reached !== null) setShowReach(true);
                }}
              >
                {t.nextStep}
              </GameButton>
            )}
          </div>
        </div>
        {showReach && reached !== null && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/50" onClick={() => setShowReach(false)}>
            <div className="flex flex-col items-center rounded-2xl bg-white/95 shadow-2xl" style={{ padding: 48 * u, gap: 36 * u, width: 820 * u }} onClick={(e) => e.stopPropagation()}>
              <p className="text-center" style={{ ...JP, fontSize: 34 * u, lineHeight: 1.5 }}>{t.reached(reached)}</p>
              <div className="flex" style={{ gap: 30 * u }}>
                <GameButton u={u * 0.8} onClick={() => setShowReach(false)}>{t.close}</GameButton>
                <GameButton u={u * 0.8} positive onClick={onExchange}>{t.toExchange}</GameButton>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
