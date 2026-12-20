import React, { Suspense } from "react";
import ReactDOM from "react-dom/client";
import LiveBrowser from "./LiveBrowser";
import "../index.css";
import { installRemoteAssets } from "../remoteAssets";
import { startLoadReport } from "../loadReport";
import { betaEarly } from "../beta/early";

// the beta build only (docs/beta.md): its error log and readable 3D views first, then the feedback button
if (__BETA__) {
  betaEarly();
  void import("../beta").then((m) => m.installBeta());
}
installRemoteAssets(true); // (and keep the live's chunks, costumes and venue: assetCache.ts)

// live.html?live=<id> opens that live; without one, the Fes×LIVE browser is the page (which then
// doesn't download three.js and the viewer).
const LiveViewer = React.lazy(() => import("./LiveViewer"));
const liveId = new URLSearchParams(window.location.search).get("live");
if (liveId) startLoadReport("live", liveId);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {liveId ? (
      <Suspense fallback={null}>
        <LiveViewer liveId={liveId} />
      </Suspense>
    ) : (
      <LiveBrowser open currentLiveId={null} />
    )}
  </React.StrictMode>
);
