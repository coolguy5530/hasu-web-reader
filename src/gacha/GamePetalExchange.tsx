import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { CharaIcon } from "./CharaIcon";
import { cardArt, cardFrame, itemIcon, MEMBER_ORDER, type GachaCard, type GachaIndex } from "./catalog";
import { cardHover, hideCardHover } from "./CardViewer";
import { CardCorner } from "./CardCorner";
import { styleIcon, styleOf } from "./GameExchange";
import { useEscape } from "./escape";
import { canExchange, costOf, maxCount, roomFor, unitPrice, type Rates } from "./petal";
import { spentOn } from "./limitBreak";
import type { GachaSave } from "./state";
import type { Strings } from "./strings";
import { BigButton, FOCUS, fit, JP, Label, NUM, rect, sliced, TPopup, ui, useCanvasUnit } from "./TPopup";

/**
 * The game's shop list and its ペタルコイン交換所 (docs/gacha.md, "Petal coin exchange"), laid out from their prefabs
 * (resources.assets; trees in .inspect-tmp/gacha156/petal/trees/) in the game's canvas units:
 *  - ShopList: the shop scene's ShopMenuScrollView, a ShopMenuScrollCell (204 high: the shop's name, 35 px, and its
 *    image_shop_tab_<id>) per shop, in shops.tsv's order; of the game's six (SIsCaストア, ペタルコイン交換所, GP PRIZE交換所,
 *    アイテム交換所, セレクトチケット交換所, ステッカー交換所) the two the simulator has;
 *  - PetalShop: TPopupShopItemLayer with PetalCoinShopView (PetalCoinExchangeShopView.UpdateView 0x40D27B8): the members
 *    down the left (PetalCoinExchangeLeftSectionCell, 120 × 120, ui_shop_frame_choice on the chosen one) and that
 *    member's cards (PetalCoinExchangeItemScrollCell, 284 high: CardView with its 解放Pt. band, name, rarity · style ·
 *    member, the 単価 band, 交換); the coins in the title bar (ShopHeaderView's PetalCoinContents);
 *  - PetalConfirm: TPopupPetalExchangeItemConfirm (1002 × 1002; Init 0x4101C7C): the card, 解放Pt.所持数, MIN / − / the
 *    count / + / MAX, the coins before → after, the 単価 band with its help (TPopupPetalExchangeCostHelp), and
 *    「解放Lv.最大に必要なPt.数まで指定できます。」 at the room's end; OK buys (PetalExchangeSetPurchase).
 * The rules (prices, room, coins) are src/gacha/petal.ts. The game listed the cards the server sent (the player's own);
 * here every card you have, grouped by its members, the site's member badges standing in
 * for the game's character icons.
 */

const BLUE = "#73A1FF";
const LIST_BG = "#F7F8F8";
const PINK = "#FF8ACA";

/** a shop the simulator has, with its shops.tsv id and name */
export type ShopId = 3001 | 7001;

