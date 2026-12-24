// 1. Any member, any outfit: the Member window, her outfits, another member's outfit with her own head and hair.
import React from "react";
import { Clip, Spot } from "../components/Clip";
import { CornerLabel, Sparkles } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";

const T = {
  label: "Members & outfits",
  member: "Pick any member",
  outfit: "Any outfit",
  borrow: "Borrow anyone's outfit",
  borrowSub: "She keeps her own hair",
};

const M = CLIPS.members;
const O = CLIPS.outfits;

export const Members: React.FC = () => (
  <>
    {/* the Member window: Kozue, then Ginko, one run, the whole frame (no zooms onto the buttons: the user, 2026-12-24) */}
    <Clip src={M.src} from={M.kozue - 0.8} at={0} until={12} rate={(M.ginko + 2.6 - (M.kozue - 0.8)) / 6} />
    {/* Outfit: her own outfits, then whose outfit, Sayaka's list, hers on Kaho: one run */}
    <Clip src={O.src} from={O.own1 - 0.7} at={12} until={36} rate={(O.theirs1 + 3.2 - (O.own1 - 0.7)) / 12} />
    <Sparkles at={12.2} x={960} y={500} spread={700} count={10} />

    <CornerLabel index="01" label={T.label} until={36} />
    <Telop text={T.member} at={0.5} until={11.6} variant="pop" x={90} y={900} align="left" size={92} />
    <Telop text={T.outfit} at={12.4} until={26.6} variant="stamp" x={90} y={900} align="left" size={104} fill="grad" />
    <Telop text={T.borrow} at={27.2} until={35.7} variant="slide" x={90} y={860} align="left" size={84} sub={T.borrowSub} />
  </>
);
