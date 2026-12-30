import React from "react";
import ReactDOM from "react-dom/client";
import CampusGame from "./CampusGame";
import "../index.css";
import { installRemoteAssets } from "../remoteAssets";
import { betaEarly } from "../beta/early";
import { playsFullCampus } from "./device";

// the beta build only (docs/beta.md): its error log and readable 3D views first, then the feedback button
if (__BETA__) {
  betaEarly();
  void import("../beta").then((m) => m.installBeta());
}
installRemoteAssets();

/** A crash in the page shows a way back instead of a blank page (as the character viewer's). */
class CrashScreen extends React.Component<{ children: React.ReactNode }, { crashed: boolean }> {
  state = { crashed: false };
  static getDerivedStateFromError() {
    return { crashed: true };
  }
  componentDidCatch(error: unknown) {
    console.error("[campus] crashed:", error);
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

// a computer plays the full campus (docs/campus.md, "The full campus"); this three.js walk is the phones' and touch
// screens'. `?walk=three` keeps it on a computer (its own checks)
if (playsFullCampus() && new URLSearchParams(location.search).get("walk") !== "three") location.replace(`${import.meta.env.BASE_URL}campus-full.html`);
else ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <CrashScreen>
      <CampusGame />
    </CrashScreen>
  </React.StrictMode>
);