/** The full-screen shop column, centred on the game's frame on a wide screen (as the select-ticket exchange). */
function ShopColumn({ u, label, title, onBack, backLabel, onClose, closeLabel, right, children }: {
  u: number;
  label: string;
  title: string;
  onBack: () => void;
  backLabel: string;
  onClose: () => void;
  closeLabel: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  const column: CSSProperties = { width: 1080 * u, background: LIST_BG, translate: "calc(var(--gacha-popup-x, 50vw) - 50vw) 0" };
  return (
    <div className="absolute inset-0 z-30 flex justify-center bg-black/60">
      <div role="dialog" aria-modal="true" aria-label={label} className="relative h-full overflow-hidden" style={column}>
        {children}
        {/* SceneTitle: ui_common_title_bg (its right 200 sliced), the title 42 px white */}
        <div
          className="absolute inset-x-0 top-0 flex items-center"
          style={{ height: 100 * u, borderStyle: "solid", borderWidth: `0 ${200 * u}px 0 0`, borderImage: `url("${ui("ui_common_title_bg")}") 0 200 0 0 fill / 0 ${200 * u}px 0 0 stretch` }}
        >
          <button type="button" onClick={onBack} aria-label={backLabel} title={backLabel} className={`flex items-center justify-center text-white ${FOCUS}`} style={{ width: 90 * u, height: 100 * u }}>
            <ChevronLeft size={Math.max(18, 48 * u)} />
          </button>
          <span className="font-jp text-white" style={{ fontSize: 42 * u, fontWeight: 500 }}>{title}</span>
        </div>
        {right}
        {/* the site's: close the whole shop, the game's close disc (ui_profile_btn_close) at the title bar's right end */}
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          title={closeLabel}
          className={`absolute flex items-center justify-center rounded-full transition active:scale-95 ${FOCUS}`}
          style={{ right: 14 * u, top: 8 * u, width: 84 * u, height: 84 * u, filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.2))" }}
        >
          <img src={ui("ui_profile_btn_close")} alt="" style={{ width: 84 * u, height: 84 * u }} />
        </button>
      </div>
    </div>
  );
}

/**
 * The shop scene's list (ShopMenuScrollView → ShopMenuScrollCell: ProceduralImage #00000014 shadow, the white cell, the
 * shop's name 35 px at x 40, its image_shop_tab_<id> 190 × 180 at the right; UpdateContent / ShowShopByType open it).
 */
export function ShopList({ t, onOpen, onBack, onClose }: { t: Strings; onOpen: (shop: ShopId) => void; onBack: () => void; onClose: () => void }) {
  const u = useCanvasUnit();
  useEscape(onBack);
  // shops.tsv's DisplayOrder: ペタルコイン交換所 2, セレクトチケット交換所 5
  const shops: [ShopId, string][] = [[3001, t.petalShop], [7001, t.selectShop]];
  return (
    <ShopColumn u={u} label={t.shopList} title={t.shopList} onBack={onBack} backLabel={t.menuBack} onClose={onClose} closeLabel={t.close}>
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center overflow-y-auto overscroll-contain" style={{ top: 100 * u, padding: `${30 * u}px 0` }}>
        {shops.map(([id, name]) => (
          <button
            key={id}
            type="button"
            onClick={() => onOpen(id)}
            data-shop={id}
            className={`relative shrink-0 text-left transition active:scale-[0.98] ${FOCUS}`}
            style={{ width: 1000 * u, height: 204 * u, marginBottom: 24 * u, borderRadius: 20 * u, background: "#fff", boxShadow: `0 0 ${6 * u}px rgba(0,0,0,0.08)` }}
          >
            <Label align="left" style={{ ...JP, position: "absolute", left: 40 * u, top: 0, bottom: 0, right: 230 * u, fontSize: 35 * u }}>{name}</Label>
            <img src={assetUrl(`/assets/gacha/shop/tab_${id}.webp`)} alt="" className="absolute" style={{ right: 0, top: 12 * u, width: 190 * u, height: 180 * u }} />
          </button>
        ))}
      </div>
    </ShopColumn>
  );
}

/** CardView in a list (radius 12): the middle-vertical art, its frame and the corner. */
function CardArt({ u, series, card, x, y, w, h }: { u: number; series: number; card: GachaCard; x: number; y: number; w: number; h: number }) {
  return (
    <div style={{ ...rect(u, x, y, w, h), borderRadius: 12 * u }} className="overflow-hidden" {...cardHover(series)}>
      <img src={assetUrl(cardArt(series))} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
      <img src={assetUrl(cardFrame(card))} alt="" loading="lazy" className="absolute inset-0 h-full w-full" />
      <CardCorner sk={card.sk} mood={card.md} ap={card.ap} />
    </div>
  );
}

/** ObiBackground: ui_shop_list_obi_blue_h38 (sliced 22), 100 × 38, ui_gacha_limitbreak_icon and ×n (the 解放Pt. held). */
function LimitBreakBand({ u, x, y, n, t }: { u: number; x: number; y: number; n: number; t: Strings }) {
  return (
    <div style={{ ...rect(u, x, y, 100, 38), ...sliced(u, "ui_shop_list_obi_blue_h38", 22, 0, 22, 0), boxSizing: "border-box" }}>
      <img src={ui("ui_gacha_limitbreak_icon")} alt="" className="absolute" style={{ left: -22 * u + 4 * u, top: 3 * u, width: 32 * u, height: 32 * u }} />
      <Label style={{ ...NUM, position: "absolute", left: -22 * u + 38 * u, right: -22 * u, top: 0, bottom: 0, fontSize: fit(t.petalCount(n), 25, 14, 60) * u }}>{t.petalCount(n)}</Label>
    </div>
  );
}

/** The pink 単価 band (ui_common_obi_pink_h50, sliced 30): the coin, 「単価」, and the next Pt.'s price beside it. */
function UnitBand({ u, x, y, price, t }: { u: number; x: number; y: number; price: number; t: Strings }) {
  return (
    <div style={{ ...rect(u, x, y, 150, 50), ...sliced(u, "ui_common_obi_pink_h50", 30, 0, 30, 0), boxSizing: "border-box" }}>
      <img src={assetUrl(itemIcon(3007001))} alt="" className="absolute" style={{ left: -30 * u + 20 * u, top: 5 * u, width: 40 * u, height: 40 * u }} />
      <Label style={{ ...JP, position: "absolute", left: -30 * u + 70 * u, top: 4 * u, width: 60 * u, height: 42 * u, color: "#fff", fontSize: 26 * u }}>{t.petalUnit}</Label>
      <Label align="left" style={{ ...NUM, position: "absolute", left: (150 - 30 + 16) * u, top: 0, width: 100 * u, height: 50 * u, fontSize: 36 * u }}>{price}</Label>
    </div>
  );
}

/** ui_common_btn_160x70_positive, 186 × 96, its text 30 px white (交換); greyed (DisableImage) when the row is closed. */
function ExchangeButton({ u, x, y, disabled, onClick, children }: { u: number; x: number; y: number; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`transition enabled:active:scale-95 disabled:opacity-50 disabled:grayscale ${FOCUS}`}
      style={{ ...rect(u, x, y, 186, 96), background: `url("${ui("ui_common_btn_160x70_positive")}") center / 100% 100% no-repeat` }}
    >
      <Label style={{ ...JP, position: "absolute", inset: 0, color: "#F7F8F8", fontSize: 30 * u }}>{children}</Label>
    </button>
  );
}

