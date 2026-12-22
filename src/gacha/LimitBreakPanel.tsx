import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { loadCardDetail } from "./cardDetail";
import { useEscape } from "./escape";
import { lastBreak, needFor, SKILL_LEVEL_BASE } from "./limitBreak";
import { applyLimitBreak, type GachaSave } from "./state";
import { FOCUS, rect, sliced, ui, useCanvasUnit } from "./TPopup";
import type { Lang } from "./strings";

/**
 * Limit breaks on a card you have (docs/card-viewer.md "Limit breaks"): the Training scene's TrainingCardDetailPanel row
 * (LimitBreakGauge: a grey note per break with the done ones coloured; the 解放 button, ui_sukusute_btn_07_on with the
 * ui_sukusute_batch accent when the held 解放Pt. cover the next break, or MAX, ui_sukusute_btn_01_off, at the last one) and
 * the popup 解放 opens (TPopupTrainingLimitBreak, resources.assets; its prefab's rects below, in its units). The rules are
 * limitBreak.ts's.
 */

const TEXT = {
  ja: {
    lb: "解放", lv: "解放Lv.", pt: "解放Pt.", max: "MAX", skill: "スキルLv上限", sa: "スペシャルアピールLv上限", need: "必要素材",
    notEnough: "素材が不足しています", cancel: "キャンセル", first: "最初の段階へ", less: "1段階戻す", more: "1段階進める", last: "最後の段階へ",
  },
  en: {
    lb: "Limit break", lv: "Limit break Lv.", pt: "Pt.", max: "MAX", skill: "Skill Lv cap", sa: "Special appeal Lv cap", need: "Needed",
    notEnough: "Not enough points", cancel: "Cancel", first: "Back to the first step", less: "One step less", more: "One step more", last: "To the last step",
  },
};

const JP: CSSProperties = { fontFamily: '"Noto Sans JP", sans-serif', fontWeight: 500, lineHeight: 1, whiteSpace: "nowrap" };
const BLACK = "#000";
const PINK = "#B92BAA";
/** TMP's SDF outline as a CSS stroke under the fill (`paint-order`): the title's #629AB4 (and its underlay, a shadow), the
 * buttons' softer ones (FOT-RODINPRO-EB SDF Title / OkBtn / CancelBtn) */
const outlined = (color: string, em: number, shadow?: string): CSSProperties => ({
  color: "#fff",
  WebkitTextStroke: `${em}em ${color}`,
  paintOrder: "stroke fill",
  ...(shadow ? { textShadow: shadow } : {}),
});

/** a box centred on (x, y), in units */
const centred = (u: number, x: number, y: number, w: number, h: number): CSSProperties => rect(u, x - w / 2, y - h / 2, w, h);

