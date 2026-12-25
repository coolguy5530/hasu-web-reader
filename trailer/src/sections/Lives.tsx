// 7. Change anything while it plays (the user's idea, 2026-12-23): Kaho, Kozue and Ginko dance Fushigi to Kimi to
// Library in one continuous take, no cuts, so it reads as seamless (the user, 2026-12-24): shots and angles picked (the
// camera swings round to each and follows them), then the stage under them changes mid-song, each in place as it's
// clicked: the live's own, Kanazawa Station's gate, the beach.
import React from "react";
import { Clip } from "../components/Clip";
import { CornerLabel } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Shots & stages, mid-song",
  play: "Change the view while they dance",
  shot: "Any shot, any angle",
  stage: "Any stage, mid-song",
};

const C = CLIPS.customize;
/** The take's last 15 s (the section's 30 beats), at its own speed: the live's song plays under it (capture/sound.mjs). */
export const LIVES_FROM = C.end - 15;
const FROM = LIVES_FROM;
const RATE = 1;
/** The beat a moment of the take lands on. */
const beatOf = (t: number) => ((t - FROM) / RATE) * 2;

export const Lives: React.FC = () => (
  <>
    <Clip src={C.src} from={FROM} at={0} until={30} rate={RATE} />

    <CornerLabel index="07" label={T.label} until={30} />
    <Telop text={T.play} at={0.4} until={beatOf(C.right) - 0.2} variant="pop" x={90} y={900} align="left" size={70} />
    <Telop text={T.shot} at={beatOf(C.right)} until={beatOf(C.liveStage) - 0.6} variant="slide" x={90} y={900} align="left" size={84} />
    <Telop text={T.stage} at={beatOf(C.liveStage) - 0.2} until={29.6} variant="rise" x={90} y={930} align="left" size={80} band={false} />
  </>
);
