// 3. Lives danced together, kept short (the site's Fes×LIVE viewer already shows the lives; the user's call
// 2026-12-21): the song picked, they dance it, the live's own stage comes up, then one quick cut of them on it
// (Bloom Garden Party, Fushigi to Kimi to Library, Kaho, Kozue and Ginko).
import React from "react";
import { Clip, Spot } from "../components/Clip";
import { Burst, CornerLabel, Flash } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Lives, danced together",
  dance: "Dance a live together",
  stage: "On the live's own stage",
  live: "The whole unit, live",
};

const L = CLIPS.liveUi;

export const Lives: React.FC = () => (
  <>
    {/* the song picked in Motion → Lives: they start dancing it, each her own part, in the school's corridor */}
    <Clip src={L.src} from={L.song - 0.6} at={0} until={4} rate={1.15}
      keys={[{ b: 0, x: 1580, y: 760, s: 1.7 }, { b: 1.6, x: 640, y: 560, s: 1.08 }]}>
      <Spot x={1430} y={898} w={384} h={62} at={0.05} until={1.5} />
    </Clip>
    {/* View → The live's stage */}
    <Clip src={L.src} from={L.stage - 0.3} at={4} until={8} rate={1.25}
      keys={[{ b: 4, x: 1560, y: 960, s: 1.7 }, { b: 5.2, x: 680, y: 540, s: 1.02 }]}>
      <Spot x={1284} y={1026} w={448} h={42} at={4.05} until={5.1} />
    </Clip>
    {/* one quick cut: the three on the stage, the controls hidden */}
    <Clip src={CLIPS.stream.src} from={2.0} at={8} until={12} />
    <Clip src={CLIPS.stream2.src} from={12.4} at={12} until={16} keys={[{ b: 12, s: 1.0 }, { b: 15.8, s: 1.06 }]} />
    <Flash at={8} dur={6} />
    <Flash at={12} dur={4} strength={0.5} />

    <CornerLabel index="03" label={T.label} until={16} />
    <Telop text={T.dance} at={0.4} until={3.8} variant="pop" x={90} y={900} align="left" size={88} />
    <Telop text={T.stage} at={4.4} until={7.8} variant="slide" x={90} y={900} align="left" size={84} />
    <Telop text={T.live} at={8.6} until={15.7} variant="rise" x={90} y={930} align="left" size={80} band={false} />
    <Burst at={8} x={960} y={540} inner={300} outer={1100} rays={30} />
  </>
);
