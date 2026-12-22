/**
 * The character viewer's report (the user's ask, 2026-12-20): how its backgrounds are used and what fails, sent to
 * the signer's `/viewer-report` (services/asset-signer/loadReport.mjs) for the admin site's Viewer tab
 * (docs/monitoring.md). One per visit, the first time the page is hidden or closed, with the counts so far (the admin
 * counts each crash-free report as a visit, and the report has no tag to tell a page's reports apart: what's done
 * after that first hide isn't counted); and one more at once when the page crashes, which the admin counts as a crash
 * only. Counts, a device class and a crash's message only, as the load reports (src/loadReport.ts): nothing that
 * identifies anyone, no localhost. Unlike them it goes out from the beta too, where the viewer is being tried.
 */
import { deviceClass, sendReport } from "../loadReport";

type Kind = "story" | "room" | "transparent" | "none" | "own";
type Fail = "background" | "room" | "ownOpen" | "ownStore" | "sceneSave" | "sceneLoad";

const started = performance.now();
const bg: Record<Kind, number> = { story: 0, room: 0, transparent: 0, none: 0, own: 0 };
const fails: Record<Fail, number> = { background: 0, room: 0, ownOpen: 0, ownStore: 0, sceneSave: 0, sceneLoad: 0 };
let ownUploads = 0;
/** The visit's report went out. */
let sent = false;

function on(): boolean {
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  return !!import.meta.env.VITE_ASSET_BASE_URL && typeof navigator.sendBeacon === "function" &&
    (!local || import.meta.env.VITE_LOAD_REPORT_LOCAL === "1");
}

function send(crash: string | null = null) {
  if (!on()) return;
  sendReport("/viewer-report", {
    page: "characters", device: deviceClass().device, secs: Math.round((performance.now() - started) / 1000),
    bg, ownUploads, fails, crash: crash?.slice(0, 200) ?? null,
  });
}

function flush() {
  if (sent) return;
  sent = true;
  send();
}
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
window.addEventListener("pagehide", flush);

/** A background picked by the viewer (not one a link or a saved scene brought): which kind. */
export function countBackground(kind: Kind) {
  bg[kind]++;
}

/** A picture file picked for Your picture. */
export function countOwnUpload() {
  ownUploads++;
}

/** Something that failed: an app background or room that didn't load, Your picture that didn't open or keep, a scene. */
export function countFail(what: Fail) {
  fails[what]++;
}

/**
 * The browser took the 3D view away (webglcontextlost: the GPU out of memory, or its process gone), sent at once as a
 * crash, with the JS heap where the browser tells it (Chrome) and whether a room or her own picture was on.
 */
export function reportContextLost(what: { room: boolean; own: boolean }) {
  const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
  send(`WebGL context lost${heap ? `, heap ${Math.round(heap / 1048576)} MB` : ""}${what.room ? ", a room on" : ""}${what.own ? ", own picture on" : ""}`);
}

/** The page crashed (the error boundary caught it): sent at once, with the counts so far. */
export function reportCrash(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  // a message can carry a URL (a failed fetch): not sent
  send(message.replace(/\b\w+:\/\/\S+/g, "<url>"));
}