function Text({ style, align = "center", children }: { style: CSSProperties; align?: "left" | "center" | "right"; children: ReactNode }) {
  return (
    <span style={{ ...JP, ...style, display: "flex", alignItems: "center", justifyContent: align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center" }}>
      {children}
    </span>
  );
}

/** The detail panel's row: 解放Lv., its gauge, the held 解放Pt. and 解放 / MAX. `u` px a unit. */
export function LimitBreakRow({ series, costs, save, lang, onSave, u = 0.5 }: {
  series: number;
  costs: number[] | undefined;
  save: GachaSave;
  lang: Lang;
  onSave?: (next: GachaSave) => void;
  u?: number;
}) {
  const t = TEXT[lang];
  // which card the popup is open for: moving to another card (a page's arrows) closes it
  const [openFor, setOpenFor] = useState<number | null>(null);
  const open = openFor === series;
  const last = lastBreak(costs);
  if (!last) return null;
  const level = Math.min(save.lbLv[series] ?? 0, last);
  const held = save.lb[series] ?? 0;
  const atMax = level >= last;
  const canPay = !atMax && held >= needFor(costs, level, level + 1);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <span className="font-jp text-xs text-muted">
        {t.lv} <span className="tabular-nums text-fg">{level}</span> / {last}
      </span>
      {/* LimitBreakGauge: GaugeOff (ui_sukusute_icon_onpu_gray, 52 × 64) per break, GaugeOn (ui_sukusute_icon_onpu) over the done */}
      <span className="flex" style={{ gap: 2 * u }} aria-hidden>
        {Array.from({ length: last }, (_, i) => (
          <img key={i} src={ui(i < level ? "ui_sukusute_icon_onpu" : "ui_sukusute_icon_onpu_gray")} alt="" style={{ width: 52 * u, height: 64 * u }} />
        ))}
      </span>
      <span className="font-jp text-xs text-muted">
        {t.pt} <span className="tabular-nums text-fg">{held.toLocaleString()}</span>
      </span>
      {onSave &&
        (atMax ? (
          // MaxButton (193.6 × 56.3, ui_sukusute_btn_01_off sliced 30 at the sides): the last break is done
          <span className="relative inline-block" style={{ width: 193.6 * u, height: 56.3 * u }}>
            <span className="absolute inset-0" style={{ ...sliced(u, "ui_sukusute_btn_01_off", 30, 0, 30, 0), boxSizing: "border-box" }} />
            <Text style={{ position: "absolute", inset: 0, ...outlined("#7a8893", 0.08), fontSize: 30 * u }}>{t.max}</Text>
          </span>
        ) : (
          // LimitBreakButton (214 × 80, ui_sukusute_btn_07_on sliced 40 at the sides), its AccentMark (52, at 57.6, 25.3 off
          // the centre) when the held Pt. pay for the next break
          <button type="button" onClick={() => setOpenFor(series)} className={`relative inline-block shrink-0 rounded-full ${FOCUS}`} style={{ width: 214 * u, height: 80 * u }}>
            <span className="absolute inset-0" style={{ ...sliced(u, "ui_sukusute_btn_07_on", 40, 0, 40, 0), boxSizing: "border-box" }} />
            <Text style={{ position: "absolute", inset: 0, top: -2.1 * u, color: "#fff", fontSize: 36 * u }}>{t.lb}</Text>
            {canPay && <img src={ui("ui_sukusute_batch")} alt="" className="absolute" style={centred(u, 107 + 57.6, 40 - 25.3, 52, 52)} />}
          </button>
        ))}
      {open && onSave && (
        <LimitBreakPopup
          series={series}
          costs={costs}
          save={save}
          lang={lang}
          onCancel={() => setOpenFor(null)}
          onBreak={(to) => {
            const next = applyLimitBreak(save, series, costs, to);
            if (next) onSave(next);
            setOpenFor(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * TPopupTrainingLimitBreak (1032 wide; its Root, 1056, a VerticalLayoutGroup with 20 between: TitleArea 172, SkillLIst,
 * LevelUp 130, NeedMaterial 200, Footer 220; on ui_sukusute_window_01 sliced 190). It opens on the next break (InitAsync
 * 0x41F4474: limitBreakLevelTmp = CurrentLimitBreakTimes + 1, below the cap); the steps run from the breaks done
 * (OnClickRewindButton / OnClickBackButton stop at CurrentLimitBreakTimes) to the last (OnClickStepButton / Forward, to
 * SelectableLimitBreakTimes); スキルLv上限 and スペシャルアピールLv上限 go from 10 + the breaks done to 10 + the breaks
 * picked, and the gauge lights its first notes up to the breaks picked, one more than them (DrawParameters 0x41F50E4,
 * Gauge1–5: the first is the card unbroken); 必要素材 is the steps' 解放Pt. against the held (pink); 解放 needs them
 * covered, else its off sprite and the 「素材が不足しています」 balloon, and with no step picked it's off with 0 needed and
 * no balloon. The support skill row (SupportSkill: rarity 9 and
 * 99 only) and the item icon under 必要素材 are left out (the simulator has neither), and so is the 解放Lv.UP effect.
 */
function LimitBreakPopup({ series, costs, save, lang, onCancel, onBreak }: {
  series: number;
  costs: number[] | undefined;
  save: GachaSave;
  lang: Lang;
  onCancel: () => void;
  onBreak: (to: number) => void;
}) {
  const t = TEXT[lang];
  const u = useCanvasUnit();
  const ref = useRef<HTMLDivElement>(null);
  useEscape(onCancel);
  // the card page's arrows move between cards on window keydown: not while this is up
  useEffect(() => {
    const stop = (e: KeyboardEvent) => (e.key === "ArrowLeft" || e.key === "ArrowRight") && e.stopImmediatePropagation();
    addEventListener("keydown", stop, true);
    return () => removeEventListener("keydown", stop, true);
  }, []);
  const last = lastBreak(costs);
  const from = Math.min(save.lbLv[series] ?? 0, last);
  const [to, setTo] = useState(Math.min(from + 1, last));
  const held = save.lb[series] ?? 0;
  const need = needFor(costs, from, to);
  const picked = to > from;
  const enough = held >= need;
  // the special appeal row shows when the card has one (CardDatasMasterExtension.HasSpecialAppeal): its last stage's
  // School Idol Stage special appeal
  const [hasSa, setHasSa] = useState(false);
  useEffect(() => {
    let live = true;
    loadCardDetail(series).then((d) => live && setHasSa(!!d.stages[d.stages.length - 1]?.sis[0]), () => {});
    return () => void (live = false);
  }, [series]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // PopupScaleAnimation: alpha in 0.1 s, scale 0.2 → 1 in 0.2 s (OutQuart)
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 100 });
    el.animate([{ transform: "scale(0.2)" }, { transform: "scale(1)" }], { duration: 200, easing: "cubic-bezier(0.25, 1, 0.5, 1)" });
  }, []);

  const W = 1056;
  const rows: { key: string; title: string }[] = [{ key: "skill", title: t.skill }, ...(hasSa ? [{ key: "sa", title: t.sa }] : [])];
  const skillsH = rows.length * 50 + (rows.length - 1) * 15;
  const yTitle = 0;
  const ySkills = 172 + 20;
  const yLevel = ySkills + skillsH + 20;
  const yNeed = yLevel + 130 + 20;
  const yFoot = yNeed + 200 + 20;
  const H = yFoot + 220;
  const cx = W / 2;
  const step = (n: number) => setTo((v) => Math.max(from, Math.min(last, v + n)));
  const stepButton = (sprite: string, x: number, label: string, onClick: () => void, disabled: boolean) => (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className={`absolute disabled:opacity-50 ${FOCUS}`} style={centred(u, x, yLevel + 78.5, 54, 60)}>
      <img src={ui(sprite)} alt="" className="h-full w-full" />
    </button>
  );

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onCancel}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t.lb} onClick={(e) => e.stopPropagation()} className="relative shrink-0 outline-none" style={{ width: W * u, height: H * u }}>
        <div className="pointer-events-none absolute inset-0" style={{ ...sliced(u, "ui_sukusute_window_01", 190, 190, 190, 190), boxSizing: "border-box" }} />
        {/* TitleArea: 「解放」 (52, white with the Title material's #629AB4 outline and underlay), Line0 (900 × 6) */}
        <Text style={{ ...rect(u, 0, yTitle + 64, W, 60), ...outlined("#629AB4", 0.09, `${0.3 * 52 * 0.05 * u}px ${52 * 0.05 * u}px 0 #629AB4`), fontSize: 52 * u }}>{t.lb}</Text>
        <img src={ui("ui_sukusute_line_01")} alt="" style={centred(u, cx + 4, yTitle + 152, 900, 6)} />
        {/* SkillTexts: per row, the band (ui_sukusute_obi_02, 438 × 40) and its title, before → after */}
        {rows.map((r, i) => {
          const y = ySkills + i * 65;
          const left = (W - 982) / 2;
          return (
            <div key={r.key}>
              <div style={{ ...centred(u, left + 220.153, y + 28, 438, 40), ...sliced(u, "ui_sukusute_obi_02", 4, 0, 30, 0), boxSizing: "border-box" }} />
              <Text align="left" style={{ ...rect(u, left + 220.153 - 219 + 25, y + 8 - 6, 400, 52), color: "#fff", fontSize: 30 * u }}>{r.title}</Text>
              <Text style={{ ...centred(u, left + 541.153 + 47, y + 29, 78, 50), color: BLACK, fontSize: 32 * u }}>{SKILL_LEVEL_BASE + from}</Text>
              <img src={ui("ui_sukusute_arrow_04")} alt="" style={centred(u, left + 703.153, y + 28, 12, 16)} />
              <Text style={{ ...centred(u, left + 541.153 + 277.4, y + 27, 113, 46), color: PINK, fontSize: 32 * u }}>{SKILL_LEVEL_BASE + to}</Text>
            </div>
          );
        })}
        {/* LevelUp: the steps (Rewind −308, Back −226, Step +223, Forward +308.1) round the gauge (5 grey notes, the
            first up to the breaks picked coloured) */}
        {stepButton("ui_sukusute_btn_minus_arrow", cx - 308, t.first, () => setTo(from), to <= from)}
        {stepButton("ui_sukusute_btn_minus", cx - 226, t.less, () => step(-1), to <= from)}
        <div className="absolute flex" style={{ left: (cx - 130.48) * u, top: (yLevel + 45) * u, gap: 2 * u }} aria-label={`${t.lv} ${to}`}>
          {Array.from({ length: 5 }, (_, i) => (
            <img key={i} src={ui(i <= to ? "ui_sukusute_icon_onpu" : "ui_sukusute_icon_onpu_gray")} alt="" style={{ width: 52 * u, height: 64 * u }} />
          ))}
        </div>
        {stepButton("ui_sukusute_btn_plus", cx + 223, t.more, () => step(1), to >= last)}
        {stepButton("ui_sukusute_btn_plus_arrow", cx + 308.1, t.last, () => setTo(last), to >= last)}
        {/* NeedMaterial: Line2, the 必要素材 band (ui_sukusute_obi_02_ctr, 640 × 40), 解放Pt. and held / needed */}
        <img src={ui("ui_sukusute_line_02")} alt="" style={centred(u, cx, yNeed, 894, 2)} />
        <div style={{ ...centred(u, cx, yNeed + 60, 640, 40), ...sliced(u, "ui_sukusute_obi_02_ctr", 23, 0, 23, 0), boxSizing: "border-box" }} />
        <Text style={{ ...centred(u, cx, yNeed + 59, 640, 60), color: "#fff", fontSize: 30 * u }}>{t.need}</Text>
        <Text align="left" style={{ ...rect(u, cx - 440.43, yNeed + 106, 253.6, 60), color: BLACK, fontSize: 32 * u }}>{t.pt}</Text>
        <Text align="right" style={{ ...rect(u, cx - 186.8, yNeed + 92.9, 404, 82), color: PINK, fontSize: 40 * u }} >{held.toLocaleString()}</Text>
        <Text align="left" style={{ ...rect(u, cx + 225.8, yNeed + 98, 34.8, 60), color: BLACK, fontSize: 40 * u }}>/</Text>
        <Text align="right" style={{ ...rect(u, cx + 164.3, yNeed + 92.9, 270.5, 82), color: BLACK, fontSize: 40 * u }}>{need.toLocaleString()}</Text>
        {/* Footer: Line, キャンセル (yellow) and 解放 (blue, or off), 272 × 112, sliced 28/28/40/28 */}
        <img src={ui("ui_sukusute_line_01")} alt="" style={centred(u, cx, yFoot + 23.8, 900, 6)} />
        <button type="button" onClick={onCancel} className={`absolute ${FOCUS}`} style={centred(u, 12 + 338, yFoot + 103, 272, 112)}>
          <span className="absolute inset-0" style={{ ...sliced(u, "ui_sukusute_btn_02_yellow", 28, 28, 28, 40), boxSizing: "border-box" }} />
          <Text style={{ position: "absolute", inset: 0, top: -7 * u, ...outlined("rgba(144,68,44,0.43)", 0.12), fontSize: 40 * u }}>{t.cancel}</Text>
        </button>
        <button type="button" disabled={!picked || !enough} onClick={() => onBreak(to)} className={`absolute ${FOCUS}`} style={centred(u, 12 + 687.1, yFoot + 103, 272, 112)}>
          <span className="absolute inset-0" style={{ ...sliced(u, picked && enough ? "ui_sukusute_btn_02_blue" : "ui_sukusute_btn_02_off", 28, 28, 28, 40), boxSizing: "border-box" }} />
          <Text style={{ position: "absolute", inset: 0, top: -6.6 * u, ...outlined(picked && enough ? "rgba(44,96,144,0.43)" : "rgba(80,80,80,0.3)", 0.12), fontSize: 40 * u }}>{t.lb}</Text>
        </button>
        {picked && !enough && (
          // MaterialNotEnough: the red balloon (342 × 86) over 解放, its icon and 「素材が不足しています」 (26)
          <div className="pointer-events-none absolute" style={centred(u, cx + 171.1, yFoot - 2, 342, 86)}>
            <img src={ui("ui_sukusute_hukidashi_red_02")} alt="" className="absolute inset-0 h-full w-full" />
            <img src={ui("ui_sukusute_icon_attention")} alt="" className="absolute" style={centred(u, 171 - 140.1, 43 - 12, 24, 24)} />
            <Text align="left" style={{ ...rect(u, 171 - 116.2, 43 - 32.7, 280, 41.4), color: BLACK, fontSize: 26 * u }}>{t.notEnough}</Text>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
