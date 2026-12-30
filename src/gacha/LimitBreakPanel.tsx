import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, TriangleAlert, X } from "lucide-react";
import { loadCardDetail } from "./cardDetail";
import { useEscape } from "./escape";
import { lastBreak, needFor, SKILL_LEVEL_BASE } from "./limitBreak";
import { applyLimitBreak, type GachaSave } from "./state";
import { ui } from "./TPopup";
import type { Lang } from "./strings";

/**
 * Limit breaks on a card you have (docs/card-viewer.md "Limit breaks"), in the site's look (the user's pick of three
 * mock-ups, #381): what the game's Training scene shows and does, not its sprites and frames.
 *
 * - The row (TrainingCardDetailPanel): a 解放 section with the LimitBreakGauge's notes (ui_sukusute_icon_onpu for a break
 *   done, _onpu_gray to come), 解放Lv. n / 4, the held 解放Pt., and 解放, filled where the game shows its accent mark
 *   (ui_sukusute_batch: the held Pt. pay for the next break) and outlined otherwise; MAX at the last break.
 * - The popup (TPopupTrainingLimitBreak): a dialog (a sheet from the bottom on a phone). It opens on the next break
 *   (InitAsync 0x41F4474); Rewind and Back go down to the breaks done, Step and Forward up to the last (cost doesn't limit
 *   the steps); スキルLv上限 and スペシャルアピールLv上限 go from 10 + the breaks done to 10 + the breaks picked; five
 *   notes, the first the card unbroken, lit to one more than the breaks picked (DrawParameters 0x41F50E4); 必要素材 is the
 *   steps' 解放Pt. against the held; 解放 needs them covered, else it's off with 「素材が不足しています」, and with no step
 *   picked it's off with 0 needed and no message. Left out, as the simulator has none of them: the support skill row
 *   (rarity 9 and 99 only), the material's item icon and the 解放Lv.UP effect.
 *
 * The rules are limitBreak.ts's.
 */

const TEXT = {
  ja: {
    lb: "解放", lv: "解放Lv.", pt: "解放Pt.", max: "MAX", skill: "スキルLv上限", sa: "スペシャルアピールLv上限", need: "必要素材",
    notEnough: "素材が不足しています", cancel: "キャンセル", close: "閉じる", first: "最初の段階へ", less: "1段階戻す", more: "1段階進める",
    last: "最後の段階へ",
  },
  en: {
    lb: "Limit break", lv: "Limit break", pt: "解放Pt.", max: "MAX", skill: "Skill Lv cap", sa: "Special appeal Lv cap", need: "Needed",
    notEnough: "Not enough 解放Pt.", cancel: "Cancel", close: "Close", first: "Back to the first step", less: "One step less",
    more: "One step more", last: "To the last step",
  },
};

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";

type Props = {
  series: number;
  costs: number[] | undefined;
  save: GachaSave;
  lang: Lang;
  /** stores a limit break; without it the row only shows where the card stands */
  onSave?: (next: GachaSave) => void;
  /** the card popup's narrow column, not the card page */
  compact?: boolean;
};

/** The 解放 section: where the card stands and the button to the popup. Nothing for a card without limit breaks. */
export function LimitBreakRow(props: Props) {
  if (!lastBreak(props.costs)) return null;
  // keyed by card: the page's arrows moving to another card close the popup
  return <Row key={props.series} {...props} />;
}

function Row(p: Props) {
  const t = TEXT[p.lang];
  const last = lastBreak(p.costs);
  const level = Math.min(p.save.lbLv[p.series] ?? 0, last);
  const held = p.save.lb[p.series] ?? 0;
  const atMax = level >= last;
  const canPay = !atMax && held >= needFor(p.costs, level, level + 1);
  const [open, setOpen] = useState(false);
  // the special appeal row shows when the card has one (CardDatasMasterExtension.HasSpecialAppeal): its last stage's
  // School Idol Stage special appeal. Fetched with the row, so the dialog opens with all its rows
  const [hasSa, setHasSa] = useState(false);
  useEffect(() => {
    let live = true;
    loadCardDetail(p.series).then((d) => live && setHasSa(!!d.stages[d.stages.length - 1]?.sis[0]), () => {});
    return () => void (live = false);
  }, [p.series]);
  return (
    <section className={p.compact ? "" : "mt-7"}>
      {p.compact ? (
        <div className="mb-1 font-jp text-[11px] font-medium text-white/60">{t.lb}</div>
      ) : (
        <h2 className="mb-2.5 font-jp text-[15px] font-medium">{t.lb}</h2>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Notes n={last} lit={level} size={p.compact ? 22 : 26} />
        <div className="font-jp text-xs text-muted">
          {t.lv}
          <div className="font-sans text-base tabular-nums text-fg">
            {level}
            <span className="text-sm text-muted"> / {last}</span>
          </div>
        </div>
        <div className="font-jp text-xs text-muted">
          {t.pt}
          <div className="font-sans text-base tabular-nums text-fg">{held.toLocaleString()}</div>
        </div>
        {p.onSave &&
          (atMax ? (
            <span className="ml-auto flex h-10 items-center rounded-md border border-line px-4 font-sans text-sm text-muted">{t.max}</span>
          ) : (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className={`ml-auto h-10 rounded-md px-5 font-jp text-sm font-medium ${FOCUS} ${canPay ? "bg-action-gradient text-white" : "border border-action text-action"}`}
            >
              {t.lb}
            </button>
          ))}
      </div>
      {open && p.onSave && <Popup {...p} onSave={p.onSave} from={level} last={last} held={held} hasSa={hasSa} onClose={() => setOpen(false)} />}
    </section>
  );
}

/** the game's LimitBreakGauge notes, `lit` of `n` coloured */
function Notes({ n, lit, size }: { n: number; lit: number; size: number }) {
  return (
    <span className="flex shrink-0" style={{ gap: size * 0.06 }} aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <img key={i} src={ui(i < lit ? "ui_sukusute_icon_onpu" : "ui_sukusute_icon_onpu_gray")} alt="" style={{ width: (size * 52) / 64, height: size }} />
      ))}
    </span>
  );
}

