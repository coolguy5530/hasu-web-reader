import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { assetUrl } from "../remoteAssets";
import type { GachaBanner, GachaDetail } from "./catalog";
import { canReceive, playsOf, pointsOf, type GachaSave, type HistoryEntry } from "./state";
import type { Strings } from "./strings";
import { fit, Label, stretchedInsets, type StretchedRect } from "./TPopup";

/**
 * The game's gacha top screen parts (GachaTopUI in the client's level4; layout from its prefab tree,
 * .inspect-tmp/gacha156/phase0/prefab_trees/GachaTopUI_layout_full.md, docs/gacha.md), drawn with its own sprites
 * (scripts/export_gacha_ui.py → gacha/ui/) in its canvas units: 1080 × 1920, so `u` is the CSS px per unit. Text is
 * #5E6C75 in NotoSansJP-Medium and Poppins-Medium, as the prefab sets it.
 */

const INK = "#5E6C75";
const ui = (name: string) => assetUrl(`/assets/gacha/ui/${name}.webp`);
const pop = (name: string) => assetUrl(`/assets/gacha/pop/${name}.webp`);
const JP: CSSProperties = { fontFamily: '"Noto Sans JP", sans-serif', fontWeight: 500, color: INK };
const NUM: CSSProperties = { fontFamily: "Poppins, sans-serif", fontWeight: 500, color: INK };

/** 9-sliced sprites' left / right borders in px (ui.json; all of these slice horizontally only). */
const SLICE: Record<string, number> = {
  ui_gacha_main_button_base: 58,
  ui_gacha_main_change_base: 40,
  ui_gacha_main_change_point_base: 48,
  ui_gacha_main_button_gatya_base: 40,
};

/** A horizontally 9-sliced sprite as a box `w × h` units (Image type 1, Sliced). */
function sliced(name: string, u: number): CSSProperties {
  const b = SLICE[name];
  return {
    borderStyle: "solid",
    borderWidth: `0 ${b * u}px`,
    borderImage: `url("${ui(name)}") 0 ${b} fill / 0 ${b * u}px stretch`,
  };
}

/** A child placed like a RectTransform in a box: centre-anchored, `x`/`y` in units with y up, `w × h` units. */
function at(u: number, x: number, y: number, w: number, h: number, pivotX = 0.5): CSSProperties {
  return {
    position: "absolute",
    left: `calc(50% + ${(x - w * pivotX) * u}px)`,
    top: `calc(50% - ${(y + h / 2) * u}px)`,
    width: w * u,
    height: h * u,
  };
}

export type SelectKind = "one" | "ten" | "paid" | "ticket";

export interface SelectButtonProps {
  kind: SelectKind;
  count: number;
  cost: HistoryEntry["cost"];
  pop?: number;
  /** a paid-only gacha (GachaType 5/6: GroupOnlyLimitedPaidGachaButtons) with its button picture */
  paidButton?: number;
}

/**
 * GachaSelectButton, 290 × 320: ButtonOn (280 × 280, bottom-centred) holding ImageSd (the pack, y 72), ImageTitle
 * (y 16) and the price pill (ImageJewelBase 160 × 48, y −40); ImagePop (290 × 70) above it.
 */
