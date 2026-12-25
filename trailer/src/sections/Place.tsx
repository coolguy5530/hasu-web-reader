// 3. Place them: drag a member across the floor, then turn her by the ring (Move).
import React from "react";
import { Clip } from "../components/Clip";
import { CornerLabel } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Place them",
  move: "Drag to move, ring to turn",
};

const X = CLIPS.touches;

export const Place: React.FC = () => (
  <>
    <Clip src={X.src} from={X.moveOn + 0.3} at={0} until={12} rate={(X.turned + 2.5 - (X.moveOn + 0.3)) / 6} />
    <CornerLabel index="03" label={T.label} until={12} />
    <Telop text={T.move} at={0.3} until={11.7} variant="pop" x={90} y={190} align="left" size={80} />
  </>
);
