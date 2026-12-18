import React from "react";
import ReactDOM from "react-dom/client";
import CharacterViewer from "./CharacterViewer";
import "../index.css";
import { installRemoteAssets } from "../remoteAssets";

installRemoteAssets();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <CharacterViewer />
  </React.StrictMode>
);
