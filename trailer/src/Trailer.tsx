// The whole trailer: the sections in order on the beat grid, ribbon wipes on the section changes, the music bed.
import React from "react";
import { AbsoluteFill, Audio, getRemotionEnvironment, interpolate, Sequence, staticFile, useVideoConfig } from "remotion";
import { beatFrame, FPS, musicStartSeconds, SECTIONS, type Music, type SectionId } from "./beats";
import { BeatProvider } from "./components/beat";
import { RibbonWipe } from "./components/Flourish";
import { Title } from "./sections/Title";
import { Members } from "./sections/Members";
import { Group } from "./sections/Group";
import { Lives } from "./sections/Lives";
import { MotionPose } from "./sections/MotionPose";
import { Rooms } from "./sections/Rooms";
import { LightVoice } from "./sections/LightVoice";
import { Save } from "./sections/Save";
import { Touches } from "./sections/Touches";
import { Place } from "./sections/Place";
import { OwnBackground } from "./sections/OwnBackground";
import { EndCard } from "./sections/EndCard";

export type TrailerProps = { music: Music | null };

const SECTION_COMPONENTS: Record<SectionId, React.FC> = {
  title: Title,
  members: Members,
  group: Group,
  place: Place,
  lives: Lives,
  motion: MotionPose,
  rooms: Rooms,
  lightVoice: LightVoice,
  own: OwnBackground,
  save: Save,
  touches: Touches,
  end: EndCard,
};

/** Section changes that get the ribbon wipe (the others cut hard on the beat). */
const WIPE_INTO: SectionId[] = ["members", "rooms", "motion", "lives", "save", "end"];

export const Trailer: React.FC<TrailerProps> = ({ music }) => {
  const { durationInFrames } = useVideoConfig();
  let beat = 0;
  const parts = SECTIONS.map((s) => {
    const start = beat;
    beat += s.beats;
    const from = beatFrame(start, music);
    return { id: s.id, start, from, dur: beatFrame(start + s.beats, music) - from };
  });
  const fadeOut = (music?.fadeOut ?? 2) * FPS;
  return (
    <AbsoluteFill style={{ background: "#0b0e1f" }}>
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
      {/* the music plays here in the Studio; a render muxes it afterwards with ffmpeg (render.mjs): this Mac's
          security policy kills Remotion's own bundled ffmpeg/compositor binaries */}
      {music && getRemotionEnvironment().isStudio && (
        <Audio
          src={music.src.startsWith("http") ? music.src : staticFile(music.src)}
          trimBefore={Math.round(musicStartSeconds(music) * FPS)}
          volume={(f) => (music.volume ?? 0.9) * interpolate(f, [durationInFrames - fadeOut, durationInFrames], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })}
        />
      )}
    </AbsoluteFill>
  );
};
