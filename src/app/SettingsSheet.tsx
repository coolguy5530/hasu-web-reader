import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useDownloadsAvailable } from "../downloads/DownloadButton";
import { DownloadsPanel } from "../downloads/DownloadsPanel";
import { setUiLang, useUiLang, type UiLang } from "../i18n/lang";
import { InstallButton, useCanInstall } from "./install";

/**
 * The menu's settings (the game's SubMenu tile: its settings; docs/standalone-app.md): the UI language, Downloads (the
 * title menu's cache clear lives there), installing the app, and which build this is. Over the menu, on the page's body.
 */
export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const lang = useUiLang();
  const downloads = useDownloadsAvailable();
  const canInstall = useCanInstall();
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && !downloadsOpen && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose, downloadsOpen]);
  const choice = (value: UiLang, label: string, langAttr: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={lang === value}
      lang={langAttr}
      onClick={() => setUiLang(value)}
      className={`flex-1 rounded-full px-3 py-2 text-sm ${lang === value ? "bg-action-gradient font-medium text-white" : "border border-line text-fg hover:bg-ink"}`}
    >
      {label}
    </button>
  );
  return createPortal(
    <div data-over-menu data-theme="dark" className="fixed inset-0 z-[66] flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={lang === "ja" ? "設定" : "Settings"}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm overflow-hidden rounded-t-2xl border border-line bg-surface text-fg shadow-2xl sm:rounded-2xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-base font-medium" lang={lang}>
            {lang === "ja" ? "設定" : "Settings"}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 flex h-10 w-10 items-center justify-center rounded-md text-muted hover:text-fg">
            <X size={20} aria-hidden />
          </button>
        </div>
        <div className="space-y-5 px-4 py-4">
          <section>
            <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Language · 言語</h3>
            <div role="radiogroup" aria-label="Language" className="flex gap-2">
              {choice("en", "English", "en")}
              {choice("ja", "日本語", "ja")}
            </div>
            <p className="mt-2 text-xs text-muted" lang={lang}>
              {lang === "ja"
                ? "メニューやリストの言葉。ストーリーの字幕はリーダーの設定で選べます。"
                : "Menus, lists and live names. Story subtitles have their own choice in the reader."}
            </p>
          </section>
          {downloads && (
            <section>
              <button
                type="button"
                onClick={() => setDownloadsOpen(true)}
                className="flex w-full items-center justify-between rounded-xl border border-line px-4 py-3 text-left text-sm hover:bg-ink"
                lang={lang}
              >
                <span>{lang === "ja" ? "ダウンロード" : "Downloads"}</span>
                <span className="text-muted">›</span>
              </button>
            </section>
          )}
          {canInstall && (
            <section className="flex items-center justify-between">
              <span className="text-sm" lang={lang}>
                {lang === "ja" ? "アプリとしてインストール" : "Install as an app"}
              </span>
              <InstallButton />
            </section>
          )}
          <p className="text-[11px] text-muted">
            {__BETA__ ? `Beta${__BETA_SHA__ ? ` · ${__BETA_SHA__.slice(0, 8)}` : ""} · ` : ""}build {__BUILD_ID__}
          </p>
        </div>
      </div>
      {downloadsOpen &&
        createPortal(
          // (a click on it mustn't reach the sheet's backdrop through the React tree, a portal's events still do)
          <div onClick={(e) => e.stopPropagation()}>
            <DownloadsPanel onClose={() => setDownloadsOpen(false)} />
          </div>,
          document.body
        )}
    </div>,
    document.body
  );
}