function Popup({ series, costs, save, lang, onSave, from, last, held, hasSa, onClose }: Props & {
  onSave: (next: GachaSave) => void;
  from: number;
  last: number;
  held: number;
  hasSa: boolean;
  onClose: () => void;
}) {
  const t = TEXT[lang];
  const ref = useRef<HTMLDivElement>(null);
  const [to, setTo] = useState(Math.min(from + 1, last));
  const need = needFor(costs, from, to);
  const picked = to > from;
  const short = picked && held < need;
  useEscape(onClose);
  // focus in the dialog while it's up, and back where it was (解放) after
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    return () => before?.focus({ preventScroll: true });
  }, []);
  // Tab goes round the dialog's buttons; no key goes on to the page's window listeners (the card page's arrows and
  // Space, the card popup's arrows). Escape is escape.ts's, on the window's capture, so it still comes first
  const onKeyDown = (e: ReactKeyboardEvent) => {
    e.stopPropagation();
    if (e.key !== "Tab" || !ref.current) return;
    const items = [...ref.current.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : i < 0 || i === items.length - 1 ? 0 : i + 1;
    e.preventDefault();
    items[next].focus();
  };

  const step = (label: string, Icon: typeof ChevronLeft, n: number, disabled: boolean) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => setTo(Math.max(from, Math.min(last, n)))}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line text-fg enabled:hover:border-muted disabled:opacity-30 ${FOCUS}`}
    >
      <Icon size={18} />
    </button>
  );

  // inside #root: escape.ts leaves Escape to dialogs outside it (the beta's feedback form)
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      // (a portal's events still bubble up the React tree: not on to the card popup's own backdrop)
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onKeyDown={onKeyDown}
      lang={lang}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t.lb}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-t-xl bg-surface text-fg shadow-2xl outline-none ring-1 ring-white/10 sm:rounded-xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="flex items-center border-b border-line py-1.5 pl-4 pr-1.5">
          <h2 className="font-jp text-base font-medium">{t.lb}</h2>
          <button type="button" onClick={onClose} aria-label={t.close} title={t.close} className={`ml-auto flex h-11 w-11 items-center justify-center rounded-md text-muted hover:text-fg ${FOCUS}`}>
            <X size={18} />
          </button>
        </div>
        <div className="p-4">
          <dl className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 gap-y-2 font-jp text-sm">
            {[t.skill, ...(hasSa ? [t.sa] : [])].map((label) => (
              <div key={label} className="contents">
                <dt className="text-muted">{label}</dt>
                <dd className="flex items-baseline gap-2 font-sans tabular-nums">
                  <span className="text-muted">{SKILL_LEVEL_BASE + from}</span>
                  <ChevronRight size={14} className="self-center text-muted" aria-hidden />
                  <span className={`w-6 text-right text-base ${picked ? "text-action" : "text-fg"}`}>{SKILL_LEVEL_BASE + to}</span>
                </dd>
              </div>
            ))}
          </dl>
          <div className="my-5 flex items-center justify-center gap-1.5">
            {step(t.first, ChevronsLeft, from, to <= from)}
            {step(t.less, ChevronLeft, to - 1, to <= from)}
            <span className="mx-1" role="img" aria-label={`${t.lv} ${to}`}>
              <Notes n={last + 1} lit={to + 1} size={28} />
            </span>
            {step(t.more, ChevronRight, to + 1, to >= last)}
            {step(t.last, ChevronsRight, last, to >= last)}
          </div>
          <div className="border-t border-line pt-3 font-jp text-sm">
            <div className="flex items-baseline gap-2">
              <span className="text-muted">{t.need}</span>
              <span className="ml-auto text-xs text-muted">{t.pt}</span>
              <span className="font-sans tabular-nums">
                <span className={short ? "text-amber-300" : "text-fg"}>{held.toLocaleString()}</span>
                <span className="text-muted"> / </span>
                <span className="text-base text-fg">{need.toLocaleString()}</span>
              </span>
            </div>
            {short && (
              <p className="mt-1.5 flex items-center justify-end gap-1 text-xs text-amber-300">
                <TriangleAlert size={13} aria-hidden />
                {t.notEnough}
              </p>
            )}
          </div>
        </div>
        <div className="flex gap-2 px-4 pb-4">
          <button type="button" onClick={onClose} className={`h-11 flex-1 rounded-md border border-line font-jp text-sm text-fg hover:border-muted ${FOCUS}`}>
            {t.cancel}
          </button>
          <button
            type="button"
            disabled={!picked || short}
            onClick={() => {
              const next = applyLimitBreak(save, series, costs, to);
              if (next) onSave(next);
              onClose();
            }}
            className={`h-11 flex-1 rounded-md font-jp text-sm font-medium text-white enabled:bg-action-gradient disabled:bg-white/10 disabled:text-white/40 ${FOCUS}`}
          >
            {t.lb}
          </button>
        </div>
      </div>
    </div>,
    document.getElementById("root") ?? document.body,
  );
}
