// 5. A voice line: her line plays and her mouth moves with it (the light presets taken out: the user, 2026-12-24).
import React from "react";
import { Clip, Spot } from "../components/Clip";
import { CornerLabel, Sparkles } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Her voice",
  light: "The game's own lights",
  voice: "Hear her voice",
  voiceSub: "Her lines from the story",
};

const L = CLIPS.light;

export const LightVoice: React.FC = () => (
  <>
    {/* Face → Voice: a line plays, her mouth moves (one steady framing on her). The light presets went (the user, 2026-12-24) */}
    <Clip src={L.src} from={L.line0 - 0.5} at={0} until={12} keys={[{ b: 0, x: 640, y: 470, s: 1.3 }]} />
    <Sparkles at={0.5} x={1390} y={760} spread={420} count={8} />

    <CornerLabel index="05" label={T.label} until={12} />
    <Telop text={T.voice} at={0.8} until={11.7} variant="stamp" x={1390} y={860} size={100} fill="grad" sub={T.voiceSub} />
  </>
);