export function SelectButton({ u, b, onClick, disabled, t }: { u: number; b: SelectButtonProps; onClick: () => void; disabled?: boolean; t: Strings }) {
  const off = disabled ? "_gray" : "";
  const sphere = b.kind === "one" || b.kind === "ten" || b.kind === "ticket";
  const base = sphere ? `ui_gacha_main_card_sphere_base${off}` : `ui_gacha_main_money_card_base${off}`;
  const amount = b.cost[1];
  let inner: ReactNode;
  if (b.kind === "paid" && b.paidButton) {
    // LimitedPaidGachaButtonTen: the design picture (image_limited_paid_gacha_button) and a 190 × 48 pill
    inner = (
      <>
        <img src={pop(`paid_button_${b.paidButton}`)} alt="" style={at(u, 0, 7, 266, 266)} />
        <Pill u={u} y={-40} w={190}>
          {/* TextCommentOn 60 × 46 at x 10, 2 up, MiddleLeft; ImageJewelIconOn centred 85.5 in; TextCountOn 76 × 43 ending 10
              from the right, MiddleLeft, best fit up to 30 */}
          <Label align="left" style={{ ...JP, position: "absolute", left: 10 * u, top: `calc(50% - ${(23 + 2) * u}px)`, width: 60 * u, height: 46 * u, fontSize: 26 * u }}>{t.paidShort}</Label>
          <img src={ui("ui_common_icon_jewel")} alt="" style={{ position: "absolute", left: (85.5 - 16.5) * u, top: "50%", transform: "translateY(-50%)", width: 33 * u, height: 28 * u }} />
          <Label align="left" style={{ ...NUM, position: "absolute", left: (190 - 10 - 76) * u, top: `calc(50% - ${21.5 * u}px)`, width: 76 * u, height: 43 * u, fontSize: fit(amount.toLocaleString(), 30, 1, 76) * u }}>{amount.toLocaleString()}</Label>
        </Pill>
      </>
    );
  } else {
    const picture = b.kind === "ten" ? ["ui_gacha_main_card_10_image", 156, 112] : b.kind === "ticket" ? null : ["ui_gacha_main_money_card_icon", 121, 116];
    const title: [string, number, number, number] =
      b.kind === "one" ? ["ui_gacha_main_money_text01", 139, 44, 16]
      : b.kind === "ten" ? ["ui_gacha_main_money_text02", 171, 44, 16]
      : b.kind === "paid" ? ["ui_gacha_money_btn_1", 193, 41, 16]
      : b.count === 1 ? ["ui_gacha_main_money_text06", 152, 56, 34.9] : ["ui_gacha_main_money_text07", 189, 53, 34.9];
    const pillY = b.kind === "ticket" ? -32 : -40;
    inner = (
      <>
        {picture && <img src={ui(`${picture[0]}${off}`)} alt="" style={at(u, 0, 72, picture[1] as number, picture[2] as number)} />}
        <img src={ui(`${title[0]}${off}`)} alt="" style={at(u, 0, title[3], title[1], title[2])} />
        <Pill u={u} y={pillY} w={160}>
          {b.kind === "paid" && (
            // TextCommentOn: 60 × 46 at x 14, 2 up, MiddleLeft
            <Label align="left" style={{ ...JP, position: "absolute", left: 14 * u, top: `calc(50% - ${(23 + 2) * u}px)`, width: 60 * u, height: 46 * u, fontSize: 26 * u }}>{t.paidShort}</Label>
          )}
          {b.kind === "ticket" ? (
            <img src={ui("ui_gacha_popup_ticket")} alt="" style={{ position: "absolute", left: 1.7 * u, top: "50%", transform: "translateY(-50%)", width: 54 * u, height: 54 * u }} />
          ) : (
            <img
              src={ui("ui_common_icon_jewel")}
              alt=""
              style={{ position: "absolute", left: (b.kind === "paid" ? 90 - 16.5 : 16) * u, top: "50%", transform: "translateY(-50%)", width: 33 * u, height: 28 * u }}
            />
          )}
          <span style={{ ...NUM, position: "absolute", right: 10 * u, top: "50%", transform: "translateY(-50%)", fontSize: 30 * u, lineHeight: 1 }}>{amount.toLocaleString()}</span>
        </Pill>
      </>
    );
  }
  const label = `${b.kind === "one" ? t.one : t.ten(b.count)} ${b.cost[0] === "ticket" ? t.ticket : b.cost[0] === "paid" ? t.paidOnly : t.sisca} ${amount}`;
  return (
    <div className="relative shrink-0" style={{ width: 290 * u, height: 320 * u }}>
      {b.pop && <img src={pop(String(b.pop))} alt="" className="pointer-events-none absolute left-0" style={{ bottom: 248 * u, width: 290 * u, height: 70 * u }} />}
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        title={label}
        className="absolute bottom-0 left-1/2 -translate-x-1/2 rounded-full transition active:scale-95 enabled:hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        style={{ width: 280 * u, height: 280 * u, backgroundImage: `url("${ui(base)}")`, backgroundSize: "100% 100%" }}
      >
        {inner}
      </button>
    </div>
  );
}

/** ImageJewelBase: ui_gacha_main_change_base (sliced), `w` × 48 at y. */
function Pill({ u, y, w, children }: { u: number; y: number; w: number; children: ReactNode }) {
  return (
    <span style={{ ...at(u, 0, y, w, 48), ...sliced("ui_gacha_main_change_base", u) }} className="block">
      <span className="absolute inset-y-0" style={{ left: -40 * u, right: -40 * u }}>
        {children}
      </span>
    </span>
  );
}

/** each top button's label rect (its prefab's stretched RectTransform): TextGachaRatio fills the button; TextGachaHistory
 * (ガチャ履歴, and 説明's, which reuses it) is pos (0, 1), size (0, −2), 1 unit above the centre */
