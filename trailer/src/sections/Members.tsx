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
    {/* the Member window: Kozue, then Ginko (the stage swaps her in ~0.5 s after the tap) */}
    <Clip src={M.src} from={M.kozue - 0.8} at={0} until={4}
      keys={[{ b: 0, x: 1530, y: 470, s: 1.55 }, { b: 2.2, x: 700, y: 560, s: 1.2 }]}>
      <Spot x={1374} y={180} w={124} h={152} at={0.4} until={2.1} />
    </Clip>
    <Clip src={M.src} from={M.ginko - 0.6} at={4} until={8}
      keys={[{ b: 4, x: 1560, y: 470, s: 1.4 }, { b: 5.6, x: 700, y: 560, s: 1.2 }]}>
      <Spot x={1680} y={180} w={124} h={152} at={4.2} until={5.6} />
    </Clip>
    {/* her own outfits */}
    <Clip src={O.src} from={O.own1 - 0.7} at={8} until={12}
      keys={[{ b: 8, x: 1400, y: 600, s: 1.5 }, { b: 9.8, x: 560, y: 560, s: 1.2 }]}>
      <Spot x={1286} y={502} w={170} h={286} at={8.2} until={9.8} />
    </Clip>
    <Clip src={O.src} from={O.own2 - 0.5} at={12} until={16} keys={[{ b: 12, x: 560, y: 560, s: 1.25 }, { b: 15.5, x: 560, y: 540, s: 1.15 }]} />
    {/* someone else's: the whose filter, Sayaka's outfit on Kaho */}
    <Clip src={O.src} from={O.sayakaList - 0.5} at={16} until={19}
      keys={[{ b: 16, x: 1330, y: 250, s: 1.8 }]} />
    <Clip src={O.src} from={O.theirs1 - 0.45} at={19} until={24}
      keys={[{ b: 19, x: 1600, y: 800, s: 1.45 }, { b: 20.3, x: 560, y: 560, s: 1.2 }, { b: 23.5, x: 560, y: 540, s: 1.12 }]}>
      <Spot x={1644} y={792} w={170} h={286} at={19.1} until={20.3} />
    </Clip>

    <CornerLabel index="01" label={T.label} until={24} />
    <Telop text={T.member} at={0.5} until={7.7} variant="pop" x={90} y={900} align="left" size={92} />
    <Telop text={T.outfit} at={8.4} until={15.7} variant="stamp" x={90} y={900} align="left" size={104} fill="grad" />
    <Sparkles at={8.6} x={330} y={900} spread={300} />
    <Telop text={T.borrow} at={16.4} until={23.7} variant="slide" x={90} y={860} align="left" size={84} sub={T.borrowSub} />
  </>
);
