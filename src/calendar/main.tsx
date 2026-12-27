// the gacha's folder versions first, before any module asks for a file (src/gacha/versions.ts)
import "../gacha/versions";
import React from "react";
import ReactDOM from "react-dom/client";
import CalendarPage from "./CalendarPage";
import "../index.css";
import { installRemoteAssets } from "../remoteAssets";
import { registerServiceWorker } from "../app/pwa";
import { betaEarly } from "../beta/early";

// the beta build only (docs/beta.md): its error log first, then the feedback button
if (__BETA__) {
  betaEarly();
  void import("../beta").then((m) => m.installBeta());
}
installRemoteAssets();
registerServiceWorker(); // installed only (src/app/pwa.ts)

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <CalendarPage />
  </React.StrictMode>
);
