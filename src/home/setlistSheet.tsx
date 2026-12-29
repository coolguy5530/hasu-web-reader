import { useEffect, useRef, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { Play, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { jstDate, liveLink } from "../live/format";
import { LiveContext, MemberRow, SetlistJackets, type StageLive } from "./clips";
import { isJapanese, useLiveName } from "../i18n/liveNames";

/**
 * A concert's setlist on a phone, where the list can't point the stage at it (no hover, and the stage is above the list):
 * a sheet from the foot of the screen with its picture, where it was and where it falls in the story, its songs as the
 * game's jackets (each opening the viewer at that song) and Watch. Opened by the setlist button on the concert's row
 * (Home.tsx); Escape, the ✕ or a tap outside it closes it, and focus goes back to the button.
 */
export function SetlistSheet({ live, opener, onClose }: { live: StageLive; opener: MutableRefObject<HTMLElement | null>; onClose: () => void }) {
  const liveName = useLiveName();
  const panel = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // the button that opened it, passed in: Safari doesn't focus a tapped button, so document.activeElement won't say
    const back = opener.current;
    closeButton.current?.focus();
    // the page doesn't scroll under the sheet
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab" || !panel.current) return;
      // focus stays in the sheet (aria-modal)
      const items = [...panel.current.querySelectorAll<HTMLElement>("a[href], button")];
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      root.style.overflow = overflow;
      back?.focus();
    };
  }, [onClose, opener]);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end bg-black/60" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={`Setlist of ${liveName(live.name)}`}
        className="max-h-[88dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl bg-surface px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-3 text-fg"
      >
        <div className="flex items-start gap-3">
          <p lang={isJapanese(liveName(live.name)) ? "ja" : undefined} className="min-w-0 flex-1 pt-2.5 font-jp font-medium leading-snug">
            {liveName(live.name)}
          </p>
          <button
            ref={closeButton}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-2.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
          >
            <X size={20} aria-hidden />
          </button>
        </div>
        <div className="mt-1 flex items-center gap-3 text-xs text-muted">
          <span className="tabular-nums">{jstDate(live.liveStart)}</span>
          <MemberRow ids={live.members} />
        </div>
        <LiveContext venue={live.venue} after={live.after} />
        {live.thumbnail && <img src={assetUrl(`/assets/${live.thumbnail}`)} alt="" className="mt-3 aspect-video w-full rounded-lg bg-line object-cover" />}
        {live.setlist.length > 0 && (
          <SetlistJackets live={live.id} name={liveName(live.name)} duration={live.duration} setlist={live.setlist} cols={4} className="mt-4" />
        )}
        <a
          href={liveLink(live.id)}
          className="mt-5 flex h-12 items-center justify-center gap-2 rounded-full bg-action-gradient text-[15px] font-medium text-white hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action active:brightness-[0.78]"
        >
          <Play size={18} fill="currentColor" aria-hidden />
          Watch
        </a>
      </div>
    </div>,
    document.body,
  );
}
