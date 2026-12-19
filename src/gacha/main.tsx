import React, { Suspense } from "react";
import ReactDOM from "react-dom/client";
import GachaBrowser from "./GachaBrowser";
import "../index.css";
import { installRemoteAssets } from "../remoteAssets";
import { betaEarly } from "../beta/early";

// the beta build only (docs/beta.md): its error log and readable 3D views first, then the feedback button
if (__BETA__) {
  betaEarly();
  void import("../beta").then((m) => m.installBeta());
}
installRemoteAssets();

// gacha.html?g=<id> opens that banner's gacha screen; without one, the banner list is the page (which then doesn't
// download the screens and the pull animation)
const GachaScreen = React.lazy(() => import("./GachaScreen"));
const id = Number(new URLSearchParams(window.location.search).get("g"));

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {id ? (
      <Suspense fallback={null}>
        <GachaScreen id={id} />
      </Suspense>
    ) : (
      <GachaBrowser />
    )}
  </React.StrictMode>
);
