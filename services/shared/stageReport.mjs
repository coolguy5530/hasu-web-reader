// School Idol Stage's report (docs/monitoring.md, "Stage reports"): how a run of a live ended and the page's modes,
// shared by the signer that logs them (asset-signer/loadReport.mjs) and the admin site's Stage tab (admin/server.mjs).

/** how a run ended, as its last report says (src/stage/telemetry.ts on the idol-stage slice) */
export const STAGE_OUTCOMES = [
  "load-failed", // the stages, the song's chart or the live didn't load (`step`)
  "left-loading", // gone back, or the page closed, while it loaded
  "not-started", // loaded, and left before Start
  "playing", // the page was hidden mid-live and nothing came after (closed or dropped while in the background)
  "left", // Back, or the page closed, mid-live
  "retired", // Quit in the live's menu
  "restarted", // Start over in the menu, or Start again from the result: the next run carries on
  "cleared", // the result, at or over the first target
  "missed", // the result, under it
  "reloaded", // the page was reloaded mid-live (told by the next page)
  "killed", // the page ended mid-live without closing, on screen (a crash, out of memory; told by the next page)
  "killed-hidden", // the same in the background
  "discarded", // the browser dropped the tab mid-live and reloaded it
];
/** outcomes that mean the live started (the countdown ran) */
export const STAGE_STARTED = ["playing", "left", "retired", "restarted", "cleared", "missed", "reloaded", "killed", "killed-hidden", "discarded"];
/** outcomes logged as WARNING (with a script error or a lost WebGL context too) */
export const STAGE_FAILED = ["load-failed", "killed", "killed-hidden", "discarded"];
export const STAGE_MODES = ["standard", "learning", "dream", "daily", "grade", "challenge"];
/** what didn't load: the stage lists, the song's chart, the stage or deck (something the engine doesn't port), the live */
export const STAGE_STEPS = ["stages", "chart", "set", "live"];
