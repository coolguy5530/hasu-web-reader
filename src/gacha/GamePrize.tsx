import type { CSSProperties } from "react";
import { assetUrl } from "../remoteAssets";
import type { GachaBanner, GachaPrize } from "./catalog";
import { ScrollList } from "./GameExchange";
import { canReceive, playsOf, type GachaSave } from "./state";
import type { Strings } from "./strings";
import { BigButton, FOCUS, fit, JP, Label, NUM, rect, sliced, TPopup, ui, useCanvasUnit } from "./TPopup";

/**
 * The game's pull-count prizes (docs/gacha.md, "Pull-count prizes"): TPopupGachaPrizeList (1062 × 1722) with a
 * GachaPrizeListItem (924 wide, as tall as its items) per prize, and TPopupGachaPrizeReceivedDialog (1062 × 1200) over
 * it once one is received. Layout from their prefab trees (.inspect-tmp/gacha156/prizes/*.txt), in the game's canvas
 * units (TPopup.tsx), drawn with its own sprites; texts are the client's built-in ones (TextManager). Rects below are
 * from each popup's top left, y down.
 */

const item = (name: string) => assetUrl(`/assets/gacha/item/${name}.webp`);
type PrizeItem = GachaPrize[2][number];

/**
 * CommonItemIcon for an item: icon_item_<id> inset 6.25 % in its rarity's icon_itemframe_item_<r>, and with `count` the
 * Small label (LabelScaleType 2, which GachaPrizeListItem.Initialize sets): ×N in a 32-high ui_itemlist_base_blue pill,
 * 4 in from the right and 8 up (padding 15 / 10, Poppins 24).
 */
function ItemIcon({ u, x, y, it: [id, num, rarity, name], count }: { u: number; x: number; y: number; it: PrizeItem; count?: boolean }) {
  return (
    <div style={rect(u, x, y, 120, 120)} title={`${name} ×${num.toLocaleString()}`}>
      <img src={item(`frame_${rarity}`)} alt="" className="absolute inset-0 h-full w-full" />
      <img src={item(String(id))} alt={name} className="absolute" style={{ inset: "6.25%", width: "87.5%", height: "87.5%" }} />
      {count && (
        <div
          className="absolute flex items-center"
          style={{ right: 4 * u, bottom: 8 * u, height: 32 * u, ...sliced(u, "ui_itemlist_base_blue", 26, 0, 26, 0), boxSizing: "border-box" }}
        >
          <span style={{ ...NUM, fontSize: 24 * u, lineHeight: 1, whiteSpace: "nowrap", margin: `0 ${-16 * u}px 0 ${-11 * u}px` }}>×{num.toLocaleString()}</span>
        </div>
      )}
    </div>
  );
}

/**
 * GachaPrizeListItem.UpdateButtonState (0x4BC0EA4): received, the button's image off and 「受取済み」 in red
 * (#FF4D56); otherwise 「受取」 on ui_common_btn_140x80_positive, or on the grey one and not pressable until the count is
 * reached. TextReceive: Noto Sans JP Medium 26.77, #F7F8F8.
 */
function ReceiveButton({ u, x, y, state, t, onClick }: { u: number; x: number; y: number; state: "received" | "ready" | "locked"; t: Strings; onClick: () => void }) {
  const box = rect(u, x, y, 150, 80);
  if (state === "received") {
    return <Label style={{ ...JP, ...box, color: "#FF4D56", fontSize: 26.77 * u }}>{t.prizeReceived}</Label>;
  }
  const look: CSSProperties =
    state === "ready"
      ? { background: `url("${ui("ui_common_btn_140x80_positive")}") center / 100% 100% no-repeat` }
      : { ...sliced(u, "ui_common_btn_140x80_gray", 40, 0, 40, 0), boxSizing: "border-box" };
  const text = <Label style={{ ...JP, position: "absolute", inset: 0, color: "#F7F8F8", fontSize: 26.77 * u }}>{t.prizeReceive}</Label>;
  if (state === "locked") return <div style={{ ...box, ...look }} aria-disabled="true">{text}</div>;
  return (
    <button type="button" onClick={onClick} className={`transition active:scale-95 ${FOCUS}`} style={{ ...box, ...look }}>
      {text}
    </button>
  );
}

/**
 * One prize (GachaPrizeListItem, Initialize 0x4BC066C): a HorizontalLayoutGroup of the count (「{0}回」, #73A1FF, in
 * 120 × 120), its items (a 574-wide grid of 120 cells, 4 to a row, 50 above and below) and the button (150 × 80),
 * spread across 924 (each gets 26.6 of the spare width, so they sit at 0, 146.6 and 747.4), each centred down the
 * item's height: the grid's, as the item fits its content. On ui_common_base_white (sliced 36).
 */
