import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { cardArt, cardFrame, itemFrame, itemIcon, type GachaCard, type GachaIndex, type SelectTicket } from "./catalog";
import { cardHover, hideCardHover } from "./CardViewer";
import { CardCorner } from "./CardCorner";
import { styleIcon, styleOf } from "./GameExchange";
import { useEscape } from "./escape";
import type { GachaSave } from "./state";
import type { Strings } from "./strings";
import { BigButton, FOCUS, fit, JP, Label, NUM, rect, sliced, stretchedInsets, TPopup, ui, useCanvasUnit, type StretchedRect } from "./TPopup";

/**
 * The game's select-ticket exchange (docs/gacha.md, "Select tickets"): the shop's セレクトチケット交換所 (shop 7001,
 * ShopType 8), where the tickets were used. The gacha screen listed a ticket too, but its only button went to the shop
 * (GachaTopUI.OnButtonBuySelectTicket 0x4BDC41C → SceneChanger.ChangeScene(18)). Three screens, laid out from their
 * prefabs (resources.assets; trees in .inspect-tmp/gacha156/select/trees/) in the game's canvas units:
 *  - TPopupShopItemLayer with the ExchangeSelecTicketScrollView: a row per ticket you hold (ExchangeSelecTicketScrollCell:
 *    its icon, name, 所持数 and 選択), under ShopHeader (the scene title, the shop's banner, the blue
 *    「使用したいセレクトチケットを選択してください。」 band);
 *  - TPopupShopSelectCardLayer (InitAsync 0x410E250): the ticket's name in the band and its cards (CardExchangeScrollCell:
 *    CardView, name, rarity · style · member, 詳細, 引き換え, 未所持), in the masterdata's order;
 *  - TPopupGpExchangeConfirm (InitAsync 0x40F65A0), shared with GP PRIZE: 「セレクトチケット使用確認」, the card,
 *    「セレクトチケットを消費して … を引き替えますか？」, the ticket count before → after, and for a card you have
 *    「※所持済みカードのため、解放 Pt. {n}pt に変換されます。」.
 * 引き換える plays the card's reveal (CardExchangAsync: GetCardAnimationSceneController.PlayCardAnimation) and closes
 * both popups (ClosePopups), back to the ticket list.
 */

const BLUE = "#73A1FF";
const LIST_BG = "#F7F8F8";

/** The scroll views' spacing (−4: the cells overlap their 12-unit margins a little). */
function Spaced({ u, first, children }: { u: number; first: boolean; children: ReactNode }) {
  return <div className="shrink-0" style={{ marginTop: first ? 0 : -4 * u }}>{children}</div>;
}

/** ProceduralImage + FreeModifier (radius 20): the white rounded cell, over its #00000014 shadow, 12 in from the cell. */
function CellBack({ u }: { u: number }) {
  return <div className="absolute bg-white" style={{ ...rect(u, 12, 12, 1000, 0), bottom: 12 * u, height: "auto", borderRadius: 20 * u, boxShadow: `0 0 ${6 * u}px rgba(0,0,0,0.08)` }} />;
}

/** CommonItemIcon: the item in its rarity frame, inset 6.25 % (IconBaseItem: Frame, Item). */
function ItemIcon({ u, ticket, x, y, size }: { u: number; ticket: SelectTicket; x: number; y: number; size: number }) {
  return (
    <div style={rect(u, x, y, size, size)}>
      <img src={assetUrl(itemFrame(ticket.r))} alt="" className="absolute inset-0 h-full w-full" />
      <img src={assetUrl(itemIcon(ticket.item))} alt="" className="absolute" style={{ inset: `${6.25}%`, width: "87.5%", height: "87.5%" }} />
    </div>
  );
}

/** CardView in a list (156 × 214, radius 12): the middle-vertical art, its frame and the corner. */
function CardArt({ u, series, card, x, y, w, h }: { u: number; series: number; card: GachaCard; x: number; y: number; w: number; h: number }) {
  return (
    <div style={{ ...rect(u, x, y, w, h), borderRadius: 12 * u }} className="overflow-hidden" {...cardHover(series)}>
      <img src={assetUrl(cardArt(series))} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
      <img src={assetUrl(cardFrame(card))} alt="" loading="lazy" className="absolute inset-0 h-full w-full" />
      <CardCorner sk={card.sk} mood={card.md} ap={card.ap} />
    </div>
  );
}

