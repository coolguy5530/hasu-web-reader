// The character viewer's report (docs/monitoring.md, "Viewer reports"): its background kinds and failure kinds, shared
// by the signer that logs them (asset-signer/loadReport.mjs) and the admin site's Viewer tab (admin/server.mjs).
export const VIEWER_BGS = ["story", "room", "transparent", "none", "own"];
export const VIEWER_FAILS = ["background", "room", "ownOpen", "ownStore", "sceneSave", "sceneLoad"];
