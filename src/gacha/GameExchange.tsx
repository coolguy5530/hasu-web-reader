import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { assetUrl } from "../remoteAssets";
import { cardArt, cardFrame, type GachaBanner, type GachaCard, type GachaDetail, type GachaIndex } from "./catalog";
import { cardHover } from "./CardViewer";
import { CardCorner } from "./CardCorner";
import { pointsOf, type GachaSave } from "./state";
import type { Strings } from "./strings";
import { BigButton, FOCUS, fit, JP, Label, NUM, rect, sliced, TPopup, ui, useCanvasUnit } from "./TPopup";

/**
 * The game's point exchange (docs/gacha.md, "The exchange"): TPopupGachaExchangeList (1062 × 1722) with a
 * GachaExchangeListItem (924 × 274) per card, TPopupGachaExchangeConfirm (1062 × 1250) over it, and
 * TPopupGachaExchangeReach (1062 × 862) from the result. Layout from their prefab trees
 * (.inspect-tmp/gacha156/phase0/prefab_trees/TPopupGachaExchange*.txt, GachaExchangeListItem.txt), in the game's canvas
 * units (TPopup.tsx), drawn with its own sprites (scripts/export_gacha_ui.py → gacha/ui/). Texts are the client's
 * built-in ones (TextManager..cctor, 5.1.0 RVA 0x419E1A8). Rects below are from each popup's top left, y down.
 */

export const styleIcon = (style: number) => assetUrl(`/assets/gacha/icon/style/${style}.webp`);
/** FOT-RODINPRO-EB (the small buttons' TMP font) isn't a web font: Noto Sans JP Bold stands in */
const RODIN: CSSProperties = { fontFamily: '"Noto Sans JP", sans-serif', fontWeight: 700, color: "#F7F8F8" };

/** ButtonDetailsView / ButtonExchangeOn / Off: 150 × 80, ui_common_btn_140x80_positive (simple) or _gray (sliced 40). */
function SmallButton({ u, cx, cy, on, onClick, children }: { u: number; cx: number; cy: number; on: boolean; onClick?: () => void; children: ReactNode }) {
  const style: CSSProperties = {
    ...rect(u, cx - 75, cy - 40, 150, 80),
    ...(on
      ? { background: `url("${ui("ui_common_btn_140x80_positive")}") center / 100% 100% no-repeat` }
      : { ...sliced(u, "ui_common_btn_140x80_gray", 40, 0, 40, 0), boxSizing: "border-box" }),
  };
  // TextDetailsView / TextExchange: 26.77 px, the rect 11.68 shorter than the button, centred
  const text = <Label style={{ ...RODIN, position: "absolute", inset: 0, fontSize: 26.77 * u }}>{children}</Label>;
  // ButtonExchangeOff is a plain GameObject (no button): not enough points, or none left
  if (!on) return <div style={style} aria-disabled="true">{text}</div>;
  return (
    <button type="button" onClick={onClick} className={`transition active:scale-95 ${FOCUS}`} style={style}>
      {text}
    </button>
  );
}

/** The card's style (CardDatasRecord.Style: the frame's second number, image_card_frame_small_<rarity>_<style>). */
export const styleOf = (card: GachaCard) => Number(card.f.split("_")[1]) || 0;

/**
 * CardView (156 × 212 here; `scale` its width over 156): the card's middle-vertical art in its small frame, with the
 * skill icon and cost in its corner (CardCorner, which sizes itself to the card's box).
 */
function CardArt({ u, scale = 1, series, card, x, y }: { u: number; scale?: number; series: number; card: GachaCard; x: number; y: number }) {
  return (
    <div style={{ ...rect(u, x, y, 156 * scale, 212 * scale), borderRadius: 8 * scale * u }} className="overflow-hidden" {...cardHover(series)}>
      <img src={assetUrl(cardArt(series))} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
      <img src={assetUrl(cardFrame(card))} alt="" loading="lazy" className="absolute inset-0 h-full w-full" />
      <CardCorner sk={card.sk} mood={card.md} ap={card.ap} />
    </div>
  );
}

export interface ExchangeEntry {
  card: number;
  price: number;
  limit?: number;
}

