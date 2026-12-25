// 8. Your own background (the user, 2026-12-24): View → Your picture, a photo of the user's, and she stands over it.
import React from "react";
import { Clip } from "../components/Clip";
import { CornerLabel, Sparkles } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Your own background",
  own: "Use your own photo",
};

const O = CLIPS.own;

export const OwnBackground: React.FC = () => (
  <>
    {/* the tile clicked, the photo picked, she stands over it; then the controls hidden, held */}
    <Clip src={O.src} from={O.picked - 1.1} at={0} until={14} />
    <Sparkles at={(1.1 + (O.shown - O.picked)) * 2} x={960} y={500} spread={700} count={10} />

    <CornerLabel index="08" label={T.label} until={14} />
    <Telop text={T.own} at={0.6} until={13.7} variant="pop" x={90} y={900} align="left" size={92} />
  </>
);
