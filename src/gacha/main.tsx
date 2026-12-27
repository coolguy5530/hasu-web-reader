// the gacha's folder versions first, before any module asks for a file (src/gacha/versions.ts)
import "./versions";
import React from "react";
import ReactDOM from "react-dom/client";
import GachaPage from "./GachaPage";
import "../index.css";
import { installRemoteAssets } from "../remoteAssets";
import { registerServiceWorker } from "../app/pwa";
import { betaEarly } from "../beta/early";
import { startGachaTelemetry } from "./telemetry";

// the beta build only (docs/beta.md): its error log and readable 3D views first, then the feedback button
if (__BETA__) {
  betaEarly();
  void import("../beta").then((m) => m.installBeta());
}
installRemoteAssets();
registerServiceWorker(); // installed only (src/app/pwa.ts)
startGachaTelemetry();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <GachaPage />
  </React.StrictMode>
);
