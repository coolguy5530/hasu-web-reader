// 5. Rooms: the With×MEETS rooms, the story's 3D sets and the concert stages, two of each, quickly.
import React from "react";
import { Clip } from "../components/Clip";
import { CornerLabel, Flash } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Rooms in 3D",
  withMeets: "With×MEETS rooms",
  story: "The story's sets",
  stages: "Concert stages",
};

const R = CLIPS.rooms;
// each room's shot: from its clean moment (controls hidden), into the slow turn
const SHOTS: { from: number; at: number; until: number }[] = [
  { from: R.clubroom + 0.3, at: 0, until: 2.75 },
  { from: R.studio + 0.3, at: 2.75, until: 5.5 },
  { from: R.courtyard + 0.3, at: 5.5, until: 8 },
  { from: R.kahoroom + 0.1, at: 8, until: 10.75 },
  { from: R.stage39 + 0.3, at: 10.75, until: 13.5 },
  { from: R.dome + 0.1, at: 13.5, until: 16 },
];

export const Rooms: React.FC = () => (
  <>
    {SHOTS.map((s, i) => (
      <Clip key={i} src={R.src} from={s.from} at={s.at} until={s.until} keys={[{ b: s.at, x: 960, y: 560, s: 1.12 }, { b: s.until - 0.1, x: 960, y: 540, s: 1.02 }]} />
    ))}
    {SHOTS.slice(1).map((s, i) => <Flash key={i} at={s.at} dur={4} strength={0.45} />)}

    <CornerLabel index="05" label={T.label} until={16} />
    <Telop text={T.withMeets} at={0.3} until={5.3} variant="slide" x={90} y={900} align="left" size={88} />
    <Telop text={T.story} at={5.7} until={10.6} variant="slide" x={90} y={900} align="left" size={88} />
    <Telop text={T.stages} at={10.9} until={15.8} variant="slide" x={90} y={900} align="left" size={88} />
  </>
);
