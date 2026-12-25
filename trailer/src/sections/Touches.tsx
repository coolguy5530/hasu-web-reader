// 10. Smaller touches, quickly: a favourite and a saved look, undo (moving her is its own section now: Place).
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
    {/* a star on an outfit, then Save look: one run, one steady framing on the window */}
    <Clip src={X.src} from={X.star - 0.5} at={0} until={8} rate={(X.look + 0.9 - (X.star - 0.5)) / 4} keys={[{ b: 0, x: 1480, y: 420, s: 1.45 }]} />
    {/* undo: back where she was */}
    <Clip src={X.src} from={X.undo0 - 0.4} at={8} until={14} rate={(X.undo1 + 1.0 - (X.undo0 - 0.4)) / 3} />

    <CornerLabel index="10" label={T.label} until={14} />
    <Telop text={T.favs} at={0.3} until={7.7} variant="slide" x={90} y={930} align="left" size={76} />
    <Telop text={T.undo} at={8.3} until={13.8} variant="stamp" x={90} y={930} align="left" size={88} fill="grad" />
  </>
);