const CELL_W = 856;
const CELL_H = 284;

/** PetalCoinExchangeItemScrollCell (856 × 284 in the 900-wide list): CardView, name, rarity · style · member, 単価, 交換. */
function PetalCell({ u, series, card, held, spent, bought, coins, rates, index, t, onExchange }: {
  u: number;
  series: number;
  card: GachaCard;
  held: number;
  /** the 解放Pt. its limit breaks have cost (limitBreak.ts spentOn) */
  spent: number;
  bought: number;
  coins: number;
  rates: Rates;
  index: GachaIndex;
  t: Strings;
  onExchange: () => void;
}) {
  const style = styleOf(card);
  const chara = card.m.map((m) => t.memberName(m, index.members[m] ?? "")).join("＆");
  const open = canExchange(rates, bought, roomFor(card.lbMax, held, spent), coins);
  return (
    <div className="relative shrink-0" data-petal-card={series} style={{ width: CELL_W * u, height: CELL_H * u }}>
      {/* Background_Shadow (#00000014) and Background, 12 in, radius 20 */}
      <div className="absolute bg-white" style={{ left: 12 * u, top: 12 * u, right: 12 * u, bottom: 12 * u, borderRadius: 20 * u, boxShadow: `0 0 ${6 * u}px rgba(0,0,0,0.08)` }} />
      {/* CharacterCardImage: 156 × 214 at x 42, centred */}
      <CardArt u={u} series={series} card={card} x={42} y={(CELL_H - 214) / 2} w={156} h={214} />
      <LimitBreakBand u={u} x={42 + 156 - 86} y={(CELL_H - 214) / 2 + 214 - 10.2 - 19} n={held} t={t} />
      {/* Context: from x 228, 408 wide: TextBuyItemName (30 px, #73A1FF), the rarity row, the 単価 band */}
      <div className="absolute flex flex-col" style={{ left: 228 * u, top: 34 * u, width: 408 * u, gap: 14 * u }}>
        <span className="line-clamp-2" style={{ ...JP, color: BLUE, fontSize: 30 * u, lineHeight: 1.25 }}>{card.name}</span>
        <span className="flex items-center" style={{ gap: 10 * u, height: 36 * u }}>
          <span style={{ ...NUM, fontSize: 34 * u, lineHeight: 1, minWidth: 50 * u }}>{card.r}</span>
          {style > 0 && <img src={styleIcon(style)} alt="" style={{ width: 36 * u, height: 36 * u }} />}
          <span className="truncate" style={{ ...JP, fontSize: 26 * u, lineHeight: 1 }}>{chara}</span>
        </span>
      </div>
      <UnitBand u={u} x={228} y={CELL_H - 34 - 50} price={unitPrice(rates, bought + 1)} t={t} />
      {/* ButtonExchange: 186 × 96, 30 from the right, centred */}
      <ExchangeButton u={u} x={CELL_W - 30 - 186} y={(CELL_H - 96) / 2} disabled={!open} onClick={onExchange}>{t.petalExchange}</ExchangeButton>
    </div>
  );
}

