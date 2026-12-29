import { SquarePlus } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isIOS, onInstallPromptChange, pendingInstallPrompt, runsInstalled, takeInstallPrompt } from "./pwa";

/**
 * The front page's "Install app" button (docs/standalone-app.md, phase 0): installed, the site opens in its own window,
 * and with its service worker (sw/sw.ts) without a network.
 *
 * - Chrome and Edge: their own install offer, kept from the page's start (pwa.ts).
 * - Safari has no such offer: on an iPhone or iPad the button says where Add to Home Screen is (in Safari, and in
 *   Chrome, Firefox and Edge, which have it since iOS 16.4; not in an app's own browser, Discord's or Instagram's, which
 *   can't), on a Mac (Safari 17's Add to Dock) where that is.
 * - Nothing in Firefox on a computer (it can't install sites), nor once the site runs installed.
 * - On the beta it installs the beta's own app, "Hasu Archive Beta" (vite.config.ts betaApp).
 */
export type InstallKind = "prompt" | "ios" | "mac" | null;

/** apps' own browsers on iOS, which have no Add to Home Screen (an app opening Safari's own view can't be told apart) */
const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|Line\/|Twitter|Discord|MicroMessenger|GSA\//;

function installKind(): InstallKind {
  if (typeof window === "undefined") return null;
  if (runsInstalled()) return null;
  if (pendingInstallPrompt()) return "prompt";
  const ua = navigator.userAgent;
  if (isIOS(ua)) return /Safari\//.test(ua) && !IN_APP.test(ua) ? "ios" : null;
  const safari = /Safari\//.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/.test(ua);
  const version = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0);
  if (/Macintosh/.test(ua) && safari && version >= 17) return "mac";
  return null;
}

export const INSTALL_HINT: Record<"ios" | "mac", string> = {
  ios: "Tap Share, then Add to Home Screen.",
  mac: "In Safari's menu bar: File › Add to Dock.",
};

/** How this browser installs the site now (its prompt, or Safari's menu), or null; kept current. */
export const useInstallKind = () => useSyncExternalStore(onInstallPromptChange, installKind, () => null);
/** Whether this browser can install the site now, kept current. */
export const useCanInstall = () => useInstallKind() !== null;
/** Show the browser's own install offer (kind "prompt"); taken before it's shown, so it shows once. */
export const promptInstall = () => void takeInstallPrompt()?.prompt().catch(() => {});

/** The button, the size of the light-mode toggle beside it; `className` places it in its row. */
export function InstallButton({ className }: { className?: string }) {
  const kind = useInstallKind();
  const [hint, setHint] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // the hint closes on a tap elsewhere or Escape
  useEffect(() => {
    if (!hint) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setHint(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setHint(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [hint]);

  if (!kind) return null;
  const onClick = () => {
    if (kind === "prompt") promptInstall();
    else setHint((h) => !h);
  };
  return (
    <div ref={box} className={`relative ${className ?? ""}`}>
      <button
        type="button"
        onClick={onClick}
        aria-label="Install app"
        aria-expanded={kind === "prompt" ? undefined : hint}
        className="flex h-11 w-11 items-center justify-center rounded-md text-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
      >
        <SquarePlus size={20} aria-hidden />
      </button>
      {hint && kind !== "prompt" && (
        <p
          role="status"
          className="absolute right-0 top-full z-[60] mt-1 w-max max-w-[16rem] rounded-md border border-line bg-surface px-3 py-2 text-sm text-fg shadow-lg"
        >
          {INSTALL_HINT[kind]}
        </p>
      )}
    </div>
  );
}
