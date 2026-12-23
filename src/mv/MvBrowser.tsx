import { useEffect, useLayoutEffect, useRef } from "react";
import { X } from "lucide-react";
import { SekaiMvs } from "../home/sekai";

/**
 * The MV player's MVs list, over the player as the Fes×LIVE viewer's Archive is over a live (LiveBrowser): a modal
 * with the front page's Project SEKAI music select (SekaiMvs: unit tabs, jacket grid, song panel with its cast and
 * vocals), the MV playing chosen and scrolled to. Esc, the close button or the dimmed edge closes it; Tab stays inside.
 * The unit and member picked are kept on the device.
 */
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";

export function MvBrowser({ open, current, onClose }: { open: boolean; current: number; onClose: () => void }) {
  // focus in while open, back to what opened it after
  const dialogRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (open) {
      openerRef.current = document.activeElement as HTMLElement | null;
      dialogRef.current?.focus({ preventScroll: true });
      return;
    }
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
  }, [open]);
  // Esc closes; Tab stays inside (the player turns its own keys off while it's open)
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCloseRef.current();
        e.preventDefault();
      } else if (e.key === "Tab" && dialogRef.current) {
        const items = [...dialogRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')];
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
          last.focus();
          e.preventDefault();
        } else if (!e.shiftKey && document.activeElement === last) {
          first.focus();
          e.preventDefault();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;
  return (
    // as LiveBrowser over a live: opaque panel, the player dimmed on either side
    <div className="fixed inset-0 z-50 flex justify-center bg-black/70" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Project SEKAI MVs"
        onClick={(e) => e.stopPropagation()}
        className="relative flex h-full w-full max-w-6xl flex-col bg-ink text-fg outline-none md:border-x md:border-line"
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-line px-1.5 py-1 sm:px-2.5">
          <h2 className="pl-2.5 text-base font-medium">Project SEKAI MVs</h2>
          <button
            type="button"
            onClick={onClose}
            className={`ml-auto flex h-10 w-10 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-fg touch:h-11 touch:w-11 ${FOCUS}`}
            aria-label="Close"
            title="Close (Esc)"
          >
            <X size={20} />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto overscroll-contain px-3 pb-8 pt-1 sm:px-4">
          {/* the front page's music select (its unit tabs, jacket grid and song panel), the MV playing chosen */}
          <SekaiMvs linkClass="text-action underline underline-offset-4 hover:text-fg" embedded={{ current }} />
        </div>
      </div>
    </div>
  );
}
