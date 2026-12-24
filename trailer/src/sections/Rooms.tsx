// 4. Rooms: two With×MEETS rooms, one of the story's 3D sets and a concert stage (the autumn music hall).
import React from "react";
import { Clip } from "../components/Clip";
import { CornerLabel } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Rooms in 3D",
  withMeets: "With×MEETS rooms",
  story: "The story's sets",
  stages: "Concert stages",
};

const R = CLIPS.rooms;
// each room's shot: from its clean moment (controls hidden), into the slow turn (kept short of the turns where a
// wall comes in: Kaho's room, the dome)
// four rooms, each held 2.5-4 s (six at under 2 s each read as jumps: the user, 2026-12-24), each for as long as its
// slow turn stays clear (the studio's brings a wall in after 2.5 s; Kaho's room shows its edge from the start, and is in
// the lives section)
const SHOTS: { from: number; at: number; until: number }[] = [
  { from: R.clubroom + 0.3, at: 0, until: 7 },
  { from: R.studio + 0.1, at: 7, until: 12 },
  { from: R.courtyard + 0.3, at: 12, until: 20 },
];
// the concert stage: the autumn music hall, lit (the dome, a still room without its show, came out dark: the user,
// 2026-12-24), from its own take
const STAGE = CLIPS.stage;

export const Rooms: React.FC = () => (
  <>
    {SHOTS.map((s, i) => (
      <Clip key={i} src={R.src} from={s.from} at={s.at} until={s.until} keys={[{ b: s.at, x: 960, y: 550, s: 1.06 }, { b: s.until, x: 960, y: 540, s: 1.0 }]} />
    ))}
    <Clip src={STAGE.src} from={STAGE.clean} at={20} until={28} keys={[{ b: 20, x: 960, y: 550, s: 1.06 }, { b: 28, x: 960, y: 540, s: 1.0 }]} />

    <CornerLabel index="04" label={T.label} until={28} />
    <Telop text={T.withMeets} at={0.3} until={11.8} variant="slide" x={90} y={900} align="left" size={88} />
    <Telop text={T.story} at={12.2} until={19.8} variant="slide" x={90} y={900} align="left" size={88} />
    <Telop text={T.stages} at={20.2} until={27.8} variant="slide" x={90} y={900} align="left" size={88} />
  </>
);
