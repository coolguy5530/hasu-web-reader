import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * The game's filter popup (`ArchiveFilterPopup`, the archive list's; the gacha list's filter uses it too), look and
 * all: kept when the rest of the lists was redone (docs/ui.md).
 *
 * Every GradientColor in the game's archive list and its popups runs left #65defc to right #938aff: the site's
 * `action-gradient` (tailwind.config.js), on the filled controls site-wide.
 */
export const GAME_GRADIENT = "bg-action-gradient";

/** The popup's section labels (スクコネ, 出演者): a #73a1ff pill with white text. */
export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="mb-1.5 mt-3 inline-block rounded-full bg-[#73a1ff] px-3 py-0.5 font-jp text-[11px] font-medium text-white first:mt-1">{children}</div>;
}

/**
 * CommonRadioButton row: label + options, each a ring holding a gradient dot when on (the game's ring is
 * #e7e9ea on white; slate here on the dark theme). Equal columns from sm up; on narrow phones an option
 * that doesn't fit (With×MEETS) wraps to a second line rather than squeezing its neighbours.
 */
export function RadioRow<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: ReactNode;
  value: T;
  options: { value: T; label: string; disabled?: boolean; title?: string }[];
  onChange: (v: T) => void;
}) {
  const labelId = useId();
  return (
    <div className="flex items-center gap-2 py-1">
      <div id={labelId} className="w-16 shrink-0 font-jp text-xs text-slate-300 sm:w-20">
        {label}
      </div>
      <div className="flex flex-1 flex-wrap gap-x-1" role="radiogroup" aria-labelledby={labelId}>
        {options.map((o) => {
          const on = value === o.value;
          return (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={o.disabled}
              title={o.title}
              onClick={() => onChange(o.value)}
              className={`group/radio flex flex-1 basis-auto items-center gap-1.5 whitespace-nowrap rounded-full px-1 py-1 text-left font-jp text-[11px] transition sm:basis-0 disabled:cursor-not-allowed disabled:opacity-35 ${
                on ? "text-white" : "text-slate-300 enabled:hover:text-white"
              }`}
            >
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 transition ${
                  on ? "border-slate-200" : "border-slate-600 group-enabled/radio:group-hover/radio:border-slate-400"
                }`}
              >
                {on && <span className={`h-2 w-2 rounded-full ${GAME_GRADIENT}`} />}
              </span>
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * A two-button popup over the whole page in the same look: the game's confirmations (TPopupConfirmMovieDownload: its
 * text, btnCancel and btnOk), the downloads' size (src/downloads/DownloadButton.tsx). Escape and a tap outside cancel.
 */
export function ConfirmPopup({
  title,
  children,
  onOk,
  onCancel,
  labels,
}: {
  title: string;
  children: ReactNode;
  onOk: () => void;
  onCancel: () => void;
  labels: { cancel: string; ok: string };
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);
  // on the page's body: a parent with paint containment (the live list's cells, content-visibility) would hold a fixed
  // popup inside itself
  return createPortal(
    // data-confirm-popup: the Story menu's keys stand aside while it's open (StorySelector.tsx); the backdrop's click
    // stops here (a portal's events still bubble to its React parents: the Downloads screen's own backdrop)
    <div
      data-confirm-popup
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/60 p-4"
      onClick={(e) => {
        e.stopPropagation();
        onCancel();
      }}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm overflow-hidden rounded-2xl border border-slate-700 bg-[#111723] text-left shadow-2xl outline-none"
      >
        <div className={`relative flex items-center justify-center overflow-hidden py-2.5 ${GAME_GRADIENT}`}>
          <span aria-hidden className="absolute -left-4 top-1/2 h-12 w-12 -translate-y-1/2 rotate-45 bg-white/10" />
          <span aria-hidden className="absolute left-5 top-1/2 h-12 w-12 -translate-y-1/2 rotate-45 bg-white/10" />
          <span className="relative text-sm font-medium text-white drop-shadow-sm">{title}</span>
        </div>
        <div className="px-5 py-4 text-sm leading-relaxed text-slate-200">{children}</div>
        <div className="grid grid-cols-2 gap-2 border-t border-slate-800 px-4 py-3 text-sm">
          <button type="button" onClick={onCancel} className="rounded-full border border-slate-600 py-2 text-slate-200 hover:bg-slate-800">
            {labels.cancel}
          </button>
          <button type="button" onClick={onOk} className={`rounded-full py-2 font-medium text-white shadow hover:brightness-110 ${GAME_GRADIENT}`}>
            {labels.ok}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

export function Popup({
  title,
  children,
  onOk,
  onReset,
  onCancel,
  labels,
}: {
  title: string;
  children: ReactNode;
  onOk: () => void;
  onReset: () => void;
  onCancel: () => void;
  labels: { cancel: string; reset: string; ok: string };
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-3" onClick={onCancel}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-700 bg-[#111723] shadow-2xl outline-none"
      >
        {/* HeaderArea: the gradient, with title_deco_01's faint white diamonds on the left */}
        <div className={`relative flex items-center justify-center overflow-hidden py-2.5 ${GAME_GRADIENT}`}>
          <span aria-hidden className="absolute -left-4 top-1/2 h-12 w-12 -translate-y-1/2 rotate-45 bg-white/10" />
          <span aria-hidden className="absolute left-5 top-1/2 h-12 w-12 -translate-y-1/2 rotate-45 bg-white/10" />
          <span aria-hidden className="absolute left-14 -top-7 h-12 w-12 rotate-45 bg-white/[0.07]" />
          <span className="relative font-jp text-sm font-medium text-white drop-shadow-sm">{title}</span>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-2">{children}</div>
        <div className="grid grid-cols-3 gap-2 border-t border-slate-800 px-4 py-2.5 font-jp text-xs">
          {/* ButtonArea, in the game's order */}
          <button type="button" onClick={onCancel} className="rounded-full border border-slate-600 py-1.5 text-slate-200 hover:bg-slate-800">
            {labels.cancel}
          </button>
          <button type="button" onClick={onReset} className="rounded-full border border-slate-600 py-1.5 text-slate-200 hover:bg-slate-800">
            {labels.reset}
          </button>
          <button type="button" onClick={onOk} className={`rounded-full py-1.5 font-medium text-white shadow hover:brightness-110 ${GAME_GRADIENT}`}>
            {labels.ok}
          </button>
        </div>
      </div>
    </div>
  );
}

/** A choice of actions in the game's popup (a download's Pause / Cancel, Play / Remove): a tap outside or Close does
 * nothing. A `danger` action is in the page's warning colour. */
export function ActionPopup({
  title,
  children,
  actions,
  onClose,
}: {
  title: string;
  children?: ReactNode;
  actions: { label: string; onClick: () => void; danger?: boolean }[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // (the latest onClose, without the focus moving back to the box at each of the parent's draws: a download's progress)
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  // on the page's body, as ConfirmPopup
  return createPortal(
    <div
      data-confirm-popup
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/60 p-4"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm overflow-hidden rounded-2xl border border-slate-700 bg-[#111723] text-left shadow-2xl outline-none"
      >
        <div className={`relative flex items-center justify-center overflow-hidden py-2.5 ${GAME_GRADIENT}`}>
          <span aria-hidden className="absolute -left-4 top-1/2 h-12 w-12 -translate-y-1/2 rotate-45 bg-white/10" />
          <span aria-hidden className="absolute left-5 top-1/2 h-12 w-12 -translate-y-1/2 rotate-45 bg-white/10" />
          <span className="relative px-12 text-sm font-medium text-white drop-shadow-sm">{title}</span>
        </div>
        {children && <div className="px-5 pt-4 text-sm leading-relaxed text-slate-200">{children}</div>}
        <div className="flex flex-col gap-2 px-4 py-4 text-sm">
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              onClick={() => {
                onClose();
                a.onClick();
              }}
              className={`rounded-full border py-2 hover:bg-slate-800 ${a.danger ? "border-rose-400/50 text-rose-300" : "border-slate-600 text-slate-100"}`}
            >
              {a.label}
            </button>
          ))}
          <button type="button" onClick={onClose} className="py-2 text-slate-400 hover:text-slate-200">
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
