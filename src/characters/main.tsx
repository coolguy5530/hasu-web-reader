import React from "react";
import ReactDOM from "react-dom/client";
import CharacterViewer from "./CharacterViewer";
import "../index.css";
import { installRemoteAssets } from "../remoteAssets";
import { betaEarly } from "../beta/early";

// the beta build only (docs/beta.md): its error log and readable 3D views first, then the feedback button
if (__BETA__) {
  betaEarly();
  void import("../beta").then((m) => m.installBeta());
}
installRemoteAssets();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <CharacterViewer />
  </React.StrictMode>
);
