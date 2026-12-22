// 8. Smaller touches, quickly: Move with the turning rings, a favourite and a saved look, undo.
import React from "react";
import { Clip, Spot } from "../components/Clip";
import { CornerLabel } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Little things",
  move: "Drag to move, ring to turn",
  favs: "Favourites & saved looks",
  undo: "Undo anything",
};

const X = CLIPS.touches;

export const Touches: React.FC = () => (
  <>
    {/* Move on: drag her across the floor, then turn her by the ring */}
    <Clip src={X.src} from={X.moveOn + 0.3} at={0} until={6} rate={1.6} keys={[{ b: 0, x: 820, y: 620, s: 1.2 }, { b: 3.4, x: 700, y: 720, s: 1.3 }]} />
    {/* a star on an outfit, then Save look */}
    <Clip src={X.src} from={X.star - 0.5} at={6} until={8} rate={1.2} keys={[{ b: 6, x: 1500, y: 450, s: 1.7 }]} />
    <Clip src={X.src} from={X.look - 0.45} at={8} until={9} keys={[{ b: 8, x: 1560, y: 330, s: 1.8 }]} />
    {/* undo: back where she was */}
    <Clip src={X.src} from={X.undo0 - 0.4} at={9} until={12} rate={1.5} keys={[{ b: 9, x: 1100, y: 420, s: 1.15 }]}>
      <Spot x={1550} y={12} w={46} h={46} at={9} until={11.5} round />
    </Clip>

    <CornerLabel index="08" label={T.label} until={12} />
    <Telop text={T.move} at={0.3} until={5.8} variant="pop" x={90} y={930} align="left" size={76} />
    <Telop text={T.favs} at={6.2} until={8.9} variant="slide" x={90} y={930} align="left" size={76} />
    <Telop text={T.undo} at={9.2} until={11.8} variant="stamp" x={90} y={930} align="left" size={88} fill="grad" />
  </>
);
