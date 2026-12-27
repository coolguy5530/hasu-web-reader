import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { installRemoteAssets } from "./remoteAssets";
import { registerServiceWorker } from "./app/pwa";
import { startLoadReport } from "./loadReport";
import { betaEarly } from "./beta/early";
import { touchDownload } from "./downloads/downloads";
import { READER_PARAMS } from "./frontPage";

// the beta build only (docs/beta.md): its error log and readable 3D views first, then the feedback button
if (__BETA__) {
  betaEarly();
  void import("./beta").then((m) => m.installBeta());
}
installRemoteAssets(true); // (and keep the story's files: assetCache.ts)
registerServiceWorker(); // installed only (src/app/pwa.ts)

// The site's address without a reader link (?story=, ?script=, ?line=, ?menu=, ?resume=, ?cast=) is the front page; a reader link,
// the common case (shared links), opens the reader, whose code is in this bundle. The front page loads its own.
const Home = lazy(() => import("./Home"));
const CreditsPage = lazy(() => import("./CreditsPage"));
const params = new URLSearchParams(window.location.search);
const reader = READER_PARAMS.some((k) => params.has(k));
// the front page's Gacha tab became a link to the gacha page at its This day section (2026-12-22): old links go there
if (!reader && params.get("tab") === "gacha") location.replace(`${import.meta.env.BASE_URL}gacha.html?today=1`);
if (reader) startLoadReport("story", params.get("story") ?? params.get("script"));
// a downloaded part opened: its 14 days start again (src/downloads/downloads.ts)
if (reader && params.get("story")) void touchDownload("story", params.get("story")!).catch(() => {});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {reader ? (
      <App />
    ) : (
      <Suspense fallback={null}>{params.get("credits") === "1" ? <CreditsPage /> : <Home />}</Suspense>
    )}
  </React.StrictMode>
);
