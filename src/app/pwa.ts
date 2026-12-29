/**
 * The installed app (docs/standalone-app.md): whether the site runs as one, Chrome's install offer, the service worker
 * (sw/sw.ts) and its updates. Every page's entry imports this (registerServiceWorker).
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
 * the site too, the same as the network would online. On the beta too (its own app: docs/standalone-app.md, phase 1).
 * Not on the dev server.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator) || !runsInstalled()) return;
  const base = import.meta.env.BASE_URL;
  const register = () =>
    void navigator.serviceWorker
      .register(`${base}sw.js`, { scope: base })
      .then(watchForUpdates)
      .catch(() => {});
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

/** how often an app left open looks for a new build when it comes back to the screen */
const UPDATE_CHECK_MS = 60 * 60_000;

/**
 * A new build's worker waits until the site's pages are closed (sw/sw.ts), which an installed app rarely is: offer it
 * ("New version · Reload", dismissable), always for the newest waiting build. Reload tells it to take over; every page
 * of the site that was on the old build then reloads onto the new one (the other app's window too, which would otherwise
 * run on with its old code's chunks gone; the reader and the viewers come back to their place). An app left open looks
 * again for a build when it comes back to the screen, at most hourly (the browser looks on page loads).
 */
function watchForUpdates(reg: ServiceWorkerRegistration) {
  const sw = navigator.serviceWorker;
  // (not the first worker taking the page, which changes nothing it runs)
  const hadController = Boolean(sw.controller);
  let reloading = false;
  sw.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  const watch = (worker: ServiceWorker | null) => {
    if (!worker) return;
    const check = () => {
      if (worker.state === "installed" && sw.controller) showUpdate(reg);
    };
    check();
    worker.addEventListener("statechange", check);
  };
  watch(reg.waiting);
  watch(reg.installing);
  reg.addEventListener("updatefound", () => watch(reg.installing));
  let checked = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || Date.now() - checked < UPDATE_CHECK_MS) return;
    checked = Date.now();
    void reg.update().catch(() => {});
  });
}

let updateBar: HTMLElement | null = null;
function showUpdate(reg: ServiceWorkerRegistration) {
  if (updateBar) return;
  // plain DOM (every page shows it, the reader and the viewers too), in the site's colour tokens (src/index.css); over
  // the front page's phone bar
  const bar = (updateBar = document.createElement("div"));
  bar.setAttribute("role", "status");
  bar.style.cssText =
    "position:fixed;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom) + 76px);z-index:90;display:flex;" +
    "align-items:center;gap:8px;padding:6px 6px 6px 16px;border-radius:999px;background:rgb(var(--c-surface));color:rgb(var(--c-fg));" +
    "border:1px solid rgb(var(--c-line));box-shadow:0 8px 24px rgba(0,0,0,.4);font:14px/1.2 system-ui,-apple-system,sans-serif;";
  const label = document.createElement("span");
  label.textContent = "New version";
  const button = (text: string, css: string) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.style.cssText = `border:0;border-radius:999px;font:inherit;${css}`;
    return b;
  };
  const reload = button("Reload", "padding:8px 14px;background:rgb(var(--c-action));color:rgb(var(--c-ink));font-weight:600;");
  reload.addEventListener("click", () => {
    reload.disabled = true;
    // the newest waiting build (another window may have switched already: then just reload)
    if (reg.waiting) reg.waiting.postMessage({ type: "skip-waiting" });
    else location.reload();
  });
  const close = button("×", "width:32px;height:32px;background:transparent;color:inherit;font-size:20px;line-height:1;");
  close.setAttribute("aria-label", "Not now");
  close.addEventListener("click", () => bar.remove());
  bar.append(label, reload, close);
  document.body.append(bar);
}

/**
 * App mode (docs/standalone-app.md, phase 2): the site as the game's app, its title screen first. The beta's testers
 * first (the user, 2026-12-27): on the beta build when it runs installed, or anywhere on the beta with `?app=1`.
 */
export function appMode(): boolean {
  if (!__BETA__ || typeof window === "undefined") return false;
  return runsInstalled() || new URLSearchParams(location.search).get("app") === "1";
}