function Cell({ u, prize, plays, received, t, onReceive }: { u: number; prize: GachaPrize; plays: number; received: boolean; t: Strings; onReceive: () => void }) {
  const [, count, items] = prize;
  const rows = Math.max(1, Math.ceil(items.length / 4));
  const h = 100 + rows * 120;
  const state = received ? "received" : plays >= count ? "ready" : "locked";
  return (
    <div className="relative shrink-0" style={{ width: 924 * u, height: h * u }}>
      <div className="absolute inset-0" style={{ ...sliced(u, "ui_common_base_white", 36, 36, 36, 36), boxSizing: "border-box" }} />
      <Label style={{ ...JP, ...rect(u, 0, (h - 120) / 2, 120, 120), color: "#73A1FF", fontSize: 26.77 * u }}>{t.prizeAt(count)}</Label>
      {items.map((it, i) => (
        <ItemIcon key={i} u={u} x={146.6 + (i % 4) * 120} y={50 + Math.floor(i / 4) * 120} it={it} count />
      ))}
      <ReceiveButton u={u} x={747.4} y={(h - 80) / 2} state={state} t={t} onClick={onReceive} />
    </div>
  );
}

/**
 * TPopupGachaPrizeList (InitAsync 0x4C05324): 「プライズ一覧」, the banner's prizes by OrderId (received ones too), each
 * with the count so far (UserSeriesExecCount), in a scroll view on ui_common_base_gray, and キャンセル. Opened from
 * GachaPrizePoints' プライズ (GachaTopUI.OnButtonPrizeExchangeByPoint).
 */
export function PrizeList({ banner, prizes, save, t, onClose, onReceive }: {
  banner: GachaBanner;
  prizes: GachaPrize[];
  save: GachaSave;
  t: Strings;
  onClose: () => void;
  onReceive: (prize: GachaPrize) => void;
}) {
  const u = useCanvasUnit();
  const plays = playsOf(save, banner);
  return (
    <TPopup u={u} w={1062} h={1722} sprite="l" title={t.prizeTitle} titleY={71} animate label={t.prizeTitle} onBack={onClose}>
      {/* Body: 960 wide, 424 shorter than the popup, 60 above its middle */}
      <div style={{ ...rect(u, 51, 152, 960, 1298), ...sliced(u, "ui_common_base_gray", 28, 28, 28, 28), boxSizing: "border-box" }} />
      <ScrollList u={u} x={51} y={152} w={960} h={1298}>
        {prizes.map((p) => (
          <Cell key={p[0]} u={u} prize={p} plays={plays} received={p[0] in save.prizes} t={t} onReceive={() => canReceive(save, banner, p) && onReceive(p)} />
        ))}
      </ScrollList>
      {/* Footer: 312 high, padding 64, ButtonCancel 518 × 158 centred */}
      <BigButton u={u} x={(1062 - 518) / 2} y={1722 - 312 + 64} w={518} onClick={onClose}>{t.cancel}</BigButton>
    </TPopup>
  );
}

/**
 * TPopupGachaPrizeReceivedDialog (InitAsync 0x4C068D4): 「プレゼント受取」, 「以下のプレゼントを受け取りました。」 and the
 * items in a list on ui_common_popup_gray_obi (962 × 700 at 260; cells 922 × 200 every 200 from 50 down), each its icon
 * without a label at 105.5 and 「{name}   (×{n})」 (GachaPrizeReceivedScrollCell.UpdateContent 0x4BC1CB8) from 220,
 * then OK. (Its 「所持上限のため…」 line, for items over their cap, doesn't come up: the simulator keeps no items.)
 */
export function PrizeReceived({ prize, t, onClose }: { prize: GachaPrize; t: Strings; onClose: () => void }) {
  const u = useCanvasUnit();
  return (
    <TPopup u={u} w={1062} h={1200} sprite="l" title={t.receivedTitle} titleY={70} titleSize={46} animate label={t.receivedTitle} onBack={onClose}>
      <Label style={{ ...JP, ...rect(u, 56, 140, 950, 108), fontSize: 36 * u }}>{t.receivedText}</Label>
      <div style={{ ...rect(u, 50, 260, 962, 700), ...sliced(u, "ui_common_popup_gray_obi", 24, 22, 24, 22), boxSizing: "border-box" }} />
      <ScrollList u={u} x={50} y={260} w={962} h={700}>
        <div className="shrink-0" style={{ height: 35 * u }} />
        {prize[2].map((it, i) => {
          const text = `${it[3]}\u00a0\u00a0\u00a0(×${it[1].toLocaleString()})`;
          return (
            <div key={i} className="relative shrink-0" style={{ width: 922 * u, height: 200 * u }}>
              <div className="absolute inset-0" style={{ ...sliced(u, "ui_common_base_white", 36, 36, 36, 36), boxSizing: "border-box" }} />
              <ItemIcon u={u} x={105.5 - 60} y={40} it={it} />
              <Label align="left" style={{ ...JP, ...rect(u, 220, 75, 677, 50), fontSize: fit(text, 32, 18, 677) * u }}>{text}</Label>
            </div>
          );
        })}
        <div className="shrink-0" style={{ height: 35 * u }} />
      </ScrollList>
      <BigButton u={u} x={(1062 - 598) / 2} y={1200 - 60 - 158} w={598} positive onClick={onClose}>{t.ok}</BigButton>
    </TPopup>
  );
}
