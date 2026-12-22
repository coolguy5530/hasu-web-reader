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
    {/* Add member +, then Kozue from the window (Ginko the same way) */}
    <Clip src={G.src} from={G.kozue - 1.5} at={0} until={5}
      keys={[{ b: 0, x: 520, y: 330, s: 1.6 }, { b: 1.4, x: 1420, y: 360, s: 1.45 }, { b: 3.2, x: 660, y: 560, s: 1.15 }]}>
      <Spot x={14} y={98} w={136} h={46} at={0.1} until={1.3} r={23} />
    </Clip>
    <Clip src={G.src} from={G.ginko - 0.3} at={5} until={9} keys={[{ b: 5, x: 660, y: 560, s: 1.1 }, { b: 8.5, x: 640, y: 560, s: 1.04 }]} />
    {/* View: Line up, then the Everyone shot */}
    <Clip src={G.src} from={G.lineup - 0.35} at={9} until={12}
      keys={[{ b: 9, x: 1640, y: 700, s: 1.8 }, { b: 10.1, x: 650, y: 560, s: 1.1 }]}>
      <Spot x={1516} y={714} w={210} h={44} at={9.05} until={10.1} />
    </Clip>
    <Clip src={G.src} from={G.everyone - 0.3} at={12} until={14}
      keys={[{ b: 12, x: 1640, y: 200, s: 1.9 }, { b: 13, x: 650, y: 560, s: 1.1 }]}>
      <Spot x={1700} y={150} w={110} h={44} at={12.05} until={13} />
    </Clip>
    <Clip src={G.src} from={G.closed + 0.2} at={14} until={16} keys={[{ b: 14, x: 960, y: 540, s: 1.08 }, { b: 15.6, x: 960, y: 540, s: 1.0 }]} />

    <CornerLabel index="02" label={T.label} until={16} />
    <Telop text={T.add} at={0.6} until={8.7} variant="pop" x={90} y={900} align="left" size={88} />
    <Telop text={T.lineup} at={9.3} until={11.9} variant="slide" x={90} y={900} align="left" size={92} />
    <Telop text={T.everyone} at={14} until={15.9} variant="stamp" x={960} y={900} size={96} fill="grad" />
    <Burst at={14} x={960} y={900} inner={200} outer={900} />
  </>
);
