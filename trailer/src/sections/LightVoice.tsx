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
    {/* Story, Side light, Backlit, Concert (sped up) */}
    <Clip src={L.src} from={L.story - 0.5} at={0} until={8} rate={1.85}
      keys={[{ b: 0, x: 1500, y: 300, s: 1.6 }, { b: 1.6, x: 660, y: 470, s: 1.25 }]}>
      <Spot x={1366} y={574} w={444} h={92} at={0.1} until={1.5} />
    </Clip>
    {/* Face → Voice: a line plays, her mouth moves */}
    <Clip src={L.src} from={L.line0 - 0.5} at={8} until={16}
      keys={[{ b: 8, x: 1500, y: 260, s: 1.5 }, { b: 9.2, x: 640, y: 470, s: 1.3 }, { b: 15.6, x: 640, y: 450, s: 1.4 }]}>
      <Spot x={1300} y={196} w={510} h={74} at={8.05} until={9.1} />
    </Clip>

    <CornerLabel index="05" label={T.label} until={16} />
    <Telop text={T.light} at={0.4} until={7.7} variant="pop" x={90} y={900} align="left" size={88} />
    <Telop text={T.voice} at={9} until={15.7} variant="stamp" x={1390} y={860} size={100} fill="grad" sub={T.voiceSub} />
    <Sparkles at={9.2} x={1390} y={860} spread={320} />
  </>
);
