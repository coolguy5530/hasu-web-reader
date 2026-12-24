// 6. Story motions and posing: a motion from the story playing on her own clock, then Edit pose: her arms bent into a
// wave with the joints' sliders (the head left alone: a bent neck looked unnatural, the user's call 2026-12-21).
import React from "react";
import { Clip, Spot } from "../components/Clip";
import { CornerLabel, Sparkles } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Motions & poses",
  motions: "2,522 story motions",
  pose: "Bend any joint",
};

const M = CLIPS.motion;
// Edit pose: the right arm raised, its elbow bent, the left arm out, the window closed on the pose (9 s of it)
const POSE_FROM = M.arm - 0.6;
const POSE_RATE = (M.closed + 0.3 - POSE_FROM) / 9;

export const MotionPose: React.FC = () => (
  <>
    {/* Motion → search 手を振る → she waves: the whole frame */}
    <Clip src={M.src} from={M.wave - 0.9} at={0} until={8} />
    {/* Edit pose: one steady framing on her */}
    <Clip src={M.src} from={POSE_FROM} at={8} until={26} rate={POSE_RATE} keys={[{ b: 8, x: 720, y: 450, s: 1.25 }]} />

    <CornerLabel index="06" label={T.label} until={26} />
    <Telop text={T.motions} at={0.5} until={7.7} variant="pop" x={90} y={900} align="left" size={88} />
    <Telop text={T.pose} at={8.5} until={25.7} variant="stamp" x={1830} y={190} align="right" size={100} fill="grad" />
    <Sparkles at={18.6} x={760} y={260} spread={260} />
  </>
);