/* Escape steps back: the confirm (or its help) first, then the shop to the shop list (escape.ts). */
export function PetalShop({ index, save, t, onBack, onClose, onExchange }: {
  index: GachaIndex;
  save: GachaSave;
  t: Strings;
  /** back to the shop list */
  onBack: () => void;
  onClose: () => void;
  onExchange: (series: number, count: number) => void;
}) {
  const u = useCanvasUnit();
  // the cards you have, by member (a duo or trio card, whose CharactersId is its unit's, under each of its members),
  // members in the site's order, newest card first within one
  const byMember = useMemo(() => {
    const out = new Map<number, number[]>();
    const owned = Object.entries(save.owned).sort((a, b) => b[1] - a[1]).map(([s]) => Number(s));
    for (const s of owned) {
      const card = index.cards[s];
      if (!card || !index.petalRates[card.r] || !card.lbMax) continue;
      for (const m of card.m) {
        const list = out.get(m) ?? [];
        list.push(s);
        out.set(m, list);
      }
    }
    const order = [...MEMBER_ORDER, ...[...out.keys()].filter((m) => !MEMBER_ORDER.includes(m)).sort((a, b) => a - b)];
    return order.filter((m) => out.has(m)).map((m) => [m, out.get(m)!] as const);
  }, [index, save.owned]);
  const [member, setMember] = useState<number | null>(null);
  const chosen = byMember.find(([m]) => m === member) ?? byMember[0];
  const [confirm, setConfirm] = useState<number | null>(null);
  useEscape(onBack, confirm === null);
  useEffect(() => hideCardHover, [member]);

  const coinPill = (
    // ShopHeaderView's PetalCoinContents: ui_gacha_main_button_gatya_base (sliced 40), 200 × 40, the coin at 16, the count
    // right-aligned 20 in; left of the site's close disc here
    <div
      className="absolute"
      aria-label={`${t.petalCoin} ${save.petal.toLocaleString()}`}
      style={{ right: 118 * u, top: 30 * u, width: 240 * u, height: 40 * u, ...sliced(u, "ui_gacha_main_button_gatya_base", 40, 0, 40, 0), boxSizing: "border-box" }}
    >
      <img src={assetUrl(itemIcon(3007001))} alt="" className="absolute" style={{ left: -40 * u + 12 * u, top: 1 * u, width: 38 * u, height: 38 * u }} />
      <Label align="right" style={{ ...NUM, position: "absolute", right: -40 * u + 20 * u, top: 0, height: 40 * u, width: 160 * u, fontSize: fit(save.petal.toLocaleString(), 26, 14, 160) * u }}>
        {save.petal.toLocaleString()}
      </Label>
    </div>
  );
  return (
    <>
      <ShopColumn u={u} label={t.petalShop} title={t.petalShop} onBack={onBack} backLabel={t.menuBack} onClose={onClose} closeLabel={t.close} right={coinPill}>
        {/* ShopHeader's banner: image_shop_banner_3001 (1600 × 380, centred), 100 down */}
        <img src={assetUrl("/assets/gacha/shop/3001.webp")} alt="" className="absolute max-w-none" style={rect(u, (1080 - 1600) / 2, 100, 1600, 380)} />
        {byMember.length === 0 ? (
          <Label style={{ ...JP, position: "absolute", left: 0, right: 0, top: 620 * u, height: 80 * u, fontSize: 32 * u }}>{t.petalNoCards}</Label>
        ) : (
          <>
            {/* LeftSectionView: 180 wide down the left from 480, a 120 × 120 cell per member */}
            <div className="absolute flex flex-col items-center overflow-y-auto overscroll-contain" style={{ left: 0, top: 480 * u, bottom: 0, width: 180 * u, paddingTop: 30 * u, gap: 26 * u }}>
              {byMember.map(([m]) => {
                const on = m === chosen[0];
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMember(m)}
                    aria-pressed={on}
                    aria-label={t.memberName(m, index.members[m] ?? "")}
                    title={t.memberName(m, index.members[m] ?? "")}
                    className={`relative shrink-0 transition active:scale-95 ${FOCUS}`}
                    style={{ width: 120 * u, height: 120 * u, borderRadius: "50%" }}
                  >
                    {/* CommonCharaIcon (120 × 120): the member's mini face in her colour (CharaIcon) */}
                    <span className="absolute inset-0">
                      <CharaIcon chara={m} color={index.colors?.[m]} size={120 * u} box={120} />
                    </span>
                    {on && <img src={ui("ui_shop_frame_choice")} alt="" className="absolute max-w-none" style={{ left: -10 * u, top: -10 * u, width: 140 * u, height: 140 * u }} />}
                  </button>
                );
              })}
            </div>
            {/* PetalCoinExchangeItemScrollView: from x 180 to the right, from 480 + 15 down */}
            <div className="absolute flex flex-col items-center overflow-y-auto overscroll-contain" style={{ left: 180 * u, right: 0, top: 495 * u, bottom: 0, paddingBottom: `calc(${30 * u}px + env(safe-area-inset-bottom))` }}>
              {chosen[1].map((s) => (
                <PetalCell
                  key={s}
                  u={u}
                  series={s}
                  card={index.cards[s]}
                  held={save.lb[s] ?? 0}
                  spent={spentOn(index.cards[s]?.lbc, save.lbLv[s] ?? 0)}
                  bought={save.petalLb[s] ?? 0}
                  coins={save.petal}
                  rates={index.petalRates[index.cards[s].r]}
                  index={index}
                  t={t}
                  onExchange={() => setConfirm(s)}
                />
              ))}
            </div>
          </>
        )}
      </ShopColumn>
      {confirm !== null && index.cards[confirm] && (
        <PetalConfirm
          series={confirm}
          card={index.cards[confirm]}
          held={save.lb[confirm] ?? 0}
          spent={spentOn(index.cards[confirm]?.lbc, save.lbLv[confirm] ?? 0)}
          bought={save.petalLb[confirm] ?? 0}
          coins={save.petal}
          rates={index.petalRates[index.cards[confirm].r]}
          index={index}
          t={t}
          onCancel={() => setConfirm(null)}
          onOk={(count) => {
            setConfirm(null);
            onExchange(confirm, count);
          }}
        />
      )}
    </>
  );
}

