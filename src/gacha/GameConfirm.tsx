import type { HistoryEntry } from "./state";
import type { Strings } from "./strings";
import { BigButton, JP, Label, rect, sliced, TPopup, ui, useCanvasUnit } from "./TPopup";

/**
 * TPopupGachaJewelConfirm (InitAsync, MoveNext 0x4C03F64; prefab tree TPopupGachaJewelConfirm_layout.md): 「ガチャ確認」,
 * the message (`gacha_popup_confirm_text_message_sisca` / `_paid_sisca` / `_ticket_only`, the jewel as its
 * `<sprite=1>`), カード引き換えPt. before → after the pull's cards when the banner has an exchange, and
 * キャンセル / ガチャを引く. A vertical layout: the 110 title band, 41, Body (900 × 528), 41, Footer (158), 90 below:
 * 968 high. Left out: 特定商取引法に基づく表示 (a link to the shop's legal page, Body −274) and the not-enough-SIsCa
 * warning and charge button (the simulator has no wallet).
 */
export function PullConfirm({ cost, count, points, ready, note, t, onCancel, onPull }: {
  cost: HistoryEntry["cost"];
  count: number;
  /** the exchange points now, when the banner has an exchange */
  points: number | null;
  /** the banner's rates have loaded */
  ready: boolean;
  /** the site's own UR-or-better mode, when it's on (in the place of the game's 特定商取引法 link) */
  note?: string;
  t: Strings;
  onCancel: () => void;
  onPull: () => void;
}) {
  const u = useCanvasUnit();
  const [kind, amount] = cost;
  const lines = kind === "ticket" ? t.confirmTicket(count) : t.confirmSisca(amount, count, kind === "paid");
  return (
    <TPopup u={u} w={1062} h={968} sprite="m" title={t.confirmTitle} titleY={63} animate label={t.confirmTitle} onBack={onCancel}>
      <div style={{ ...rect(u, 81, 151, 900, 528), ...sliced(u, "ui_common_base_gray", 28, 28, 28, 28), boxSizing: "border-box" }} />
      {/* TextMessage: 840 × 200, 60 below Body's top, TMP 36 centred */}
      <div className="absolute flex flex-col items-center justify-center text-center" style={{ ...JP, ...rect(u, 111, 211, 840, 200), fontSize: 36 * u, lineHeight: 1.448 }}>
        {lines.map((l, i) => (
          <span key={i} className="whitespace-nowrap">
            {i === 0 && kind !== "ticket" && (
              <img src={ui("ui_common_icon_jewel")} alt="" className="inline-block align-[-0.1em]" style={{ width: 42 * u, height: 36 * u, marginRight: 4 * u }} />
            )}
            {l}
          </span>
        ))}
      </div>
      {note && <Label style={{ ...JP, ...rect(u, 111, 425, 840, 72), color: "#73A1FF", fontSize: 30 * u }}>{note}</Label>}
      {/* ImageGuaranteePoints: 720 × 48 (ui_gacha_result10_continue_change_box, sliced 26), 420 below Body's top */}
      {points !== null && (
        <div style={{ ...rect(u, 171, 571, 720, 48), ...sliced(u, "ui_gacha_result10_continue_change_box", 26, 0, 26, 0), boxSizing: "border-box" }}>
          <div className="absolute" style={{ left: -26 * u, right: -26 * u, top: 0, bottom: 0 }}>
            <Label align="left" style={{ ...JP, ...rect(u, 360 - 220 - 120, 2, 240, 40), color: "#5E6D75", fontSize: 26 * u }}>{t.exchangePoints}</Label>
            <Label align="right" style={{ ...JP, ...rect(u, 360 + 76 - 60, 4, 120, 40), fontSize: 30 * u }}>{points.toLocaleString()}</Label>
            <img src={ui("ui_gacha_result_10_continue_arrow")} alt="→" style={rect(u, 360 + 174 - 8, 24 - 12, 16, 24)} />
            <Label align="right" style={{ ...JP, ...rect(u, 360 + 276 - 60, 4, 120, 40), color: "#FF8ACA", fontSize: 30 * u }}>{(points + count).toLocaleString()}</Label>
          </div>
        </div>
      )}
      {/* Footer: HorizontalLayoutGroup, padding 32 / 64, the two buttons each centred in half the row */}
      <BigButton u={u} x={32 + 249.5 - 214} y={720} onClick={onCancel}>{t.cancel}</BigButton>
      <BigButton u={u} x={32 + 499 + 249.5 - 214} y={720} positive disabled={!ready} onClick={onPull}>{t.pull}</BigButton>
    </TPopup>
  );
}
