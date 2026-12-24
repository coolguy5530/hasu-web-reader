// 7. Change anything while it plays (the user's idea, 2026-12-23): Kaho, Kozue and Ginko dance Fushigi to Kimi to
// Library in one continuous take, no cuts, so it reads as seamless (the user, 2026-12-24): shots and angles picked (the
// camera swings round to each and follows them), then the stage under them changes mid-song, each in place as it's
// clicked: the live's own, Kanazawa Station's gate, Kaho's room.
import React from "react";
import { Clip } from "../components/Clip";
import { CornerLabel } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Change it as it plays",
  play: "Change it while it plays",
  shot: "Any shot, any angle",
  stage: "Any stage, mid-song",
};

const C = CLIPS.customize;
/** The take from just before the first click to the end, in the section's 28 beats (14 s). */
const FROM = C.full - 0.4;
const RATE = (C.end - FROM) / 14;

export const Lives: React.FC = () => (
  <>
    <Clip src={C.src} from={FROM} at={0} until={28} rate={RATE} />

    <CornerLabel index="07" label={T.label} until={28} />
    <Telop text={T.play} at={0.4} until={7.6} variant="pop" x={90} y={900} align="left" size={88} />
    <Telop text={T.shot} at={8} until={16.2} variant="slide" x={90} y={900} align="left" size={84} />
    <Telop text={T.stage} at={16.8} until={27.6} variant="rise" x={90} y={930} align="left" size={80} band={false} />
  </>
);
