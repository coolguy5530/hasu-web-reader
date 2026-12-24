// 3. Change anything while it plays (the user's idea, 2026-12-23; kept short, as the site's Fes×LIVE viewer already
// shows the lives: the user's call 2026-12-21): Kaho, Kozue and Ginko dance Fushigi to Kimi to Library, and the song
// never stops while shots and angles are picked (the camera swings round to each and follows her) and the stage under
// them changes: the live's own, Kanazawa Station's gate, Kaho's room.
import React from "react";
import { Clip } from "../components/Clip";
import { Burst, CornerLabel, Flash } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Change it as it plays",
  play: "Change it while it plays",
  shot: "Any shot. It follows her.",
  stage: "Any stage, mid-song",
};

const C = CLIPS.customize;

export const Lives: React.FC = () => (
  <>
    {/* shots and angles picked in View while they dance: the camera swings round to each */}
    <Clip src={C.src} from={C.upper - 0.4} at={0} until={5} rate={1.5} />
    <Clip src={C.src} from={C.left - 0.3} at={5} until={9} rate={1.6} />
    <Clip src={C.src} from={C.face - 0.3} at={9} until={12} rate={1.5} />
    {/* the stage under them, the song going on */}
    <Clip src={C.src} from={C.liveStage - 0.15} at={12} until={15} rate={1.2} />
    <Clip src={C.src} from={C.station - 0.15} at={15} until={17.5} rate={1.2} />
    <Clip src={C.src} from={C.kahoroom - 0.1} at={17.5} until={20} keys={[{ b: 17.5, x: 880, y: 560, s: 1.08 }, { b: 20, s: 1.14 }]} />
    <Flash at={12} dur={4} strength={0.5} />

    <CornerLabel index="03" label={T.label} until={20} />
    <Telop text={T.play} at={0.4} until={4.8} variant="pop" x={90} y={900} align="left" size={88} />
    <Telop text={T.shot} at={5.3} until={11.7} variant="slide" x={90} y={900} align="left" size={84} />
    <Telop text={T.stage} at={12.4} until={19.7} variant="rise" x={90} y={930} align="left" size={80} band={false} />
    <Burst at={12} x={760} y={540} inner={300} outer={1100} rays={30} />
  </>
);