/** GachaExchangeItemData, from the list's entry and the save: what the cell and the confirm show. */
interface Item {
  entry: ExchangeEntry;
  card: GachaCard;
  /** UserHaveNum: the points */
  have: number;
  /** RemainingExchangeNum, or null for no limit (ExchangeLimit 0: every row of the 5.1.0 masterdata) */
  left: number | null;
  /** IsHaving */
  owned: boolean;
}

/** 引き換え is live when UserHaveNum ≥ ExchangePrice and (ExchangeLimit < 1 or RemainingExchangeNum > 0). */
const canExchange = (item: Item) => item.have >= item.entry.price && (item.left === null || item.left > 0);

/**
 * Escape while the card viewer is open over the list: just the viewer (the page's own Escape would close the list
 * under it too).
 */
export function DetailEscape({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return null;
}

/**
 * GachaExchangeListItem.Initialize (0x4BBEB0C): the card, its name (#73A1FF), rarity, style icon and member, the cost,
 * the times left (「あと{0}回」, or 「無制限」 when RemainingExchangeNum is negative), 未所持 when you don't have it, 詳細,
 * and 引き換え: on when UserHaveNum ≥ ExchangePrice and (ExchangeLimit < 1 or RemainingExchangeNum > 0), else the grey
 * one.
 */
function Cell({ u, item, index, series, t, onDetail, onExchange }: {
  u: number;
  item: Item;
  index: GachaIndex;
  series: number;
  t: Strings;
  onDetail: () => void;
  onExchange: () => void;
}) {
  const { card, entry } = item;
  const can = canExchange(item);
  const style = styleOf(card);
  const chara = card.m.map((m) => t.memberName(m, index.members[m] ?? "")).join("＆");
  return (
    <div className="relative shrink-0" style={{ width: 924 * u, height: 274 * u }}>
      {/* BackgroundImage: ui_common_base_white (sliced 36, a soft shadow round it) tinted #F7F8F8 */}
      <div className="absolute inset-0" style={{ ...sliced(u, "ui_common_base_white", 36, 36, 36, 36), boxSizing: "border-box", filter: "brightness(0.97)" }} />
      <CardArt u={u} series={series} card={card} x={32} y={30} />
      <Label align="left" style={{ ...JP, ...rect(u, 212, 32, 680, 64), color: "#73A1FF", fontSize: fit(card.name, 36, 16, 680) * u }}>
        {card.name}
      </Label>
      <Label align="left" style={{ ...NUM, ...rect(u, 212, 92, 50, 48), fontSize: fit(card.r, 34, 18, 50) * u }}>{card.r}</Label>
      {style > 0 && <img src={styleIcon(style)} alt="" style={rect(u, 262, 98, 36, 36)} />}
      <Label align="left" style={{ ...JP, ...rect(u, 312, 96, 600, 40), fontSize: 26 * u }}>{chara}</Label>
      {/* CostBase / RemainingExchangeNumBase: ui_common_obi_pink_h40 (sliced 24), 240 × 40, white 26 px titles */}
      {[
        [147, t.exchangeCost],
        [199, t.exchangeLeftTitle],
      ].map(([y, label]) => (
        <div key={y} style={{ ...rect(u, 212, y as number, 240, 40), ...sliced(u, "ui_common_obi_pink_h40", 24, 0, 24, 0), boxSizing: "border-box" }}>
          <Label style={{ ...JP, position: "absolute", inset: `0 ${-24 * u}px`, color: "#fff", fontSize: 26 * u }}>{label}</Label>
        </div>
      ))}
      <Label align="left" style={{ ...NUM, ...rect(u, 462, 142, 100, 51), fontSize: 36 * u }}>{entry.price.toLocaleString()}</Label>
      <Label align="left" style={{ ...NUM, ...rect(u, 462, 194, 105, 51), fontSize: 32 * u }}>
        {item.left === null ? t.exchangeUnlimited : t.exchangeLeft(item.left)}
      </Label>
      {/* ButtonDetailsView at (−282, −69) from the right middle; ButtonExchangeOn / Off at (−117.8, −69); 未所持 at (−117.8, −9) */}
      <SmallButton u={u} cx={924 - 282} cy={137 + 69} on onClick={onDetail}>{t.details}</SmallButton>
      <SmallButton u={u} cx={924 - 117.8} cy={137 + 69} on={can} onClick={onExchange}>{t.exchangeButton}</SmallButton>
      {!item.owned && <img src={ui("ui_common_mishoji_batch")} alt={t.notOwned} style={rect(u, 924 - 117.8 - 50, 137 + 9 - 16, 100, 32)} />}
    </div>
  );
}

/**
 * TPopupGachaExchangeList (InitAsync 0x4C00714): 「引き換え対象カード」, the cards in a scroll view on ui_common_base_gray
 * and キャンセル. The game lists them in the server's order (GachaGetGuaranteePointList, no sort in the client); here the
 * masterdata's (exchangepointrate Id). 引き換え opens the confirm over the list. 詳細 opened the game's own card detail
 * screen (OnSelectExchangeItem → GachaExchangeCardDetailUI: the card, ‹ › through the list, its own 引き換え); here the
 * site's card viewer with the same ‹ › and 引き換え, whose confirm goes back to it on キャンセル.
 */
export function ExchangeList({ banner, detail, index, save, t, onClose, viewer, onExchange }: {
  banner: GachaBanner;
  detail: GachaDetail;
  index: GachaIndex;
  save: GachaSave;
  t: Strings;
  onClose: () => void;
  /** the card viewer, with the list's ‹ › and 引き換え */
  viewer: (p: { series: number; onClose: () => void; nav: { prev: () => void; next: () => void }; action: { label: string; disabled: boolean; onClick: () => void } }) => ReactNode;
  onExchange: (entry: ExchangeEntry) => void;
}) {
  const u = useCanvasUnit();
  // the confirm, and the card detail it came from (back there on キャンセル)
  const [confirm, setConfirm] = useState<{ item: Item; from: number | null } | null>(null);
  const [detailAt, setDetailAt] = useState<number | null>(null);
  const id = banner.exchange?.[0];
  const have = pointsOf(save, banner);
  const items: { series: number; item: Item }[] = detail.exchange.flatMap((entry) => {
    const card = index.cards[entry.card];
    if (!card) return [];
    const used = save.exchanged[`${id}:${entry.card}`] ?? 0;
    return [{ series: entry.card, item: { entry, card, have, left: entry.limit ? Math.max(0, entry.limit - used) : null, owned: String(entry.card) in save.owned } }];
  });

  return (
    <>
      <TPopup u={u} w={1062} h={1722} sprite="l" title={t.exchangeTitle} titleY={71} animate label={t.exchangeTitle} onBack={onClose}>
        {/* Body: 960 wide, 424 shorter than the popup, 60 above its middle */}
        <div style={{ ...rect(u, 51, 152, 960, 1298), ...sliced(u, "ui_common_base_gray", 28, 28, 28, 28), boxSizing: "border-box" }} />
        <ScrollList u={u} x={51} y={152} w={960} h={1298}>
          {items.map(({ series, item }, i) => (
            <Cell
              key={series}
              u={u}
              item={item}
              index={index}
              series={series}
              t={t}
              onDetail={() => setDetailAt(i)}
              onExchange={() => setConfirm({ item, from: null })}
            />
          ))}
        </ScrollList>
        {/* Footer: 312 high, padding 64, ButtonCancel 518 × 158 centred */}
        <BigButton u={u} x={(1062 - 518) / 2} y={1722 - 312 + 64} w={518} onClick={onClose}>{t.cancel}</BigButton>
      </TPopup>
      {detailAt !== null && items[detailAt] && <DetailEscape onClose={() => setDetailAt(null)} />}
      {detailAt !== null &&
        items[detailAt] &&
        viewer({
          series: items[detailAt].series,
          onClose: () => setDetailAt(null),
          nav: {
            prev: () => setDetailAt((i) => (i === null ? i : (i - 1 + items.length) % items.length)),
            next: () => setDetailAt((i) => (i === null ? i : (i + 1) % items.length)),
          },
          action: {
            label: t.exchangeButton,
            disabled: !canExchange(items[detailAt].item),
            onClick: () => {
              setConfirm({ item: items[detailAt].item, from: detailAt });
              setDetailAt(null);
            },
          },
        })}
      {confirm && (
        <ExchangeConfirm
          item={confirm.item}
          series={confirm.item.entry.card}
          index={index}
          t={t}
          onCancel={() => {
            setDetailAt(confirm.from);
            setConfirm(null);
          }}
          onExchange={() => onExchange(confirm.item.entry)}
        />
      )}
    </>
  );
}

/**
 * Scroll View: Viewport (8 narrower than Body, the cells centred in it with no padding: LoopListView2 mPadding 0) and
 * CommonScrollBar, an 8-wide ui_common_scroll handle down Body's right edge from 16 above its top to 32 above its
 * bottom.
 */
export function ScrollList({ u, x, y, w, h, children }: { u: number; x: number; y: number; w: number; h: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<{ top: number; size: number } | null>(null);
  const measure = () => {
    const el = ref.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    setBar(scrollHeight > clientHeight + 1 ? { top: scrollTop / (scrollHeight - clientHeight), size: clientHeight / scrollHeight } : null);
  };
  useLayoutEffect(measure, [children, u]);
  const track = h + 16 - 32;
  const handle = bar ? Math.max(40, track * bar.size) : 0;
  return (
    <>
      <div
        ref={ref}
        onScroll={measure}
        className="flex flex-col items-center overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={rect(u, x, y, w - 8, h)}
      >
        {children}
      </div>
      {bar && (
        <div
          aria-hidden
          className="pointer-events-none"
          style={{ ...rect(u, x + w - 8, y - 16 + (track - handle) * bar.top, 8, handle), ...sliced(u, "ui_common_scroll", 0, 8, 0, 8), boxSizing: "border-box" }}
        />
      )}
    </>
  );
}

/**
 * TPopupGachaExchangeConfirm.Initialize (0x4BFFC78): 「引き換えカード確認」, the card at 1.5×, its name and
 * rarity · style · member at 1.4×, 「{引き換えPt.}を消費して … を引き換えますか？」 around them, and the points before → after
 * (UserHaveNum, UserHaveNum − ExchangePrice). No open animation (its popupAnimation is empty).
 */
function ExchangeConfirm({ item, series, index, t, onCancel, onExchange }: {
  item: Item;
  series: number;
  index: GachaIndex;
  t: Strings;
  onCancel: () => void;
  onExchange: () => void;
}) {
  const u = useCanvasUnit();
  const { card, entry } = item;
  const style = styleOf(card);
  const chara = card.m.map((m) => t.memberName(m, index.members[m] ?? "")).join("＆");
  const [before, after] = t.exchangeConfirmText;
  // TextMessage: Text 36 px, line spacing 1.2 (Noto Sans JP's line is 1.448 em: 62.5 units a line), five lines, the
  // middle three left blank for the card's name and info
  const line = 36 * 1.448 * 1.2;
  return (
    <TPopup u={u} w={1062} h={1250} sprite="m" title={t.exchangeConfirmTitle} titleY={71} animate={false} label={t.exchangeConfirmTitle} onBack={onCancel}>
      <div style={{ ...rect(u, 51, 151, 960, 851.3), ...sliced(u, "ui_common_base_gray", 28, 28, 28, 28), boxSizing: "border-box" }} />
      {/* CardView: centre-anchored at (−119, 440), pivot top left, scale 1.5 */}
      <CardArt u={u} scale={1.5} series={series} card={card} x={531 - 119} y={625 - 440} />
      <Label style={{ ...JP, ...rect(u, 81, 548, 900, line), fontWeight: 400, fontSize: 36 * u }}>{before}</Label>
      <Label style={{ ...JP, ...rect(u, 81, 548 + line * 4, 900, line), fontWeight: 400, fontSize: 36 * u }}>{after}</Label>
      {/* CardName: 680 × 64 at 1.4× from (−471, −613.22), centred */}
      <Label style={{ ...JP, ...rect(u, 60, 613.22, 680 * 1.4, 64 * 1.4), color: "#73A1FF", fontSize: fit(card.name, 36, 16, 680) * 1.4 * u }}>{card.name}</Label>
      {/* cardinf: a centred row (spacing 12) of RarityText (30), StyleIcon (36) and CharaName (26), at 1.4× */}
      <div className="absolute flex items-center justify-center" style={{ left: 0, right: 0, top: 710 * u, height: 60 * 1.4 * u, gap: 12 * 1.4 * u }}>
        <span style={{ ...NUM, fontSize: 30 * 1.4 * u, lineHeight: 1 }}>{card.r}</span>
        {style > 0 && <img src={styleIcon(style)} alt="" style={{ width: 36 * 1.4 * u, height: 36 * 1.4 * u }} />}
        <span style={{ ...JP, fontSize: 26 * 1.4 * u, lineHeight: 1, whiteSpace: "nowrap" }}>{chara}</span>
      </div>
      <Label align="right" style={{ ...JP, ...rect(u, 81, 887, 320, 56), fontSize: 36 * u }}>{t.exchangePt}</Label>
      <Label style={{ ...NUM, ...rect(u, 451, 883, 200, 64), fontSize: fit(String(item.have), 46, 26, 200) * u }}>{item.have.toLocaleString()}</Label>
      <img src={ui("ui_gacha_result_10_continue_arrow")} alt="→" style={rect(u, 654, 898, 16 * 1.4, 24 * 1.4)} />
      <Label style={{ ...NUM, ...rect(u, 681, 883, 200, 64), fontSize: fit(String(item.have - entry.price), 46, 26, 200) * u }}>
        {(item.have - entry.price).toLocaleString()}
      </Label>
      <BigButton u={u} x={92} y={1028.1} onClick={onCancel}>{t.cancel}</BigButton>
      <BigButton u={u} x={542} y={1028.1} positive onClick={onExchange}>{t.exchangeDo}</BigButton>
    </TPopup>
  );
}

/**
 * TPopupGachaExchangeReach.Initialize (0x4C02508), from the result (GachaResultNewUI.CheckExchangePointMax, 930 ms in):
 * 「{引き換えPt.}が貯まりました。カードを引き換えますか？(後からでも実行できます)」 and the points after the pull
 * (ExchangePointAfter); キャンセル closes it, 「カード引き換えへ」 goes to the top screen's exchange list
 * (OnGoTopToExchange). TPopupGachaExchangeMax, its locked twin, never shows: ExchangePointLockFlag is 0 on every banner.
 */
export function ExchangeReach({ points, t, onCancel, onExchange }: { points: number; t: Strings; onCancel: () => void; onExchange: () => void }) {
  const u = useCanvasUnit();
  return (
    <TPopup u={u} w={1062} h={862} sprite="m" title={t.reachTitle} titleY={68} animate onWindow label={t.reachTitle} onBack={onCancel}>
      {/* Body: 128 narrower, 424 shorter, 52 above the middle */}
      <div style={{ ...rect(u, 64, 160, 934, 438), ...sliced(u, "ui_common_base_gray", 28, 28, 28, 28), boxSizing: "border-box" }} />
      <span
        className="absolute flex items-center justify-center whitespace-pre-line text-center"
        style={{ ...JP, ...rect(u, 81, 180, 900, 220), fontSize: 36 * u, lineHeight: 1.448 }}
      >
        {t.reachText}
      </span>
      <Label align="left" style={{ ...JP, ...rect(u, 321, 458, 500, 64), fontSize: 36 * u }}>{t.exchangePt}</Label>
      <Label align="left" style={{ ...NUM, ...rect(u, 531, 458, 200, 64), fontSize: 46 * u }}>{points.toLocaleString()}</Label>
      {/* Footer: HorizontalLayoutGroup, padding 32 / 64, two 428 × 158 buttons each centred in half the row */}
      <BigButton u={u} x={24 + 32 + 237.5 - 214} y={862 - 304 + 64} onClick={onCancel}>{t.cancel}</BigButton>
      <BigButton u={u} x={24 + 32 + 475 + 237.5 - 214} y={862 - 304 + 64} positive onClick={onExchange}>{t.reachGo}</BigButton>
    </TPopup>
  );
}
