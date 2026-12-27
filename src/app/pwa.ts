/**
 * The installed app (docs/standalone-app.md): whether the site runs as one, and its service worker (sw/sw.ts).
 */

/** Opened from the Home Screen, the Dock or an installed app's window, not a browser tab. */
export function runsInstalled(): boolean {
  return matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/**
 * Register the service worker, after the page's load, when the site runs installed. Not in a browser tab: the worker
 * precaches the built code (5.4 MB, 2026-12-27), which on a phone would compete with a shared link's first downloads,
 * for an offline copy a tab doesn't need. Once the installed app has registered it, it answers that browser's tabs of
 * the site too, the same as the network would online. Every page's entry calls this. Not on the dev server, nor on the
 * beta (its build has no worker yet: vite.config.ts).
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || __BETA__ || !("serviceWorker" in navigator) || !runsInstalled()) return;
  const base = import.meta.env.BASE_URL;
  const register = () => void navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => {});
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}
