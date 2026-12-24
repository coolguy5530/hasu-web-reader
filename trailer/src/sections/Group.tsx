// 2. Several members: Add member +, Line up, the Everyone shot.
import React from "react";
import { Clip, Spot } from "../components/Clip";
import { Burst, CornerLabel } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Several members",
  add: "Bring the whole unit",
  lineup: "Line them up",
  everyone: "Everyone in frame",
};

const G = CLIPS.group;

export const Group: React.FC = () => (
  <>
    {/* Add member +: Kozue, then Ginko join her, one run */}
    <Clip src={G.src} from={G.kozue - 1.5} at={0} until={14} rate={(G.ginko + 2.6 - (G.kozue - 1.5)) / 7} />
    {/* View: Line up, then Everyone, one run */}
    <Clip src={G.src} from={G.lineup - 0.4} at={14} until={26} rate={(G.closed + 1.0 - (G.lineup - 0.4)) / 6} />
    <Burst at={20} x={960} y={540} inner={300} outer={1000} rays={24} />

    <CornerLabel index="02" label={T.label} until={26} />
    <Telop text={T.add} at={0.6} until={13.6} variant="pop" x={90} y={900} align="left" size={88} />
    <Telop text={T.lineup} at={14.4} until={19.6} variant="slide" x={90} y={900} align="left" size={92} />
    <Telop text={T.everyone} at={20.2} until={25.8} variant="stamp" x={960} y={900} size={96} fill="grad" />
  </>
);
