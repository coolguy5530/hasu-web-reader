import { HardDriveDownload } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { DownloadsPanel } from "../downloads/DownloadsPanel";
import { useDownloadsAvailable } from "../downloads/DownloadButton";
import { useUiLang } from "../i18n/lang";
import { assetUrl } from "../remoteAssets";

/** shown once a session: a reload or a page change inside the app doesn't bring it back */
const SEEN_KEY = "hasu-app-title-seen";

/** Whether the title screen is still to show this session. */
export function titlePending(): boolean {
  try {
    return sessionStorage.getItem(SEEN_KEY) !== "1";
  } catch {
    return false;
  }
}

/**
 * App mode's title screen (src/app/pwa.ts appMode; docs/standalone-app.md, phase 2): the game's home wallpaper, the
 * site's name and "Tap to start", once each time the app starts. Its corner button opens Downloads, where the game's
 * title menu kept its cache clear (TitleMenuPopup.OnClickCacheClear). The game's own title art isn't in the bucket.
 */
export function AppTitle({ onStart }: { onStart: () => void }) {
  const lang = useUiLang();
  const downloads = useDownloadsAvailable();
  const [panel, setPanel] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const start = () => {
    if (leaving) return;
    try {
      sessionStorage.setItem(SEEN_KEY, "1");
    } catch {
      // storage blocked: it shows again next load
    }
    setLeaving(true);
    window.setTimeout(onStart, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 350);
  };
  useEffect(() => {
    // (Enter or Space on its Downloads button presses that, not the title)
    const key = (e: KeyboardEvent) =>
      !panel && (e.key === "Enter" || e.key === " ") && !(e.target as HTMLElement | null)?.closest?.("button") && start();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return createPortal(
    <div
      data-theme="dark"
      role="dialog"
      aria-modal="true"
      aria-label="Hasunosora Archive"
      onClick={start}
      className={`fixed inset-0 z-[80] cursor-pointer overflow-hidden bg-ink transition-opacity duration-300 ${leaving ? "opacity-0" : "opacity-100"}`}
    >
      <img src={assetUrl("/assets/live/ui/home/image_home_wallpaper_default.webp")} alt="" className="absolute inset-0 h-full w-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-t from-ink/85 via-transparent to-ink/30" />
      {downloads && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setPanel(true);
          }}
          aria-label={lang === "ja" ? "ダウンロード" : "Downloads"}
          className="absolute right-4 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm"
          style={{ top: "calc(env(safe-area-inset-top) + 12px)" }}
        >
          <HardDriveDownload size={20} aria-hidden />
        </button>
      )}
      <div className="absolute inset-x-0 text-center text-white" style={{ bottom: "calc(env(safe-area-inset-bottom) + 64px)" }}>
        <p className="text-3xl font-medium tracking-tight drop-shadow">Hasunosora Archive</p>
        <p className="mt-6 animate-pulse text-sm font-medium uppercase tracking-[0.3em] text-white/90" lang={lang}>
          {lang === "ja" ? "タップしてスタート" : "Tap to start"}
        </p>
      </div>
      {panel &&
        createPortal(
          <div onClick={(e) => e.stopPropagation()}>
            <DownloadsPanel onClose={() => setPanel(false)} />
          </div>,
          document.body
        )}
    </div>,
    document.body
  );
}
