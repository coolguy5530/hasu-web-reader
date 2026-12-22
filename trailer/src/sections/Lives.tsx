// 3. The showpiece: lives danced by several. Pick a live and a song, each member dances her own part, the live's own
// stage comes up behind them, then the broadcast's Stream camera takes over (Bloom Garden Party, Fushigi to Kimi to
// Library, Kaho, Kozue and Ginko).
import React from "react";
import { Clip, Spot } from "../components/Clip";
import { Burst, CornerLabel, Flash, Sparkles } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Lives, danced together",
  pick: "Pick a live",
  dance: "Each dances her own part",
  stage: "On the live's own stage",
  camera: "Shot like the stream",
  together: "The whole unit, live",
  again: "Watch it again",
};

const L = CLIPS.liveUi;

export const Lives: React.FC = () => (
  <>
    {/* Motion → Lives → Bloom Garden Party */}
    <Clip src={L.src} from={L.lives - 0.4} at={0} until={4} rate={1.5}
      keys={[{ b: 0, x: 1560, y: 300, s: 1.75 }]}>
      <Spot x={1430} y={290} w={384} h={44} at={1.9} until={3.9} />
    </Clip>
    {/* the song: they start dancing it, each her own part, in the school's corridor */}
    <Clip src={L.src} from={L.song - 0.9} at={4} until={8} rate={1.15}
      keys={[{ b: 4, x: 1580, y: 760, s: 1.7 }, { b: 6.1, x: 640, y: 560, s: 1.08 }]}>
      <Spot x={1430} y={898} w={384} h={62} at={4.2} until={6.0} />
    </Clip>
    {/* View → The live's stage */}
    <Clip src={L.src} from={L.stage - 0.3} at={8} until={12} rate={1.25}
      keys={[{ b: 8, x: 1560, y: 960, s: 1.7 }, { b: 9.2, x: 680, y: 540, s: 1.02 }]}>
      <Spot x={1284} y={1026} w={448} h={42} at={8.05} until={9.1} />
    </Clip>
    {/* Live camera → Stream */}
    <Clip src={L.src} from={L.stream - 0.3} at={12} until={16}
      keys={[{ b: 12, x: 1480, y: 420, s: 1.8 }, { b: 13.1, x: 660, y: 540, s: 1.02 }]}>
      <Spot x={1366} y={370} w={218} h={42} at={12.05} until={13} />
    </Clip>
    {/* the Stream camera, the controls hidden */}
    <Clip src={CLIPS.stream.src} from={2.0} at={16} until={22} />
    <Clip src={CLIPS.stream2.src} from={2.0} at={22} until={27} />
    <Clip src={CLIPS.stream3.src} from={4.2} at={27} until={31} />
    <Clip src={CLIPS.stream2.src} from={12.4} at={31} until={36} keys={[{ b: 31, s: 1.0 }, { b: 35.8, s: 1.06 }]} />
    <Flash at={16} dur={6} />
    <Flash at={22} dur={4} strength={0.5} />
    <Flash at={27} dur={4} strength={0.5} />
    <Flash at={31} dur={4} strength={0.5} />

    <CornerLabel index="03" label={T.label} until={16} />
    <Telop text={T.pick} at={0.4} until={3.8} variant="pop" x={90} y={900} align="left" size={92} />
    <Telop text={T.dance} at={4.3} until={7.8} variant="slide" x={90} y={900} align="left" size={84} />
    <Telop text={T.stage} at={8.4} until={11.8} variant="pop" x={90} y={900} align="left" size={84} />
    <Telop text={T.camera} at={12.4} until={15.8} variant="slide" x={90} y={900} align="left" size={84} />
    <Telop text={T.together} at={17} until={21.6} variant="rise" x={90} y={930} align="left" size={80} band={false} />
    <Telop text={T.again} at={28} until={35.6} variant="stamp" x={960} y={920} size={112} fill="grad" />
    <Burst at={28} x={960} y={920} inner={220} outer={1000} rays={30} />
    <Sparkles at={28.3} x={960} y={920} spread={520} count={12} />
  </>
);