/** ui_common_btn_100x100_white (116 × 116) with the plus or minus glyph (32 × 32). */
function StepButton({ u, x, y, glyph, label, disabled, onClick }: { u: number; x: number; y: number; glyph: "plus" | "minus"; label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={`transition enabled:active:scale-95 disabled:opacity-40 ${FOCUS}`}
      style={{ ...rect(u, x, y, 116, 116), background: `url("${ui("ui_common_btn_100x100_white")}") center / 100% 100% no-repeat` }}
    >
      <img src={ui(`ui_common_btn_${glyph}`)} alt="" className="absolute" style={{ left: 42 * u, top: 42 * u, width: 32 * u, height: 32 * u }} />
    </button>
  );
}

/** ui_common_btn_170x100_positive (212 × 144, simple, drawn at 196 × 126; its face centred in it): MIN / MAX. */
function EndButton({ u, x, y, disabled, onClick, children }: { u: number; x: number; y: number; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`transition enabled:active:scale-95 disabled:opacity-50 disabled:grayscale ${FOCUS}`}
      style={{ ...rect(u, x, y, 196, 126), background: `url("${ui("ui_common_btn_170x100_positive")}") center / 100% 100% no-repeat` }}
    >
      {/* MinTxt: stretched over the button (anchors 0–1, no offsets), TMP 36 px, Center / Middle (2 / 512), no margins */}
      <Label style={{ ...JP, position: "absolute", inset: 0, color: "#fff", fontSize: 36 * u }}>{children}</Label>
    </button>
  );
}

