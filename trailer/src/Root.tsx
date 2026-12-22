import React from "react";
import { Composition } from "remotion";
import { FPS, HEIGHT, totalFrames, WIDTH, type Music } from "./beats";
import { loadFonts } from "./fonts";
import { Trailer, type TrailerProps } from "./Trailer";
import { gachaTotalFrames } from "./gacha/beats";
import { GachaTrailer, type GachaTrailerProps } from "./gacha/GachaTrailer";

loadFonts();

export const Root: React.FC = () => (
  <>
    <Composition
      id="Trailer"
      component={Trailer}
      width={WIDTH}
      height={HEIGHT}
      fps={FPS}
      durationInFrames={totalFrames(null)}
      // no track yet: the fixed 120 BPM grid. Pass --props='{"music":{"src":"music/track.mp3","bpm":124,"offset":0.35}}'
      defaultProps={{ music: null as Music | null } satisfies TrailerProps}
      calculateMetadata={({ props }) => ({ durationInFrames: totalFrames(props.music) })}
    />
    {/* the gacha's trailer (src/gacha/, clips in trailer156/: render.mjs --comp GachaTrailer) */}
    <Composition
      id="GachaTrailer"
      component={GachaTrailer}
      width={WIDTH}
      height={HEIGHT}
      fps={FPS}
      durationInFrames={gachaTotalFrames(null)}
      defaultProps={{ music: null as Music | null } satisfies GachaTrailerProps}
      calculateMetadata={({ props }) => ({ durationInFrames: gachaTotalFrames(props.music) })}
    />
  </>
);
