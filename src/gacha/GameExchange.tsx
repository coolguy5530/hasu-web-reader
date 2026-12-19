import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { assetUrl } from "../remoteAssets";
import { cardArt, cardFrame, type GachaBanner, type GachaCard, type GachaDetail, type GachaIndex } from "./catalog";
import { cardHover } from "./CardViewer";
import type { GachaSave } from "./state";
import type { Strings } from "./strings";

/**
 * The game's point exchange (docs/gacha.md, "The exchange"): TPopupGachaExchangeList (1062 × 1722) with a
 * GachaExchangeListItem (924 × 274) per card, TPopupGachaExchangeConfirm (1062 × 1250) over it, and
 * TPopupGachaExchangeReach (1062 × 862) from the result. Layout from their prefab trees
 * (.inspect-tmp/gacha156/phase0/prefab_trees/TPopupGachaExchange*.txt, GachaExchangeListItem.txt), in the game's canvas
 * units (1080 × 1920; `u` is CSS px per unit), drawn with its own sprites (scripts/export_gacha_ui.py → gacha/ui/).
 * Texts are the client's built-in ones (TextManager..cctor, 5.1.0 RVA 0x419E1A8). Rects below are from each popup's top
 * left, y down.
 */

const INK = "#5E6C75";
const ui = (name: string) => assetUrl(`/assets/gacha/ui/${name}.webp`);
const styleIcon = (style: number) => assetUrl(`/assets/gacha/icon/style/${style}.webp`);
const JP: CSSProperties = { fontFamily: '"Noto Sans JP", sans-serif', fontWeight: 500, color: INK };
const NUM: CSSProperties = { fontFamily: "Poppins, sans-serif", fontWeight: 500, color: INK };
/** FOT-RODINPRO-EB (the small buttons' TMP font) isn't a web font: Noto Sans JP Bold stands in */
const RODIN: CSSProperties = { fontFamily: '"Noto Sans JP", sans-serif', fontWeight: 700, color: "#F7F8F8" };
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#73A1FF]";

/** The canvas unit for a popup: the 1080 × 1920 canvas fitted to the window. */
export function useCanvasUnit(): number {
  const [u, setU] = useState(() => Math.min(innerWidth / 1080, innerHeight / 1920));
  useEffect(() => {
    const on = () => setU(Math.min(innerWidth / 1080, innerHeight / 1920));
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  return u;
}

/** A RectTransform from its parent's top left: `x`, `y`, `w`, `h` in units. */
function rect(u: number, x: number, y: number, w: number, h: number): CSSProperties {
  return { position: "absolute", left: x * u, top: y * u, width: w * u, height: h * u };
}

/** A 9-sliced sprite (Image type 1) filling its box; `l t r b` are the sprite's borders (ui.json). */
function sliced(u: number, name: string, l: number, t: number, r: number, b: number): CSSProperties {
  return {
    borderStyle: "solid",
    borderWidth: `${t * u}px ${r * u}px ${b * u}px ${l * u}px`,
    borderImage: `url("${ui(name)}") ${t} ${r} ${b} ${l} fill / ${t * u}px ${r * u}px ${b * u}px ${l * u}px stretch`,
  };
}

/** Unity Text's best fit, roughly: the size at which `text` fits `width` (CJK about 1 em, Latin about 0.6 em). */
function fit(text: string, max: number, min: number, width: number): number {
  let ems = 0;
  for (const ch of text) ems += ch.charCodeAt(0) < 0x2000 ? 0.6 : 1;
  return Math.max(min, Math.min(max, width / Math.max(ems, 1)));
}

/** Centred text in a box (TMP / Text alignment middle-centre unless `align` says otherwise). */
function Label({ style, align = "center", children }: { style: CSSProperties; align?: "left" | "center" | "right"; children: ReactNode }) {
  const justify = align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center";
  return (
    <span style={{ ...style, display: "flex", alignItems: "center", justifyContent: justify, whiteSpace: "nowrap", lineHeight: 1 }}>
      {children}
    </span>
  );
}

/**
 * A white TPopup: the dimmed screen, the popup's sprite sliced to `w × h` (ui_common_popup_l / _m: the blue title band
 * and the drop shadow are in the sprite) and its title in the band. PopupScaleAnimation (the list and reached popups;
 * the confirm has none): alpha 0 → 1 in 0.1 s and scale 0.2 → 1 in 0.2 s, DOTween Ease 12 (OutQuart; 0x45128E8, its
 * fields from the ctor's constants at 0x1AFFE60).
 */
function TPopup({ u, w, h, sprite, title, titleY, animate, label, onBack, children }: {
  u: number;
  w: number;
  h: number;
  sprite: "l" | "m";
  title: string;
  /** the title's centre from the top (TextTitle in ImageTitleBackground) */
  titleY: number;
  animate: boolean;
  label: string;
  onBack: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    if (!animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 100 });
    el.animate([{ transform: "scale(0.2)" }, { transform: "scale(1)" }], { duration: 200, easing: "cubic-bezier(0.25, 1, 0.5, 1)" });
  }, [animate]);
  // ui_common_popup_l: 1062 × 282, borders L64 B88 R240 T136; _m: 1002 × 282, L0 B88 R0 T136 (it stretches across)
  const frame = sprite === "l" ? sliced(u, "ui_common_popup_l", 64, 136, 240, 88) : sliced(u, "ui_common_popup_m", 0, 136, 0, 88);
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60" onClick={onBack}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
        className="relative shrink-0 outline-none"
        style={{ width: w * u, height: h * u }}
      >
        <div className="pointer-events-none absolute inset-0" style={{ ...frame, boxSizing: "border-box" }} />
        <Label style={{ ...JP, ...rect(u, 22, titleY - 32, w - 44, 64), color: "#fff", fontSize: 42 * u }}>{title}</Label>
        {children}
      </div>
    </div>
  );
}

