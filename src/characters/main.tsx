import React from "react";
import ReactDOM from "react-dom/client";
import CharacterViewer from "./CharacterViewer";
import "../index.css";
import { installRemoteAssets } from "../remoteAssets";
import { registerServiceWorker } from "../app/pwa";
import { betaEarly } from "../beta/early";
import { reportCrash } from "./viewerReport";

// the beta build only (docs/beta.md): its error log and readable 3D views first, then the feedback button
if (__BETA__) {
  betaEarly();
  void import("../beta").then((m) => m.installBeta());
}
installRemoteAssets();
registerServiceWorker(); // installed only (src/app/pwa.ts)

/**
 * A crash in the page shows a way back instead of a blank page (the user's report, 2026-12-20: a blank page after
 * picking a picture of their own, until a reload), and goes out in the viewer's report (viewerReport.ts).
 */
class CrashScreen extends React.Component<{ children: React.ReactNode }, { crashed: boolean }> {
  state = { crashed: false };
  static getDerivedStateFromError() {
    return { crashed: true };
  }
  componentDidCatch(error: unknown) {
    console.error("[viewer] crashed:", error);
    reportCrash(error);
  }
  render() {
    if (!this.state.crashed) return this.props.children;
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-4 bg-ink p-6 text-center text-fg">
        <p>Something went wrong.</p>
        <button className="rounded-full bg-game-grad px-5 py-2 text-white" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <CrashScreen>
      <CharacterViewer />
    </CrashScreen>
  </React.StrictMode>
);
