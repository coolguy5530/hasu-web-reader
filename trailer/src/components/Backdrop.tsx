// The title's and end card's backdrop: a take blurred and darkened under the game's gradient glow and drifting diamonds.
import React from "react";
import { Video } from "@remotion/media";
import { staticFile } from "remotion";
import { FPS } from "../beats";
import { GRAD_FROM, GRAD_TO } from "../theme";
import { CaptionsOnly } from "./captionsOnly";
import { DiamondField } from "./Flourish";

export function Backdrop({ src, from, blur = 14, dim = 0.55 }: { src?: string; from?: number; blur?: number; dim?: number }) {
  if (React.useContext(CaptionsOnly)) return <div style={{ position: "absolute", inset: 0, background: "#000" }} />;
  return (
    <div style={{ position: "absolute", inset: 0, background: "#0b0e1f", overflow: "hidden" }}>
      {src && (
        <Video disallowFallbackToOffthreadVideo src={staticFile(src)} trimBefore={Math.round((from ?? 0) * FPS)} muted objectFit="cover"
          style={{ position: "absolute", inset: -60, width: "calc(100% + 120px)", height: "calc(100% + 120px)", filter: `blur(${blur}px) saturate(1.2)` }} />
      )}
      <div style={{ position: "absolute", inset: 0, background: `rgba(11,14,31,${dim})` }} />
      <div style={{ position: "absolute", inset: 0, background: `radial-gradient(60% 70% at 20% 30%, ${GRAD_FROM}55, transparent 70%), radial-gradient(55% 65% at 85% 75%, ${GRAD_TO}66, transparent 70%)` }} />
      <DiamondField opacity={0.55} />
    </div>
  );
}