/** ui_common_btn_160x70_positive, 186 × 96, its text 30 px white (TextTemp / TextDetailsView / TextExchange). */
/** ui_common_btn_160x70_positive (186 × 96), its label TMP Center / Middle in its prefab's rect (`rt`; filling the button by
 * default, as CardExchangeScrollCell's 詳細 / 引き換え do). */
function ShopButton({ u, x, y, rt = [0, 0, 0, 0], disabled, onClick, children }: { u: number; x: number; y: number; rt?: StretchedRect; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`transition enabled:active:scale-95 disabled:opacity-50 ${FOCUS}`}
      style={{ ...rect(u, x, y, 186, 96), background: `url("${ui("ui_common_btn_160x70_positive")}") center / 100% 100% no-repeat` }}
    >
      <Label style={{ ...JP, ...stretchedInsets(u, rt), color: "#F7F8F8", fontSize: 30 * u }}>{children}</Label>
    </button>
  );
}

/** a ticket row's height: the game's 267, plus the simulator's line saying where the ticket came from */
const TICKET_H = 267 + 40;

/**
 * ExchangeSelecTicketScrollCell (1024 × 267; UpdateContent 0x40C2694): icon, name, 所持数, 選択. The game listed only the
 * tickets you held; here every ticket is listed, and with none held the row has the simulator's own 受け取る beside
 * 所持数 (one ticket a tap; the game gave them out as rewards, gifts and packs) and 選択 waits, greyed. Under it, one line
 * says where the game's data has the ticket come from.
 */
function TicketCell({ u, ticket, held, from, t, onChoose, onTake }: {
  u: number;
  ticket: SelectTicket;
  held: number;
  from: string;
  t: Strings;
  onChoose: () => void;
  onTake: () => void;
}) {
  return (
    <div className="relative shrink-0" style={{ width: 1024 * u, height: TICKET_H * u }}>
      <CellBack u={u} />
      {/* ItemIconCommon: 120 × 120 at x 52, centred on the game's 267 */}
      <ItemIcon u={u} ticket={ticket} x={52} y={73.5} size={120} />
      {/* TextItemName: 560.91 × 86 at (212, 40), TMP auto 20–32, #73A1FF, top left, two lines */}
      <span
        className="absolute overflow-hidden"
        style={{ ...JP, ...rect(u, 212, 40, 560.91, 86), color: BLUE, fontSize: Math.min(32, Math.max(20, (560.91 * 2) / [...ticket.name].length)) * u, lineHeight: 1.3 }}
      >
        {ticket.name}
      </span>
      {/* PayItem: ui_common_base_gray (sliced 28), 320 × 77 at (212, bottom 44): 所持数 and the count */}
      <div style={{ ...rect(u, 212, 267 - 44 - 77, 320, 77), ...sliced(u, "ui_common_base_gray", 28, 28, 28, 28), boxSizing: "border-box" }}>
        <Label align="left" style={{ ...JP, position: "absolute", left: 25 * u - 28 * u, top: -28 * u, bottom: -28 * u, fontSize: 26 * u }}>{t.selectHeld}</Label>
        <Label align="right" style={{ ...JP, position: "absolute", right: 25 * u - 28 * u, top: -28 * u, bottom: -28 * u, fontSize: 32 * u }}>{held}</Label>
      </div>
      {held < 1 && (
        // ours: take one (the exchange's 140 × 80 button, beside 所持数)
        <button
          type="button"
          onClick={onTake}
          aria-label={`${t.selectTake}: ${ticket.name}`}
          className={`transition active:scale-95 ${FOCUS}`}
          style={{ ...rect(u, 212 + 320 + 16, 267 - 44 - 77 - 1.5, 150, 80), background: `url("${ui("ui_common_btn_140x80_positive")}") center / 100% 100% no-repeat` }}
        >
          <Label style={{ ...JP, position: "absolute", inset: 0, color: "#F7F8F8", fontSize: 26 * u }}>{t.selectTake}</Label>
        </button>
      )}
      {/* ButtonExchange: 186 × 96, right 40, its top 40 above the ShopItem panel's middle */}
      {/* ExchangeSelecTicketScrollCell's TextTemp: pos (2.5, 0), size (−5, 0), 2.5 units right of the centre */}
      <ShopButton u={u} x={1024 - 40 - 186} y={81.5} rt={[2.5, 0, -5, 0]} disabled={held < 1} onClick={onChoose}>{t.selectChoose}</ShopButton>
      <span className="absolute truncate" style={{ ...JP, left: 52 * u, right: 52 * u, top: 248 * u, fontSize: Math.max(10, 24 * u), lineHeight: `${36 * u}px`, color: "#8A969D" }}>
        {from}
      </span>
    </div>
  );
}