/**
 * TPopupPetalExchangeItemConfirm (1002 × 1002, ui_common_popup_m; Init 0x4101C7C): the count starts at 1
 * (defaultValue); + and MAX stop at the room (the 解放Pt. its last limit break still needs) and at the coins
 * (decideButtonEnable 0x4102978, SetExchangeCountMax 0x4103014); − and MIN stop at 1.
 */
function PetalConfirm({ series, card, held, spent, bought, coins, rates, index, t, onCancel, onOk }: {
  series: number;
  card: GachaCard;
  held: number;
  /** the 解放Pt. its limit breaks have cost (limitBreak.ts spentOn) */
  spent: number;
  bought: number;
  coins: number;
  rates: Rates;
  index: GachaIndex;
  t: Strings;
  onCancel: () => void;
  onOk: (count: number) => void;
}) {
  const u = useCanvasUnit();
  const [help, setHelp] = useState(false);
  const room = roomFor(card.lbMax, held, spent);
  const most = maxCount(rates, bought, room, coins);
  const [count, setCount] = useState(Math.min(1, most));
  const cost = costOf(rates, bought, count);
  const atRoom = count >= room;
  const style = styleOf(card);
  const chara = card.m.map((m) => t.memberName(m, index.members[m] ?? "")).join("＆");
  return (
    <>
      <TPopup u={u} w={1002} h={1002} sprite="m" title={t.petalConfirmTitle} titleY={68} animate={false} label={t.petalConfirmTitle} onBack={onCancel}>
        {/* CardImage: 156 × 212 at (81, 151), its 解放Pt. band */}
        <CardArt u={u} series={series} card={card} x={81} y={151} w={156} h={212} />
        <LimitBreakBand u={u} x={81 + 78 - 8} y={151 + 106 + 94 - 19} n={held} t={t} />
        {/* CardName: 40 px at (281, 151), 640 wide; CardRareName under it: rarity (34), style (36), member (30) */}
        <span className="absolute line-clamp-2" style={{ ...JP, left: 281 * u, top: 151 * u, width: 640 * u, color: BLUE, fontSize: fit(card.name, 40, 26, 1280) * u, lineHeight: 1.2 }}>{card.name}</span>
        <div className="absolute flex items-center" style={{ left: 281 * u, top: 248 * u, width: 640 * u, height: 52 * u, gap: 10 * u }}>
          <span style={{ ...NUM, fontSize: 34 * u, lineHeight: 1, minWidth: 70 * u }}>{card.r}</span>
          {style > 0 && <img src={styleIcon(style)} alt="" style={{ width: 36 * u, height: 36 * u }} />}
          <span className="truncate" style={{ ...JP, fontSize: 30 * u, lineHeight: 1 }}>{chara}</span>
        </div>
        {/* Posses: ui_common_obi_gray_h48 (sliced 22), 460 × 60 at (281, 306): the icon, 解放Pt.所持数, the count */}
        <div style={{ ...rect(u, 281, 306, 460, 60), ...sliced(u, "ui_common_obi_gray_h48", 22, 0, 22, 0), boxSizing: "border-box" }}>
          <img src={ui("ui_gacha_limitbreak_icon")} alt="" className="absolute" style={{ left: -2 * u, top: 10 * u, width: 40 * u, height: 40 * u }} />
          <Label align="left" style={{ ...JP, position: "absolute", left: 48 * u, top: 0, height: 60 * u, fontSize: 26 * u }}>{t.petalHeld}</Label>
          <Label align="right" style={{ ...NUM, position: "absolute", right: -2 * u, top: 0, height: 60 * u, width: 204 * u, fontSize: 36 * u }}>
            {held.toLocaleString()}
          </Label>
        </div>
        {/* Num (937.1 × 96, its top left at 92.65, 403; children from its middle, y 451):
            ButtonMin 196 × 126, pivot (0.5, 0) at (59, −48) from the left middle: 53.65, 373;
            MinusButton 116 × 116 centred at (−263.2, 14) from the centre (561.2): 240, 379;
            TextBuyCount 240 × 85, pivot (0.5, 0) at (−60.7, −21.9): 380.5, 387.9, Poppins 93.45 Center / Middle;
            AddButton 116 × 116 centred at (137.5, 14): 640.7, 379;
            ButtonMax 196 × 126, pivot (0, 0) at (−282, −48) from the right middle: 747.75, 373 */}
        <EndButton u={u} x={53.65} y={373} disabled={count <= 1} onClick={() => setCount(Math.min(1, most))}>{t.petalMin}</EndButton>
        <StepButton u={u} x={240} y={379} glyph="minus" label="−" disabled={count <= 1} onClick={() => setCount((c) => Math.max(1, c - 1))} />
        <Label style={{ ...NUM, ...rect(u, 380.5, 387.9, 240, 85), fontWeight: 400, fontSize: 93.45 * u }}>{count}</Label>
        <StepButton u={u} x={640.7} y={379} glyph="plus" label="+" disabled={count >= most} onClick={() => setCount((c) => Math.min(most, c + 1))} />
        <EndButton u={u} x={747.75} y={373} disabled={count >= most} onClick={() => setCount(most)}>{t.petalMax}</EndButton>
        {/* NeedItem: ui_common_popup_gray_obi (sliced 24 / 22), 100 high at 544, from x 105 to 75 from the right: the coin,
            ペタルコイン, before → after */}
        <div style={{ ...rect(u, 105, 544, 822, 100), ...sliced(u, "ui_common_popup_gray_obi", 24, 22, 24, 22), boxSizing: "border-box" }}>
          <img src={assetUrl(itemIcon(3007001))} alt="" className="absolute" style={{ left: 6 * u, top: 4 * u, width: 48 * u, height: 48 * u }} />
          <Label align="left" style={{ ...JP, position: "absolute", left: 66 * u, top: -22 * u, height: 100 * u, fontSize: 34 * u }}>{t.petalCoin}</Label>
          <Label align="right" style={{ ...NUM, position: "absolute", right: -4 * u, top: -22 * u, height: 100 * u, width: 420 * u, fontSize: 34 * u, gap: 14 * u }}>
            <span>{coins.toLocaleString()}</span>
            <img src={ui("ui_gacha_result_10_continue_arrow")} alt="→" style={{ width: 16 * u, height: 24 * u }} />
            <span>{(coins - cost).toLocaleString()}</span>
          </Label>
        </div>
        {/* CostAndHelp: 300 × 50 from (601, 664): the 単価 band (the last chosen Pt.'s price: the cell's 単価 at a count of
            1, the top tier's reached as the count climbs) and the help button
            (ui_profile_btn_detail, 70 × 70, 26 in from its right end) */}
        <UnitBand u={u} x={601} y={664} price={unitPrice(rates, bought + Math.max(1, count))} t={t} />
        <button type="button" onClick={() => setHelp(true)} aria-label={t.petalHelp} title={t.petalHelp} className={`absolute transition active:scale-95 ${FOCUS}`} style={rect(u, 601 + 300 - 26 - 35, 654, 70, 70)}>
          <img src={ui("ui_profile_btn_detail")} alt="" style={{ width: 70 * u, height: 70 * u }} />
        </button>
        {/* LimitMessage: at the room's end, the attention icon and the message */}
        {atRoom && (
          // LimitMessage: the attention icon (40 × 40, its centre −332, −248 from the popup's centre) and MessageText
          // (678.93 × 50, centred on 30, −244.71): 720.7–770.7 from the top, over the Footer's padding, above the buttons
          <div className="absolute flex items-center" style={{ left: 149 * u, width: (40 + 2.5 + 678.93) * u, top: 720.7 * u, height: 50 * u, gap: 2.5 * u }}>
            <img src={ui("ui_common_icon_attention")} alt="" style={{ width: 40 * u, height: 40 * u }} />
            <span style={{ ...JP, color: PINK, fontSize: fit(t.petalLimit, 30, 16, 678.93) * u, whiteSpace: "nowrap" }}>{t.petalLimit}</span>
          </div>
        )}
        {/* Footer: 954 wide at the bottom, 304 high, a row (padding 32 / 64, expanded) of two 428 × 158 buttons */}
        <BigButton u={u} x={24 + 32 + (445 - 428) / 2} y={762} onClick={onCancel}>{t.cancel}</BigButton>
        <BigButton u={u} x={24 + 32 + 445 + (445 - 428) / 2} y={762} positive disabled={count < 1 || cost > coins} onClick={() => onOk(count)}>OK</BigButton>
      </TPopup>
      {help && <CostHelp rates={rates} t={t} onClose={() => setHelp(false)} />}
    </>
  );
}

