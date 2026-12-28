import { X } from "lucide-react";
import { useEffect } from "react";
import { DownloadsScreen } from "./DownloadsScreen";

/**
 * The Downloads screen (DownloadsScreen.tsx) as a sheet over the page, for Settings and the app's title screen; the front
 * page has it as its Downloads tab.
 */
export function DownloadsPanel({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    // (a popup over the sheet takes its own Escape)
    const key = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector("[data-confirm-popup]") && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div data-over-menu data-theme="dark" className="fixed inset-0 z-[85] flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Downloads"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-line bg-surface text-fg shadow-2xl sm:rounded-2xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-base font-medium">Downloads</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 flex h-10 w-10 items-center justify-center rounded-md text-muted hover:text-fg">
            <X size={20} aria-hidden />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <DownloadsScreen />
        </div>
      </div>
    </div>
  );
}
