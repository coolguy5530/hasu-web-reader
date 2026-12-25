// 5. Light presets (the game's own lights), then a voice line: her line plays and her mouth moves with it.
import React from "react";
import { Clip, Spot } from "../components/Clip";
import { CornerLabel, Sparkles } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Light & voice",
  light: "The game's own lights",
  voice: "Hear her voice",
  voiceSub: "Her lines from the story",
};

const L = CLIPS.light;

export const LightVoice: React.FC = () => (
  <>
    {/* Story, Side light, Backlit, Concert, Room: one run, the whole frame */}
    <Clip src={L.src} from={L.story - 0.5} at={0} until={16} rate={(L.room + 1.2 - (L.story - 0.5)) / 8} />
    {/* Face → Voice: a line plays, her mouth moves (one steady framing on her) */}
    <Clip src={L.src} from={L.line0 - 0.5} at={16} until={28} keys={[{ b: 16, x: 640, y: 470, s: 1.3 }]} />
    <Sparkles at={16.5} x={1390} y={760} spread={420} count={8} />

    <CornerLabel index="05" label={T.label} until={28} />
    <Telop text={T.light} at={0.4} until={15.6} variant="pop" x={90} y={900} align="left" size={88} />
    <Telop text={T.voice} at={16.8} until={27.7} variant="stamp" x={1390} y={860} size={100} fill="grad" sub={T.voiceSub} />
  </>
);