/**
 * TPopupPetalExchangeCostHelp (1002 × 982, ui_common_popup_m): 解放Pt.単価, TextBody (840 × 120, ending 271 down: the rule),
 * ItemBody (ui_common_base_gray, 900 × 410, centred) with five rows (ReleasePoint1–5, 900 × 50, 40 + 70·i down): the pink
 * 解放Pt.購入数 band (240 × 50 at 40, a white note and the label), the range (36 px at 300), the pink 単価 band (130 × 50
 * at 550, the coin), the price (36 px at 690); and OK (ui_common_btn_negative, 598 × 158) in the Footer at the bottom.
 */
function CostHelp({ rates, t, onClose }: { rates: Rates; t: Strings; onClose: () => void }) {
  const u = useCanvasUnit();
  const W = 1002;
  const H = 982;
  const body = { x: (W - 900) / 2, y: (H - 410) / 2 };
  return (
    <TPopup u={u} w={W} h={H} sprite="m" title={t.petalHelpTitle} titleY={68} animate label={t.petalHelpTitle} onBack={onClose}>
      <span className="absolute flex items-center justify-center whitespace-pre-line text-center" style={{ ...JP, ...rect(u, (W - 840) / 2, 271 - 120, 840, 120), fontSize: 30 * u, lineHeight: 1.5 }}>
        {t.petalHelpText}
      </span>
      <div style={{ ...rect(u, body.x, body.y, 900, 410), ...sliced(u, "ui_common_base_gray", 28, 28, 28, 28), boxSizing: "border-box" }}>
        {rates.slice(0, 5).map(([lo, hi, price], i) => (
          <div key={lo} className="absolute" style={{ left: -28 * u, top: (40 + 70 * i - 28) * u, width: 900 * u, height: 50 * u }}>
            <div style={{ ...rect(u, 40, 0, 240, 50), ...sliced(u, "ui_common_obi_pink_h50", 30, 0, 30, 0), boxSizing: "border-box" }}>
              <img src={ui("ui_sukusute_icon_onpu_white")} alt="" className="absolute" style={{ left: (10 - 30) * u, top: 5 * u, width: 33 * u, height: 40 * u }} />
              <Label align="left" style={{ ...JP, position: "absolute", left: (54 - 30) * u, top: 4 * u, width: 180 * u, height: 42 * u, color: "#fff", fontSize: fit(t.petalHelpCount, 26, 16, 180) * u }}>{t.petalHelpCount}</Label>
            </div>
            <Label align="left" style={{ ...NUM, ...rect(u, 300, 0, 200, 50), fontSize: 36 * u }}>{t.petalRange(lo, hi)}</Label>
            <div style={{ ...rect(u, 550, 0, 130, 50), ...sliced(u, "ui_common_obi_pink_h50", 30, 0, 30, 0), boxSizing: "border-box" }}>
              <img src={assetUrl(itemIcon(3007001))} alt="" className="absolute" style={{ left: (10 - 30) * u, top: 5 * u, width: 40 * u, height: 40 * u }} />
              <Label style={{ ...JP, position: "absolute", left: (56 - 30) * u, top: 4 * u, width: 60 * u, height: 42 * u, color: "#fff", fontSize: 26 * u }}>{t.petalUnit}</Label>
            </div>
            <Label align="left" style={{ ...NUM, ...rect(u, 690, 0, 120, 50), fontSize: 36 * u }}>{price}</Label>
          </div>
        ))}
      </div>
      {/* Footer: its bottom 9 up (pos 0, −482 from the centre), padding top 64: OK from 743 down */}
      <BigButton u={u} x={(W - 598) / 2} y={H - 9 - 304 + 64} w={598} onClick={onClose}>OK</BigButton>
    </TPopup>
  );
}
