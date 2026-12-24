// 9. Smaller touches, quickly: a favourite and a saved look, undo (moving her is its own section now: Place).
import React from "react";
import { Clip, Spot } from "../components/Clip";
import { CornerLabel } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Little things",
  favs: "Favourites & saved looks",
  undo: "Undo anything",
};

const X = CLIPS.touches;

export const Touches: React.FC = () => (
  <>
    {/* a star on an outfit, then Save look */}
    <Clip src={X.src} from={X.star - 0.5} at={0} until={2} rate={1.2} keys={[{ b: 0, x: 1500, y: 450, s: 1.7 }]} />
    <Clip src={X.src} from={X.look - 0.45} at={2} until={3} keys={[{ b: 2, x: 1560, y: 330, s: 1.8 }]} />
    {/* undo: back where she was */}
    <Clip src={X.src} from={X.undo0 - 0.4} at={3} until={6} rate={1.5} keys={[{ b: 3, x: 1100, y: 420, s: 1.15 }]}>
      <Spot x={1550} y={12} w={46} h={46} at={3} until={5.5} round />
    </Clip>

    <CornerLabel index="09" label={T.label} until={6} />
    <Telop text={T.favs} at={0.2} until={2.9} variant="slide" x={90} y={930} align="left" size={76} />
    <Telop text={T.undo} at={3.2} until={5.8} variant="stamp" x={90} y={930} align="left" size={88} fill="grad" />
  </>
);
