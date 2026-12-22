// 4. Story motions and posing: a motion from the story playing on her own clock, then Edit pose: her arms bent into a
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
// Edit pose, sped up: the right arm raised, its elbow bent, the left arm out, the window closed on the pose
const POSE_FROM = M.arm - 0.6;
const POSE_RATE = 2.1;

export const MotionPose: React.FC = () => (
  <>
    {/* Motion → search 手を振る → she waves */}
    <Clip src={M.src} from={M.wave - 0.9} at={0} until={6}
      keys={[{ b: 0, x: 1580, y: 280, s: 1.7 }, { b: 2.2, x: 640, y: 520, s: 1.15 }]}>
      <Spot x={1430} y={300} w={384} h={62} at={0.2} until={2.1} />
    </Clip>
    <Clip src={M.src} from={POSE_FROM} at={6} until={20} rate={POSE_RATE}
      keys={[{ b: 6, x: 700, y: 440, s: 1.35 }, { b: 17.8, x: 700, y: 440, s: 1.35 }, { b: 18.6, x: 920, y: 500, s: 1.15 }]} />

    <CornerLabel index="04" label={T.label} until={20} />
    <Telop text={T.motions} at={0.5} until={5.7} variant="pop" x={90} y={900} align="left" size={88} />
    <Telop text={T.pose} at={6.5} until={19.7} variant="stamp" x={1830} y={190} align="right" size={100} fill="grad" />
    <Sparkles at={18.6} x={760} y={260} spread={260} />
  </>
);
