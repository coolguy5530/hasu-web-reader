// 4. Story motions and posing: a motion from the story playing on her own clock, then Edit pose bending joints.
import React from "react";
import { Clip, Spot } from "../components/Clip";
import { CornerLabel } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Motions & poses",
  motions: "2,522 story motions",
  pose: "Bend any joint",
};

const M = CLIPS.motion;

export const MotionPose: React.FC = () => (
  <>
    {/* Motion → search 手を振る → she waves */}
    <Clip src={M.src} from={M.wave - 0.9} at={0} until={6}
      keys={[{ b: 0, x: 1580, y: 280, s: 1.7 }, { b: 2.2, x: 640, y: 520, s: 1.15 }]}>
      <Spot x={1430} y={300} w={384} h={62} at={0.2} until={2.1} />
    </Clip>
    {/* Edit pose: the right arm raised with its slider, then the head turned (the gizmo on the joint) */}
    <Clip src={M.src} from={M.arm - 0.6} at={6} until={16} rate={2}
      keys={[{ b: 6, x: 660, y: 430, s: 1.45 }, { b: 11.2, x: 720, y: 380, s: 1.6 }]} />

    <CornerLabel index="04" label={T.label} until={16} />
    <Telop text={T.motions} at={0.5} until={5.7} variant="pop" x={90} y={900} align="left" size={88} />
    <Telop text={T.pose} at={6.5} until={15.7} variant="stamp" x={1300} y={880} size={100} fill="grad" />
  </>
);