/** CardExchangeScrollCell (1024 × 307; UpdateContent 0x40C1638): CardView, name, rarity · style · member, 詳細, 引き換え, 未所持. */
function CardCell({ u, series, card, owned, index, t, onDetail, onExchange }: {
  u: number;
  series: number;
  card: GachaCard;
  owned: boolean;
  index: GachaIndex;
  t: Strings;
  onDetail: () => void;
  onExchange: () => void;
}) {
  const style = styleOf(card);
  const chara = card.m.map((m) => t.memberName(m, index.members[m] ?? "")).join("＆");
  return (
    <div className="relative shrink-0" style={{ width: 1024 * u, height: 307 * u }}>
      <CellBack u={u} />
      <CardArt u={u} series={series} card={card} x={42} y={46.5} w={156} h={214} />
      {/* Context: 540 wide from x 228, 32 down; a column (spacing 20) of CardName (30 px, #73A1FF) and the rarity row */}
      <div className="absolute flex flex-col" style={{ left: 228 * u, top: 32 * u, width: 540 * u, gap: 20 * u }}>
        <span style={{ ...JP, color: BLUE, fontSize: 30 * u, lineHeight: 1.3 }}>{card.name}</span>
        <span className="flex items-center" style={{ gap: 10 * u, height: 36 * u }}>
          <span style={{ ...NUM, fontSize: 34 * u, lineHeight: 1, minWidth: 50 * u }}>{card.r}</span>
          {style > 0 && <img src={styleIcon(style)} alt="" style={{ width: 36 * u, height: 36 * u }} />}
          <span className="truncate" style={{ ...JP, fontSize: 25 * u, lineHeight: 1 }}>{chara}</span>
        </span>
      </div>
      <ShopButton u={u} x={1024 - 40 - 186} y={62} onClick={onDetail}>{t.details}</ShopButton>
      <ShopButton u={u} x={1024 - 40 - 186} y={307 - 61 - 96} onClick={onExchange}>{t.exchangeButton}</ShopButton>
      {!owned && <img src={ui("ui_common_mishoji_batch")} alt={t.notOwned} style={rect(u, 1024 - 40 - 100, 307 - 61 + 10.2 - 32, 100, 32)} />}
    </div>
  );
}

/* Escape closes the top screen only (the game's Back): the card list over the ticket list, or the shop; a TPopup or the
   card viewer over them takes it first (escape.ts). */
