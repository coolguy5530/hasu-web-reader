import type { CSSProperties } from "react";
import { assetUrl } from "../remoteAssets";
import type { SelectTicketEntry } from "./catalog";
import type { Strings } from "./strings";
import { BigButton, JP, rect, sliced, TPopup, useCanvasUnit } from "./TPopup";

/**
 * A select ticket's entry on the gacha's top screen (GachaInfoData InfoType 1; docs/gacha.md "Select tickets"): where a
 * gacha has its pull buttons, GroupSelectGachaSalesPeriodButtons (880 × 320 at the same place) holds one button,
 * GachaSelectButtonShop (GachaTopUI.SetGachaButton 0x4BDB724 shows it while the server says IsSaleSelectTicket, which no
 * dump has: shown here always). In the game it went to the shop to buy the ticket (OnButtonBuySelectTicket 0x4BDC41C →
 * SceneChanger.ChangeScene(18)); here it opens the select-ticket exchange, where its 受け取る hands one out.
 */

const ui = (name: string) => assetUrl(`/assets/gacha/ui/${name}.webp`);

/** GachaSelectButtonShop: ButtonOn (ui_gacha_main_money_card_base, 280 × 280) and its ImageTitle
 * (ui_gacha_main_money_text04, 「セレクトチケットを購入」, 160 × 112 at its centre), in a 290 × 320 cell. */
export function ShopButton({ u, t, onClick }: { u: number; t: Strings; onClick: () => void }) {
  return (
    <div className="relative shrink-0" style={{ width: 290 * u, height: 320 * u }}>
      <button
        type="button"
        onClick={onClick}
        aria-label={t.ticketShop}
        title={t.ticketShop}
        className="absolute bottom-0 left-1/2 -translate-x-1/2 rounded-full transition active:scale-95 hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        style={{ width: 280 * u, height: 280 * u, backgroundImage: `url("${ui("ui_gacha_main_money_card_base")}")`, backgroundSize: "100% 100%" }}
      >
        <img src={ui("ui_gacha_main_money_text04")} alt="" className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ width: 160 * u, height: 112 * u }} />
      </button>
    </div>
  );
}

/**
 * 説明 (ButtonGachaDescription, which SetGachaInfoUI 0x4BDB428 shows for a ticket in place of ガチャ詳細 / ガチャ履歴): the
 * game opened a web page (GachaTopUI.OnButtonDescription: TPopupWebView on GameDefine.URL_GACHA_DESCRIPTION), which no
 * dump has. Drawn from the data instead, as the rates are: the ticket's name and its masterdata Description, in the
 * game's white popup.
 */
export function TicketDescription({ ticket, t, onClose }: { ticket: SelectTicketEntry; t: Strings; onClose: () => void }) {
  const u = useCanvasUnit();
  const text: CSSProperties = { ...JP, fontSize: 36 * u, lineHeight: 1.45 };
  return (
    <TPopup u={u} w={1062} h={862} sprite="m" title={t.ticketDesc} titleY={68} animate label={t.ticketDesc} onBack={onClose}>
      <div style={{ ...rect(u, 64, 160, 934, 438), ...sliced(u, "ui_common_base_gray", 28, 28, 28, 28), boxSizing: "border-box" }} />
      <div className="absolute flex flex-col justify-center gap-[0.6em] overflow-y-auto text-center" style={{ ...rect(u, 96, 176, 870, 406) }}>
        <span style={{ ...text, color: "#73A1FF" }}>{ticket.title}</span>
        <span className="whitespace-pre-line" style={text}>{ticket.desc}</span>
      </div>
      <BigButton u={u} x={(1062 - 428) / 2} y={862 - 304 + 64} onClick={onClose}>{t.close}</BigButton>
    </TPopup>
  );
}
