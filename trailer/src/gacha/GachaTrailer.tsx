// The gacha trailer: its sections in order on the beat grid, ribbon wipes on the big section changes, the music bed
// (Trailer.tsx's pattern; a --props music track retimes it the same way).
import React from "react";
import { AbsoluteFill, Audio, getRemotionEnvironment, interpolate, Sequence, staticFile, useVideoConfig } from "remotion";
import { beatFrame, FPS, musicStartSeconds, type Music } from "../beats";
import { BeatProvider } from "../components/beat";
import { CaptionsOnly } from "../components/captionsOnly";
import { RibbonWipe } from "../components/Flourish";
import { GACHA_SECTIONS, type GachaSectionId } from "./beats";
import { Card, Cards, EndCard, Exchange, Petal, Prizes, Pull, Result, Share, Tickets, Title, Top } from "./sections";

export type GachaTrailerProps = { music: Music | null; captionsOnly?: boolean };

const SECTION_COMPONENTS: Record<GachaSectionId, React.FC> = {
  title: Title,
  top: Top,
  pull: Pull,
  result: Result,
  exchange: Exchange,
  prizes: Prizes,
  tickets: Tickets,
  petal: Petal,
  cards: Cards,
  card: Card,
  share: Share,
  end: EndCard,
};

/** Section changes that get the ribbon wipe (the others cut hard on the beat). */
const WIPE_INTO: GachaSectionId[] = ["top", "pull", "result", "exchange", "cards", "share", "end"];

export const GachaTrailer: React.FC<GachaTrailerProps> = ({ music, captionsOnly = false }) => {
  const { durationInFrames } = useVideoConfig();
  let beat = 0;
  const parts = GACHA_SECTIONS.map((s) => {
    const start = beat;
    beat += s.beats;
    const from = beatFrame(start, music);
    return { id: s.id, start, from, dur: beatFrame(start + s.beats, music) - from };
  });
  const fadeOut = (music?.fadeOut ?? 2) * FPS;
  return (
    <CaptionsOnly.Provider value={captionsOnly}>
      <AbsoluteFill style={{ background: captionsOnly ? "#000" : "#0b0e1f" }}>
        {parts.map(({ id, start, from, dur }) => {
          const C = SECTION_COMPONENTS[id];
          return (
            <Sequence key={id} from={from} durationInFrames={dur} name={id}>
              <BeatProvider music={music} base={start}>
                <AbsoluteFill style={{ overflow: "hidden" }}>
                  <C />
                </AbsoluteFill>
              </BeatProvider>
            </Sequence>
          );
        })}
        {parts.filter((p) => WIPE_INTO.includes(p.id)).map((p, i) => (
          <RibbonWipe key={p.id} frame={p.from} dir={i % 2 ? -1 : 1} />
        ))}
        {music && getRemotionEnvironment().isStudio && (
          <Audio
            src={music.src.startsWith("http") ? music.src : staticFile(music.src)}
            trimBefore={Math.round(musicStartSeconds(music) * FPS)}
            volume={(f) => (music.volume ?? 0.9) * interpolate(f, [durationInFrames - fadeOut, durationInFrames], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })}
          />
        )}
      </AbsoluteFill>
    </CaptionsOnly.Provider>
  );
};