const TOP_LABEL: Record<"ratio" | "history" | "description", StretchedRect> = { ratio: [0, 0, 0, 0], history: [0, 1, 0, -2], description: [0, 1, 0, -2] };

/** ui_gacha_main_button_base (sliced) with a 26 px label, TMP Center / Middle in its prefab's rect: ガチャ詳細, ガチャ履歴, 説明. */
export function TopButton({ u, w = 214, kind, onClick, disabled, children }: { u: number; w?: number; kind: keyof typeof TOP_LABEL; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="relative shrink-0 transition active:scale-95 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
      style={{ ...sliced("ui_gacha_main_button_base", u), width: w * u, height: 72 * u }}
    >
      <Label style={{ ...JP, ...stretchedInsets(u, TOP_LABEL[kind], SLICE.ui_gacha_main_button_base), fontSize: 26 * u }}>{children}</Label>
    </button>
  );
}

/**
 * GachaTimeBase: 495 × 56. GachaTopUI.SetGachaTimeText (0x4BDA2B4) writes TextGachaTime (430 × 36 at x 10, centred,
 * Poppins Medium auto-sized 10–24) as `gacha_time_text`, 「{0} 〜 {1}」, the start and the end each in the device's
 * local time as "yyyy/M/d H:mm"; TextGachaTimeUnit (44 wide at x 440, right-aligned) keeps its 「まで」.
 */
export function TimePill({ u, banner, t, width = 495 }: { u: number; banner: GachaBanner; t: Strings; width?: number }) {
  const text = !banner.start ? t.noDates : banner.end ? `${gameTime(banner.start)} 〜 ${gameTime(banner.end)}` : t.open;
  const box = width - 65;
  const textRef = useRef<HTMLSpanElement>(null);
  // TextMeshPro's auto-size: the largest size from 10 to 24 at which the one line fits the box, measured on the text as
  // drawn (again once the fonts are in)
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const fit = () => {
      el.style.fontSize = `${24 * u}px`;
      el.style.fontSize = `${Math.max(10, Math.min(24, (24 * box * u) / Math.max(1, el.scrollWidth))) * u}px`;
    };
    fit();
    let live = true;
    document.fonts?.ready.then(() => live && fit());
    return () => void (live = false);
  }, [text, box, u]);
  // the children's x from the pill's left edge, not from inside its sliced border
  const x = (n: number) => (n - SLICE.ui_gacha_main_change_base) * u;
  return (
    <div className="relative shrink-0 opacity-90" style={{ ...sliced("ui_gacha_main_change_base", u), width: width * u, height: 56 * u }}>
      <span ref={textRef} className="absolute top-1/2 -translate-y-1/2 text-center" style={{ ...NUM, left: x(10), width: box * u, lineHeight: 1, whiteSpace: "nowrap" }}>
        {text}
      </span>
      {banner.end && (
        <span className="absolute top-1/2 -translate-y-1/2 text-right" style={{ ...JP, left: x(box + 10), width: 44 * u, fontSize: 22 * u, lineHeight: 1 }}>
          {t.until}
        </span>
      )}
    </div>
  );
}

