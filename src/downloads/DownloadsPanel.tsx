import { HardDriveDownload, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ConfirmPopup } from "../components/GamePopup";
import { useDownloadsAvailable } from "./DownloadButton";
import { downloadsSpace, formatMB, listDownloads, onDownloadsChange, removeAllDownloads, removeDownload, type DownloadRecord } from "./downloads";

/**
 * The Downloads screen (src/downloads/downloads.ts): what's on this device and its size, Remove, and Remove all (the
 * game's cache clear, TitleMenuPopup.OnClickCacheClear). Downloads go after 14 days unopened, as the game's did.
 */
export function DownloadsPanel({ onClose }: { onClose: () => void }) {
  const [records, setRecords] = useState<DownloadRecord[] | null>(null);
  const [space, setSpace] = useState<{ bytes: number; quota: number | null } | null>(null);
  const [clearing, setClearing] = useState(false);
  useEffect(() => {
    const load = () => {
      void listDownloads().then((r) => setRecords(r.sort((a, b) => b.savedAt - a.savedAt)));
      void downloadsSpace().then(setSpace);
    };
    load();
    return onDownloadsChange(load);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && !clearing && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose, clearing]);

  const groups: [string, DownloadRecord[]][] = [
    ["Story", (records ?? []).filter((r) => r.kind === "story")],
    ["Lives", (records ?? []).filter((r) => r.kind === "live")],
  ];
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
          {records && records.length === 0 && (
            <p className="py-6 text-center text-sm text-muted">Nothing downloaded yet. Download a story episode or a live to watch it offline.</p>
          )}
          {groups.map(([label, list]) =>
            list.length ? (
              <section key={label} className="mb-4">
                <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">{label}</h3>
                <ul className="divide-y divide-line">
                  {list.map((r) => (
                    <li key={r.id} className="flex items-center gap-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm">{r.title}</div>
                        <div className="text-xs text-muted">{r.complete ? formatMB(r.bytes) : "Not finished"}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void removeDownload(r.id)}
                        aria-label={`Remove ${r.title}`}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted hover:text-fg"
                      >
                        <Trash2 size={18} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null
          )}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-xs text-muted">
          <span>
            {space ? `${formatMB(space.bytes)} used` : ""}
            {space?.quota ? ` · ${formatMB(space.quota)} available` : ""}
          </span>
          {records && records.length > 0 && (
            <button type="button" onClick={() => setClearing(true)} className="rounded-full border border-line px-3 py-1 text-fg hover:bg-ink">
              Remove all
            </button>
          )}
        </div>
      </div>
      {clearing && (
        <ConfirmPopup
          title="Remove all"
          labels={{ cancel: "Cancel", ok: "Remove all" }}
          onCancel={() => setClearing(false)}
          onOk={() => {
            setClearing(false);
            void removeAllDownloads();
          }}
        >
          Remove every download from this device? You can download them again later.
        </ConfirmPopup>
      )}
    </div>
  );
}

/** The header's Downloads button (the installed app only), opening the screen above. */
export function DownloadsButton({ className = "" }: { className?: string }) {
  const available = useDownloadsAvailable();
  const [open, setOpen] = useState(false);
  if (!available) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Downloads"
        className={`flex h-11 w-11 items-center justify-center rounded-md text-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-action ${className}`}
      >
        <HardDriveDownload size={20} aria-hidden />
      </button>
      {open && createPortal(<DownloadsPanel onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}