export function SelectTicketShop({ tickets, index, save, t, gachaTitle, onClose, onBack = onClose, onTake, viewer, onExchange }: {
  tickets: SelectTicket[];
  index: GachaIndex;
  save: GachaSave;
  t: Strings;
  /** a gacha's title, for a ticket that was a pull-count prize */
  gachaTitle: (id: number) => string;
  onClose: () => void;
  /** the back arrow and Escape at the ticket list: back to the shop list when it was opened from there (else onClose) */
  onBack?: () => void;
  /** the simulator's own: take one of a ticket (the game gave them out) */
  onTake: (ticket: SelectTicket) => void;
  /** the card viewer, with the list's ‹ › and 引き換え (TPopupGpExchangeCardDetailUI in the game) */
  viewer: (p: { series: number; onClose: () => void; nav: { prev: () => void; next: () => void }; action: { label: string; disabled: boolean; onClick: () => void } }) => ReactNode;
  onExchange: (ticket: SelectTicket, series: number) => void;
}) {
  const u = useCanvasUnit();
  const [open, setOpen] = useState<SelectTicket | null>(null);
  const [detailAt, setDetailAt] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<{ series: number; from: number | null } | null>(null);
  // the game listed the tickets you held (SelectTicketExchangeGetList), in the server's order: here all of them, in the
  // masterdata's
  const cards = open ? open.cards.filter((s) => index.cards[s]) : [];
  useEscape(() => (open ? setOpen(null) : onBack()), detailAt === null && !confirm);
  useEffect(() => hideCardHover, [open]);

  const column: CSSProperties = { width: 1080 * u, background: LIST_BG, translate: "calc(var(--gacha-popup-x, 50vw) - 50vw) 0" };
  return (
    <div className="absolute inset-0 z-30 flex justify-center bg-black/60">
      <div role="dialog" aria-modal="true" aria-label={t.selectShop} data-select-shop="" className="relative h-full overflow-hidden" style={column}>
        {/* ShopHeader's banner: image_shop_banner_7001 (1600 × 380, centred), 100 down */}
        <img src={assetUrl("/assets/gacha/shop/7001.webp")} alt="" className="absolute max-w-none" style={rect(u, (1080 - 1600) / 2, 100, 1600, 380)} />
        {/* SceneTitle: ui_common_title_bg (its right 200 sliced), 「セレクトチケット交換所」 42 px white */}
        <div
          className="absolute inset-x-0 top-0 flex items-center"
          style={{ height: 100 * u, borderStyle: "solid", borderWidth: `0 ${200 * u}px 0 0`, borderImage: `url("${ui("ui_common_title_bg")}") 0 200 0 0 fill / 0 ${200 * u}px 0 0 stretch` }}
        >
          <button type="button" onClick={() => (open ? setOpen(null) : onBack())} aria-label={open || onBack !== onClose ? t.menuBack : t.close} title={open || onBack !== onClose ? t.menuBack : t.close} className={`flex items-center justify-center text-white ${FOCUS}`} style={{ width: 90 * u, height: 100 * u }}>
            <ChevronLeft size={Math.max(18, 48 * u)} />
          </button>
          <span className="font-jp text-white" style={{ fontSize: 42 * u, fontWeight: 500 }}>{t.selectShop}</span>
        </div>
        {/* the site's: close the whole exchange (the back arrow steps back a level), the game's close disc
            (ui_profile_btn_close, 100 × 100) at 84 units in the title bar's right end */}
        <button
          type="button"
          onClick={onClose}
          aria-label={t.close}
          title={t.close}
          className={`absolute flex items-center justify-center rounded-full transition active:scale-95 ${FOCUS}`}
          style={{ right: 14 * u, top: 8 * u, width: 84 * u, height: 84 * u, filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.2))" }}
        >
          <img src={ui("ui_profile_btn_close")} alt="" style={{ width: 84 * u, height: 84 * u }} />
        </button>
        {/* Btns: selectticketbanner (the list) or selectticketNamebanner (a ticket's cards), #73A1FF, 88 high, 480 down */}
        <div className="absolute inset-x-0 flex items-center justify-center" style={{ top: 480 * u, height: 88 * u, background: BLUE }}>
          <span className="truncate text-center" style={{ ...JP, color: "#fff", fontSize: (open ? fit(open.name, 32, 20, 960) : 32) * u, padding: `0 ${60 * u}px` }}>
            {open ? open.name : t.selectPick}
          </span>
        </div>
        {/* the scroll view: from 604 (the ticket list) or 598 (the cards) down, cells 263 (here 303, with the source line) / 303 apart (cellSize + spacing −4),
            30 of padding after the last */}
        <div
          key={open?.id ?? "list"}
          className="absolute inset-x-0 bottom-0 flex flex-col items-center overflow-y-auto overscroll-contain"
          style={{ top: (open ? 598 : 604) * u, paddingBottom: `calc(${30 * u}px + env(safe-area-inset-bottom))` }}
        >
          {open
            ? cards.map((s, i) => (
                <Spaced key={s} u={u} first={i === 0}>
                <CardCell
                  key={s}
                  u={u}
                  series={s}
                  card={index.cards[s]}
                  owned={String(s) in save.owned}
                  index={index}
                  t={t}
                  onDetail={() => setDetailAt(i)}
                  onExchange={() => setConfirm({ series: s, from: null })}
                />
                </Spaced>
              ))
            : tickets.map((tk, i) => (
                <Spaced key={tk.id} u={u} first={i === 0}>
                  <TicketCell
                    u={u}
                    ticket={tk}
                    held={save.items[tk.item] ?? 0}
                    from={tk.from ? tk.from.map((src) => t.selectFrom(src, gachaTitle)).join(" / ") : t.selectFromUnknown}
                    t={t}
                    onChoose={() => setOpen(tk)}
                    onTake={() => onTake(tk)}
                  />
                </Spaced>
              ))}
        </div>
      </div>
      {open && detailAt !== null && cards[detailAt] !== undefined &&
        viewer({
          series: cards[detailAt],
          onClose: () => setDetailAt(null),
          nav: {
            prev: () => setDetailAt((i) => (i === null ? i : (i - 1 + cards.length) % cards.length)),
            next: () => setDetailAt((i) => (i === null ? i : (i + 1) % cards.length)),
          },
          action: {
            label: t.exchangeButton,
            disabled: false,
            onClick: () => {
              setConfirm({ series: cards[detailAt], from: detailAt });
              setDetailAt(null);
            },
          },
        })}
      {open && confirm && (
        <SelectConfirm
          ticket={open}
          held={save.items[open.item] ?? 0}
          series={confirm.series}
          card={index.cards[confirm.series]}
          owned={String(confirm.series) in save.owned}
          index={index}
          t={t}
          onCancel={() => {
            setDetailAt(confirm.from);
            setConfirm(null);
          }}
          onExchange={() => {
            setConfirm(null);
            onExchange(open, confirm.series);
          }}
        />
      )}
    </div>
  );
}

