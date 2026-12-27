import { SquarePlus } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { runsInstalled } from "./pwa";

/**
 * The front page's "Install app" button (docs/standalone-app.md, phase 0): installed, the site opens in its own window,
 * and with its service worker (sw/sw.ts) without a network.
 *
 * - Chrome and Edge offer the install through `beforeinstallprompt`, kept here from the page's start (this module is
 *   imported by main.tsx; the event can come before the front page's code has loaded). Kept rather than left to Chrome,
 *   which on Android would put its own install bar over a shared link's page.
 * - Safari has no such event: on an iPhone or iPad the button says where Add to Home Screen is, on a Mac (Safari 17's
 *   Add to Dock) where that is.
 * - Nothing in Firefox on a computer (it can't install sites), nor once the site runs installed.
 * - Nothing on the beta yet: its installed app needs its own name and a way in for the invite (phase 1).
 */
type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let prompt: InstallPrompt | null = null;
const subscribers = new Set<() => void>();
const changed = () => subscribers.forEach((f) => f());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    prompt = e as InstallPrompt;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    prompt = null;
    changed();
  });
}

type InstallKind = "prompt" | "ios" | "mac" | null;

function installKind(): InstallKind {
  if (typeof window === "undefined" || __BETA__) return null;
  if (runsInstalled()) return null;
  if (prompt) return "prompt";
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac: tell it by its touch screen
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  const safari = /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/.test(ua);
  const version = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0);
  if (/Macintosh/.test(ua) && safari && version >= 17) return "mac";
  return null;
}

function subscribe(f: () => void) {
  subscribers.add(f);
  return () => subscribers.delete(f);
}

const HINT: Record<"ios" | "mac", string> = {
  ios: "Tap Share, then Add to Home Screen.",
  mac: "In Safari's menu bar: File › Add to Dock.",
};

/** The button, the size of the light-mode toggle beside it; `className` places it in its row. */
export function InstallButton({ className }: { className?: string }) {
  const kind = useSyncExternalStore(subscribe, installKind, () => null);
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
    if (kind === "prompt" && prompt) {
      const p = prompt;
      void p.prompt();
      void p.userChoice.then(() => {
        // one prompt per event: Chrome sends another if it can be offered again
        if (prompt === p) prompt = null;
        changed();
      });
    } else setHint((h) => !h);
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
          {HINT[kind]}
        </p>
      )}
    </div>
  );
}
