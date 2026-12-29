import React, { Suspense } from "react";
import ReactDOM from "react-dom/client";
import LiveBrowser from "./LiveBrowser";
import "../index.css";
import { installRemoteAssets } from "../remoteAssets";
import { registerServiceWorker } from "../app/pwa";
import { startLoadReport } from "../loadReport";
import { betaEarly } from "../beta/early";
import { touchDownload } from "../downloads/downloads";

// the beta build only (docs/beta.md): its error log and readable 3D views first, then the feedback button
if (__BETA__) {
  betaEarly();
  void import("../beta").then((m) => m.installBeta());
}
installRemoteAssets(true); // (and keep the live's chunks, costumes and venue: assetCache.ts)
registerServiceWorker(); // installed only (src/app/pwa.ts)

// live.html?live=<id> opens that live, ?mv=<id> a Project Sekai MV (docs/pjsk-mv.md); without either, the Fes×LIVE
// browser is the page (which then doesn't download three.js and the viewers).
const LiveViewer = React.lazy(() => import("./LiveViewer"));
const MvViewer = React.lazy(() => import("../mv/MvViewer"));
const query = new URLSearchParams(window.location.search);
const liveId = query.get("live");
const mvId = liveId ? null : query.get("mv");
if (liveId) startLoadReport("live", liveId);
// a downloaded live opened: its 14 days start again (src/downloads/downloads.ts)
if (liveId) void touchDownload("live", liveId).catch(() => {});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {liveId ? (
      <Suspense fallback={null}>
        <LiveViewer liveId={liveId} />
      </Suspense>
    ) : mvId ? (
      <Suspense fallback={null}>
        <MvViewer mvId={mvId} />
      </Suspense>
    ) : (
      <LiveBrowser open currentLiveId={null} />
    )}
  </React.StrictMode>
);