/** ui_common_btn_negative (sliced 56) or ui_common_btn_390x120_positive (simple, 428 × 158), 428 × 158 by default. */
function BigButton({ u, x, y, w = 428, positive, onClick, children }: { u: number; x: number; y: number; w?: number; positive?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`transition active:scale-95 ${FOCUS}`}
      style={{
        ...rect(u, x, y, w, 158),
        ...(positive
          ? { background: `url("${ui("ui_common_btn_390x120_positive")}") center / 100% 100% no-repeat` }
          : { ...sliced(u, "ui_common_btn_negative", 56, 56, 56, 56), boxSizing: "border-box" }),
      }}
    >
      <Label style={{ ...JP, position: "absolute", inset: 0, color: positive ? "#fff" : "#5E6D75", fontSize: 36 * u }}>{children}</Label>
    </button>
  );
}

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
const styleOf = (card: GachaCard) => Number(card.f.split("_")[1]) || 0;

/**
 * CardView (156 × 212): the card's middle-vertical art in its small frame. The game's also has the skill icon and
 * cost, which come from the card's skill data (not in the gacha catalog: left out, as on the result screen).
 */
function CardArt({ u, series, card, style }: { u: number; series: number; card: GachaCard; style: CSSProperties }) {
  return (
    <div style={{ ...style, borderRadius: 8 * u }} className="overflow-hidden" {...cardHover(series)}>
      <img src={assetUrl(cardArt(series))} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
      <img src={assetUrl(cardFrame(card))} alt="" loading="lazy" className="absolute inset-0 h-full w-full" />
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
  const can = item.have >= entry.price && (item.left === null || item.left > 0);
  const style = styleOf(card);
  const chara = card.m.map((m) => t.memberName(m, index.members[m] ?? "")).join("＆");
  return (
    <div className="relative shrink-0" style={{ width: 924 * u, height: 274 * u }}>
      {/* BackgroundImage: ui_common_base_white (sliced 36, a soft shadow round it) tinted #F7F8F8 */}
      <div className="absolute inset-0" style={{ ...sliced(u, "ui_common_base_white", 36, 36, 36, 36), boxSizing: "border-box", filter: "brightness(0.97)" }} />
      <CardArt u={u} series={series} card={card} style={rect(u, 32, 30, 156, 212)} />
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
 * masterdata's (exchangepointrate Id). Its 詳細 opened the game's own card detail screen (GachaExchangeCardDetailUI); here
 * the site's card viewer. 引き換え opens the confirm over the list.
 */
export function ExchangeList({ banner, detail, index, save, t, onClose, onDetail, onExchange }: {
  banner: GachaBanner;
  detail: GachaDetail;
  index: GachaIndex;
  save: GachaSave;
  t: Strings;
  onClose: () => void;
  onDetail: (series: number) => void;
  onExchange: (entry: ExchangeEntry) => void;
}) {
  const u = useCanvasUnit();
  const [confirm, setConfirm] = useState<Item | null>(null);
  const id = banner.exchange?.[0];
  const have = id ? (save.points[id] ?? 0) : 0;
  const items: { series: number; item: Item }[] = detail.exchange.flatMap((entry) => {
    const card = index.cards[entry.card];
    if (!card) return [];
    const used = save.exchanged[`${id}:${entry.card}`] ?? 0;
    return [{ series: entry.card, item: { entry, card, have, left: entry.limit ? Math.max(0, entry.limit - used) : null, owned: String(entry.card) in save.owned } }];
  });

  // Escape (the game's Back) closes the confirm first, then the list
  useEffect(() => {
    if (!confirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setConfirm(null);
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [confirm]);

  return (
    <>
      <TPopup u={u} w={1062} h={1722} sprite="l" title={t.exchangeTitle} titleY={71} animate label={t.exchangeTitle} onBack={onClose}>
        {/* Body: 960 wide, 424 shorter than the popup, 60 above its middle */}
        <div style={{ ...rect(u, 51, 152, 960, 1298), ...sliced(u, "ui_common_base_gray", 28, 28, 28, 28), boxSizing: "border-box" }} />
        <ScrollList u={u} x={51} y={152} w={960} h={1298}>
          {items.map(({ series, item }) => (
            <Cell
              key={series}
              u={u}
              item={item}
              index={index}
              series={series}
              t={t}
              onDetail={() => onDetail(series)}
              onExchange={() => setConfirm(item)}
            />
          ))}
        </ScrollList>
        {/* Footer: 312 high, padding 64, ButtonCancel 518 × 158 centred */}
        <BigButton u={u} x={(1062 - 518) / 2} y={1722 - 312 + 64} w={518} onClick={onClose}>{t.cancel}</BigButton>
      </TPopup>
      {confirm && (
        <ExchangeConfirm
          item={confirm}
          series={confirm.entry.card}
          index={index}
          t={t}
          onCancel={() => setConfirm(null)}
          onExchange={() => onExchange(confirm.entry)}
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
function ScrollList({ u, x, y, w, h, children }: { u: number; x: number; y: number; w: number; h: number; children: ReactNode }) {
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
      <CardArt u={u} series={series} card={card} style={rect(u, 531 - 119, 625 - 440, 156 * 1.5, 212 * 1.5)} />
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
    <TPopup u={u} w={1062} h={862} sprite="m" title={t.reachTitle} titleY={68} animate label={t.reachTitle} onBack={onCancel}>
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
