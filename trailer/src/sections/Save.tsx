// 7. Save: her line over the picture in the game's message style, then what Save actually made in the take (the PNG,
// the turnaround sheet, the MP4 of a turn round her), shown as they came out.
import React from "react";
import { Video } from "@remotion/media";
import { Img, interpolate, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { Backdrop } from "../components/Backdrop";
import { useBeats } from "../components/beat";
import { Clip, Spot } from "../components/Clip";
import { CornerLabel, Flash, Sparkles } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";
import { FONT, GRADIENT, INK } from "../theme";

const T = {
  label: "Save & share",
  line: "Add her line, story-style",
  picture: "Save the picture",
  sheet: "Turnaround sheets",
  clip: "Clips, ready to share",
};

const S = CLIPS.save;

export const Save: React.FC = () => (
  <>
    {/* With a line → one of her story lines → it shows over the stage as the game's message window draws it */}
    <Clip src={S.src} from={S.linePicked - 1.0} at={0} until={6}
      keys={[{ b: 0, x: 1600, y: 380, s: 1.6 }, { b: 2.4, x: 760, y: 720, s: 1.15 }]}>
      <Spot x={1446} y={290} w={366} h={74} at={0.1} until={2.2} />
    </Clip>
    {/* the PNG Save wrote (3840 x 2160) */}
    <Still at={6} until={10}>
      <Img src={staticFile(S.picture)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
    </Still>
    <Flash at={6} dur={7} strength={1} />
    {/* the turnaround sheet */}
    <Card at={10} until={15} width={1720} aspect={3393 / 1548} white>
      <Img src={staticFile(S.sheet)} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
    </Card>
    {/* the clip: one turn round her, as recorded */}
    <Card at={15} until={20} width={1240} aspect={16 / 9} badge="MP4">
      <Video disallowFallbackToOffthreadVideo src={staticFile(S.clip)} muted style={{ width: "100%", height: "100%" }} />
    </Card>

    <CornerLabel index="07" label={T.label} until={20} />
    <Telop text={T.line} at={0.4} until={5.8} variant="pop" x={90} y={180} align="left" size={80} />
    <Telop text={T.picture} at={6.4} until={9.8} variant="stamp" x={1830} y={180} align="right" size={92} fill="grad" />
    <Telop text={T.sheet} at={10.4} until={14.8} variant="slide" x={960} y={930} size={88} />
    <Sparkles at={10.5} x={960} y={500} spread={800} count={12} />
    <Telop text={T.clip} at={15.4} until={19.8} variant="pop" x={960} y={960} size={84} />
  </>
);

/** A full-frame still with a slow push. */
function Still({ at, until, children }: { at: number; until: number; children: React.ReactNode }) {
  const { f } = useBeats();
  return (
    <Sequence from={f(at)} durationInFrames={f(until) - f(at)} layout="none">
      <Push dur={f(until) - f(at)}>{children}</Push>
    </Sequence>
  );
}
function Push({ dur, children }: { dur: number; children: React.ReactNode }) {
  const frame = useCurrentFrame();
  const s = interpolate(frame, [0, dur], [1.0, 1.07]);
  return <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}><div style={{ position: "absolute", inset: 0, transform: `scale(${s})` }}>{children}</div></div>;
}

/** A picture or video on a card over the blurred dance, springing in. */
function Card({ at, until, width, aspect, white, badge, children }: {
  at: number; until: number; width: number; aspect: number; white?: boolean; badge?: string; children: React.ReactNode;
}) {
  const { f } = useBeats();
  return (
    <Sequence from={f(at)} durationInFrames={f(until) - f(at)} layout="none">
      <CardBody width={width} aspect={aspect} white={white} badge={badge}>{children}</CardBody>
    </Sequence>
  );
}
function CardBody({ width, aspect, white, badge, children }: { width: number; aspect: number; white?: boolean; badge?: string; children: React.ReactNode }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const k = spring({ frame, fps, config: { damping: 13, stiffness: 160 } });
  const h = width / aspect;
  return (
    <div style={{ position: "absolute", inset: 0 }}>
      <Backdrop src={CLIPS.stream2.src} from={6} blur={16} dim={0.5} />
      <div style={{ position: "absolute", left: 960, top: 500, width, height: h, marginLeft: -width / 2, marginTop: -h / 2,
        transform: `scale(${interpolate(k, [0, 1], [0.6, 1])}) rotate(${interpolate(k, [0, 1], [-6, -1.2])}deg)`, opacity: Math.min(1, k * 1.5),
        background: white ? "#fff" : "#000", borderRadius: 22, overflow: "hidden", border: "8px solid #fff",
        boxShadow: `0 12px 0 ${INK}, 0 24px 60px rgba(0,0,0,.5)` }}>
        {children}
      </div>
      {badge && (
        <div style={{ position: "absolute", left: 960 + width / 2 - 70, top: 500 - h / 2 - 34, transform: `rotate(8deg) scale(${k})`,
          fontFamily: FONT, fontWeight: 900, fontSize: 44, color: "#fff", background: GRADIENT, padding: "4px 24px 8px", borderRadius: 999,
          border: "5px solid #fff", boxShadow: `0 6px 0 ${INK}` }}>{badge}</div>
      )}
    </div>
  );
}
