// 4. Rooms: two With×MEETS rooms (the club room, Sayaka's), one of the story's 3D sets (the courtyard) and a concert
// stage (Halloween), another member in another outfit in each.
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

// each room's shot: from its clean moment (controls hidden), into the slow turn (kept short of the turns where a
// wall comes in: Kaho's room, the dome)
// four rooms, each held 2.5-4 s (six at under 2 s each read as jumps: the user, 2026-12-24), each for as long as its
// slow turn stays clear (the studio's brings a wall in after 2.5 s; Kaho's room shows its edge from the start, and is in
// the lives section)
// four places, each held 3.5 s, another member in another outfit in each (the user, 2026-12-24), each its own take
const SHOTS = CLIPS.rooms12.map((c, i) => ({ src: c.src, from: c.clean, at: i * 7, until: i * 7 + 7 }));

export const Rooms: React.FC = () => (
  <>
    {SHOTS.map((s, i) => (
      <Clip key={i} src={s.src} from={s.from} at={s.at} until={s.until} keys={[{ b: s.at, x: 960, y: 550, s: 1.06 }, { b: s.until, x: 960, y: 540, s: 1.0 }]} />
    ))}

    <CornerLabel index="04" label={T.label} until={28} />
    <Telop text={T.withMeets} at={0.3} until={13.8} variant="slide" x={90} y={900} align="left" size={88} />
    <Telop text={T.story} at={14.2} until={20.8} variant="slide" x={90} y={900} align="left" size={88} />
    <Telop text={T.stages} at={21.2} until={27.8} variant="slide" x={90} y={900} align="left" size={88} />
  </>
);