/** TPopupGpExchangeConfirm for a select ticket (1002 × 1256; InitAsync 0x40F65A0, Create 0x40F97D4). */
function SelectConfirm({ ticket, held, series, card, owned, index, t, onCancel, onExchange }: {
  ticket: SelectTicket;
  held: number;
  series: number;
  card: GachaCard;
  owned: boolean;
  index: GachaIndex;
  t: Strings;
  onCancel: () => void;
  onExchange: () => void;
}) {
  const u = useCanvasUnit();
  const style = styleOf(card);
  const chara = card.m.map((m) => t.memberName(m, index.members[m] ?? "")).join("＆");
  return (
    <TPopup u={u} w={1002} h={1256} sprite="m" title={t.selectConfirmTitle} titleY={71} animate={false} label={t.selectConfirmTitle} onBack={onCancel}>
      {/* CardView: 204 × 280, 178 down, centred */}
      <CardArt u={u} series={series} card={card} x={(1002 - 204) / 2} y={178} w={204} h={280} />
      {/* TextMessage: 「{0}を消費して」 with TextExchangePointsName's text (shop_select_ticket_item_name) */}
      <Label style={{ ...JP, ...rect(u, 81, 492, 840, 52), fontWeight: 400, fontSize: 36 * u }}>{t.selectSpend(t.selectItem)}</Label>
      <Label style={{ ...JP, ...rect(u, 100, 576, 802, 64), color: BLUE, fontSize: fit(card.name, 36, 18, 802) * u }}>{card.name}</Label>
      {/* cardinf: a centred row (spacing 17) of RarityText (36), StyleIcon (36) and CharaName (32) */}
      <div className="absolute flex items-center justify-center" style={{ left: 21 * u, right: 21 * u, top: 638 * u, height: 60 * u, gap: 17 * u }}>
        <span style={{ ...NUM, fontSize: 36 * u, lineHeight: 1 }}>{card.r}</span>
        {style > 0 && <img src={styleIcon(style)} alt="" style={{ width: 36 * u, height: 36 * u }} />}
        <span style={{ ...JP, fontSize: 32 * u, lineHeight: 1, whiteSpace: "nowrap" }}>{chara}</span>
      </div>
      <Label style={{ ...JP, ...rect(u, 301, 721, 400, 60), fontSize: 36 * u }}>{t.selectAsk}</Label>
      {/* Exchange: ui_common_base_gray, 679 × 70, 824 down: the ticket, セレクトチケット, its count before → after */}
      <div style={{ ...rect(u, (1002 - 679) / 2, 824, 679, 70), ...sliced(u, "ui_common_base_gray", 28, 28, 28, 28), boxSizing: "border-box" }}>
        <div className="absolute" style={{ left: -28 * u, top: -28 * u, width: 679 * u, height: 70 * u }}>
          <ItemIcon u={u} ticket={ticket} x={11} y={11} size={48} />
          <Label align="left" style={{ ...JP, ...rect(u, 72, 7, 320, 56), fontSize: 26 * u }}>{t.selectItem}</Label>
          <Label align="right" style={{ ...NUM, ...rect(u, 451, 14, 80, 42), fontSize: 26 * u }}>{held}</Label>
          <img src={ui("ui_gacha_result_10_continue_arrow")} alt="→" style={rect(u, 558, 23, 16, 24)} />
          <Label align="right" style={{ ...NUM, ...rect(u, 573, 14, 80, 42), fontSize: 26 * u }}>{held - 1}</Label>
        </div>
      </div>
      {owned && <Label style={{ ...JP, ...rect(u, 0, 922, 1002, 60), color: "#FF8ACA", fontSize: fit(t.selectOwnedNote(card.lb), 26, 16, 960) * u }}>{t.selectOwnedNote(card.lb)}</Label>}
      <BigButton u={u} x={92} y={1028.1} onClick={onCancel}>{t.cancel}</BigButton>
      <BigButton u={u} x={542} y={1028.1} positive onClick={onExchange}>{t.exchangeDo}</BigButton>
    </TPopup>
  );
}
