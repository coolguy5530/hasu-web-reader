/** stage.html: School Idol Stage (beta only, docs/school-idol-stage.md): pick a stage, a song and a deck, and play. */
import "../gacha/versions";
import ReactDOM from "react-dom/client";
import "../index.css";
import { betaEarly } from "../beta/early";
import { installRemoteAssets } from "../remoteAssets";
import { loadRodin } from "./fonts";
import { App } from "./page/App";
import { watchStageRuns } from "./telemetry";

if (__BETA__) {
  betaEarly();
  void import("../beta").then((m) => m.installBeta());
}
installRemoteAssets();
void loadRodin();
watchStageRuns();
// no StrictMode: its second mount in development would start a live's WebGL and audio twice
ReactDOM.createRoot(document.getElementById("root")!).render(<App />);
