import React from "react";
import { Composition } from "remotion";
import { FPS, HEIGHT, totalFrames, WIDTH, type Music } from "./beats";
import { loadFonts } from "./fonts";
import { Trailer, type TrailerProps } from "./Trailer";

loadFonts();

export const Root: React.FC = () => (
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
);