/** C#'s DateTime.ToLocalTime().ToString("yyyy/M/d H:mm"): no zero padding but the minutes. */
function gameTime(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * GroupGuaranteePoints: 600 × 48, 「カード引き換えPt.」 and the points, with ButtonExchangeByPoint (371 × 92) beside it.
 * GachaPrizePoints is the same row for the pull-count prizes: 「引いた回数」, the count and 「プライズ」, whose CircleBadge
 * (ui_common_badgeicone, 32 × 32, 11 in from the button's top right) shows while a prize can be received.
 */
export function PointsRow({ u, points, onExchange, t, label = t.exchangePoints, button = t.exchangeByPoint, badge, badgeLabel, disabled }: {
  u: number;
  points: number;
  onExchange: () => void;
  t: Strings;
  label?: string;
  button?: string;
  badge?: boolean;
  badgeLabel?: string;
  /** not yet pressable (the banner's detail hasn't come) */
  disabled?: boolean;
}) {
  return (
    <div className="relative flex items-center" style={{ height: 92 * u }}>
      <div className="relative" style={{ ...sliced("ui_gacha_main_change_base", u), width: 600 * u, height: 48 * u }}>
        <div className="absolute inset-y-0 flex items-center justify-between" style={{ left: -20 * u, right: -20 * u }}>
          <span style={{ ...JP, fontSize: 26 * u, lineHeight: 1 }}>{label}</span>
          <span style={{ ...NUM, fontSize: 36 * u, lineHeight: 1 }}>{points.toLocaleString()}</span>
        </div>
      </div>
      <button
        type="button"
        onClick={onExchange}
        disabled={disabled}
        aria-label={badge && badgeLabel ? `${button} (${badgeLabel})` : undefined}
        className="relative -ml-[2%] transition enabled:active:scale-95 disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
        style={{ ...sliced("ui_gacha_main_change_point_base", u), width: 371 * u, height: 92 * u }}
      >
        {/* TextExchangeByPoint (ポイントで引き換える, プライズ): pos (0, 1), size (0, 2), TMP Center / Middle: 1 unit higher */}
        <Label style={{ ...JP, ...stretchedInsets(u, [0, 1, 0, 2], SLICE.ui_gacha_main_change_point_base), fontSize: 26 * u }}>{button}</Label>
        {/* inside the button's 48-unit side slices: 11 from its outer edge */}
        {badge && <img src={ui("ui_common_badgeicone")} alt="" className="absolute" style={{ right: (11 - SLICE.ui_gacha_main_change_point_base) * u, top: 11 * u, width: 32 * u, height: 32 * u }} />}
      </button>
    </div>
  );
}

/** A points row's height (its button, 92) and how far the next one overlaps it (30 between the 48-high bars). */
const ROW_H = 92;
const ROW_OVERLAP = ROW_H - 48 - 30;

/** How tall PointsRoot is in units for a banner: 0 with neither row. */
export const pointsRootHeight = (banner: GachaBanner) => {
  const rows = (banner.exchange ? 1 : 0) + (banner.prize ? 1 : 0);
  return rows ? ROW_H * rows - ROW_OVERLAP * (rows - 1) : 0;
};

/**
 * PointsRoot: GroupGuaranteePoints (with an exchange) over GachaPrizePoints (with pull-count prizes), a
 * VerticalLayoutGroup with 30 between the 48-high bars (their 92-high buttons overlap by 14). Nothing without either.
 */
export function PointsRoot({ u, banner, detail, save, t, onOpen }: {
  u: number;
  banner: GachaBanner;
  detail: GachaDetail | null;
  save: GachaSave;
  t: Strings;
  onOpen: (kind: "exchange" | "prizes") => void;
}) {
  if (!banner.exchange && !banner.prize) return null;
  // the detail can still be the last banner's for a render after a switch
  const prizes = detail?.id === banner.id ? detail.prizes : undefined;
  const ready = !!prizes?.some((p) => canReceive(save, banner, p));
  return (
    <div className="flex flex-col">
      {banner.exchange && <PointsRow u={u} points={pointsOf(save, banner)} onExchange={() => onOpen("exchange")} t={t} />}
      {banner.prize && (
        <div style={{ marginTop: banner.exchange ? -ROW_OVERLAP * u : 0 }}>
          <PointsRow
            u={u}
            points={playsOf(save, banner)}
            onExchange={() => onOpen("prizes")}
            disabled={!prizes}
            t={t}
            label={t.prizeCount}
            button={t.prizeButton}
            badge={ready}
            badgeLabel={t.prizeReady}
          />
        </div>
      )}
    </div>
  );
}

/** The header's pill (ui_gacha_main_button_gatya_base, 290 × 40): label, the SIsCa icon and a count. */
export function HeaderPill({ u, label, value, onClick }: { u: number; label: string; value: number; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="relative flex items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
      style={{ ...sliced("ui_gacha_main_button_gatya_base", u), width: 290 * u, height: 40 * u }}
    >
      <span className="absolute inset-y-0 flex items-center" style={{ left: -28 * u, right: -28 * u }}>
        <span style={{ ...JP, fontSize: 24 * u, lineHeight: 1, width: 52 * u }}>{label}</span>
        <img src={ui("ui_common_icon_jewel")} alt="" style={{ width: 33 * u, height: 28 * u }} />
        <span className="ml-auto" style={{ ...NUM, fontSize: 26 * u, lineHeight: 1 }}>{value.toLocaleString()}</span>
      </span>
    </button>
  );
}

/** GachaTopUI._buttonPrevBanner / _buttonNextBanner: ui_gacha_main_swipe_left / _right, 42 × 84. */
export function SwipeButton({ u, dir, onClick, label }: { u: number; dir: "left" | "right"; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex items-center justify-center p-2 transition active:scale-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
    >
      <img src={ui(`ui_gacha_main_swipe_${dir}`)} alt="" style={{ width: Math.max(42 * u, 18), height: Math.max(84 * u, 36) }} className="drop-shadow" />
    </button>
  );
}
