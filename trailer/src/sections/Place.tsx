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
    <Clip src={X.src} from={X.moveOn + 0.3} at={0} until={8} rate={1.4} keys={[{ b: 0, x: 820, y: 620, s: 1.2 }, { b: 4.5, x: 700, y: 720, s: 1.3 }]} />
    <CornerLabel index="03" label={T.label} until={8} />
    <Telop text={T.move} at={0.3} until={7.7} variant="pop" x={90} y={930} align="left" size={80} />
  </>
);
