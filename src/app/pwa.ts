/**
 * The installed app (docs/standalone-app.md): whether the site runs as one, Chrome's install offer, and the service
 * worker (sw/sw.ts). Every page's entry imports this (registerServiceWorker).
 */

/** Opened from the Home Screen, the Dock or an installed app's window, not a browser tab. */
export function runsInstalled(): boolean {
  return matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** An iPhone, iPod or iPad (iPadOS reports itself as a Mac: told by its touch screen). */
export function isIOS(ua = navigator.userAgent): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/**
 * Chrome and Edge's install offer (`beforeinstallprompt`), kept from every page's start for the front page's Install
 * app button (install.tsx): the event can come before the front page's code has loaded. Kept rather than left to
 * Chrome, which on Android would put its own install bar over a shared link's page (every page links the manifest).
 */
export type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
let installPrompt: InstallPrompt | null = null;
const promptSubscribers = new Set<() => void>();
const promptChanged = () => promptSubscribers.forEach((f) => f());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installPrompt = e as InstallPrompt;
    promptChanged();
  });
  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    promptChanged();
  });
}

export const pendingInstallPrompt = () => installPrompt;

/** Use the offer once (Chrome sends another if it can be offered again). */
export function takeInstallPrompt(): InstallPrompt | null {
  const p = installPrompt;
  installPrompt = null;
  promptChanged();
  return p;
}

export function onInstallPromptChange(f: () => void) {
  promptSubscribers.add(f);
  return () => {
    promptSubscribers.delete(f);
  };
}

/**
 * Register the service worker, after the page's load, when the site runs installed. Not in a browser tab: the worker
 * precaches the built code (5.4 MB, 2026-12-27), which on a phone would compete with a shared link's first downloads,
 * for an offline copy a tab doesn't need. Once the installed app has registered it, it answers that browser's tabs of
 * the site too, the same as the network would online. Not on the dev server, nor on the beta (its build has no worker
 * yet: vite.config.ts).
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || __BETA__ || !("serviceWorker" in navigator) || !runsInstalled()) return;
  const base = import.meta.env.BASE_URL;
  const register = () => void navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => {});
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}
