// The gacha trailer's sections. Each draws its stretch of takes from cuts.ts (so the sound version lines up) and puts
// its telops over them; times are local beats, as in the character viewer's sections.
import React from "react";
import { Easing, Img, interpolate, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { Backdrop } from "../components/Backdrop";
import { useBeats } from "../components/beat";
import { Clip } from "../components/Clip";
import { Burst, CornerLabel, Diamond, Flash, Sparkles } from "../components/Flourish";
import { OutlinedText, Telop } from "../components/Telop";
import { FONT, GRADIENT, INK } from "../theme";
import { CUTS, type Cut } from "./cuts";
import { PhoneClip } from "./PhoneClip";
import { Touches } from "./Touch";

const clipSrc = (c: Cut) => `clips/${c.clip}.mp4`;

/** A section's cuts: desk takes full frame under a camera, phone takes in a phone's frame over their own blur. */
function Cuts({ cuts }: { cuts: Cut[] }) {
  const { f } = useBeats();
  return (
    <>
      {cuts.map((c, i) =>
        c.phone ? (
          <Sequence key={i} from={f(c.at)} durationInFrames={Math.max(1, f(c.until) - f(c.at))} layout="none">
            <Backdrop src={clipSrc(c)} from={c.from} blur={26} dim={0.45} />
          </Sequence>
        ) : (
          <Clip key={i} src={clipSrc(c)} from={c.from} at={c.at} until={c.until} keys={c.keys} punch={c.punch ?? true} still={c.still}>
            <Touches clip={c.clip} from={c.from} r={26} />
          </Clip>
        ),
      )}
      {cuts.map((c, i) => c.phone && (
        <PhoneClip key={`p${i}`} src={clipSrc(c)} from={c.from} at={c.at} until={c.until} keys={c.keys} x={c.phone.x} height={c.phone.height}
          tilt={c.phone.tilt} enter={c.phone.enter ?? true} movies={c.movies} touches={c.clip} />
      ))}
    </>
  );
}

/** The trailer's name in the game's gradient, white edge, dark outline (Title.tsx's BigWord, drawn as one SVG). */
function BigWord({ text, size = 190 }: { text: string; size?: number }) {
  return <OutlinedText text={text} size={size} fill="grad" italic outline={size * 0.1} edge={size * 0.094} spacing={-0.02} />;
}

// 0. Title: the site, the name stamped in, a line; over an exchange's UR movie, blurred.
export const Title: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { f } = useBeats();
  const k = (b: number, d = 14, s = 200) => spring({ frame: frame - f(b), fps, config: { damping: d, stiffness: s } });
  const out = interpolate(frame, [f(7), f(8)], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.in(Easing.cubic) });
  const big = k(1.5, 10, 260);
  return (
    <div style={{ position: "absolute", inset: 0 }}>
      <div style={{ position: "absolute", inset: 0, transform: `scale(${1 + 0.04 * (frame / f(8)) + out * 0.25})` }}>
        <Backdrop src="clips/g04_exchange_desk.mp4" from={21.88} blur={12} dim={0.45} />
      </div>
      <div style={{ position: "absolute", left: 960, top: 500, transform: `translate(-50%, -50%) rotate(${interpolate(k(0, 18, 90), [0, 1], [-140, 0])}deg) scale(${interpolate(k(0, 18, 90), [0, 1], [0.2, 1]) * (1 + out)})`, opacity: 1 - out }}>
        <Diamond size={700} stroke="rgba(255,255,255,.75)" strokeWidth={2.2} />
      </div>
      <div style={{ position: "absolute", left: 960, top: 500, transform: `translate(-50%, -50%) rotate(${interpolate(k(0.5, 18, 90), [0, 1], [120, 0])}deg) scale(${interpolate(k(0.5, 18, 90), [0, 1], [0.1, 0.86]) * (1 + out)})`, opacity: 1 - out }}>
        <Diamond size={700} stroke="#65defc" strokeWidth={3} />
      </div>
      <div style={{ opacity: 1 - out, transform: `scale(${1 + out * 0.3})`, position: "absolute", inset: 0 }}>
        <Telop text="Hasunosora Archive" at={0.5} until={8} variant="slide" y={330} size={58} band={false} tilt={0} italic={false} />
        <div style={{ position: "absolute", left: 960, top: 505, transform: `translate(-50%, -50%) scale(${interpolate(big, [0, 1], [2.8, 1])}) rotate(${interpolate(big, [0, 1], [-8, -3])}deg)`,
          opacity: frame >= f(1.5) ? interpolate(frame - f(1.5), [0, 3], [0, 1], { extrapolateRight: "clamp" }) : 0 }}>
          <BigWord text="Gacha" />
        </div>
        <Telop text="Every banner, pulled the game's way" at={3.6} until={7.6} variant="pop" y={790} size={70} />
      </div>
      <Flash at={0} dur={8} />
      <Burst at={1.5} x={960} y={505} inner={220} outer={1100} rays={34} dur={14} />
      <Sparkles at={1.75} x={960} y={505} spread={560} count={14} />
      <Flash at={1.5} dur={4} strength={0.6} />
    </div>
  );
};

// 1. The top screen: banners with their own movies, a phone swiping through them, search and filters.
export const Top: React.FC = () => (
  <>
    <Cuts cuts={CUTS.top} />
    <CornerLabel index="01" label="Banners" until={31} />
    <Telop text="215 banners" at={0.4} until={7.7} variant="stamp" x={1830} y={880} align="right" size={110} fill="grad" sub="each with its own movie" />
    <Telop text="Swipe, like in the game" at={8.5} until={16.7} variant="slide" x={110} y={540} align="left" size={84} />
    <Telop text="Search any member" at={17.5} until={30.7} variant="pop" x={1840} y={940} align="right" size={84} />
  </>
);

// 2. A ten-pull on a phone: the buttons, the pack, the tear, three SRs' reveals held, the LR's cut-in and its whole get movie.
export const Pull: React.FC = () => (
  <>
    <Cuts cuts={CUTS.pull} />
    <CornerLabel index="02" label="Pull" until={36} />
    <Telop text="Ten pulls" at={0.5} until={4.8} variant="pop" x={110} y={540} align="left" size={96} />
    <Telop text="Animations just like the game" at={5.4} until={17.8} variant="slide" x={100} y={540} align="left" size={60} />
    <Telop text="Card by card" at={18.4} until={35.7} variant="pop" x={110} y={540} align="left" size={88} />
    <Telop text="LR!" at={36.6} until={44} variant="stamp" x={720} y={420} size={170} fill="grad" tilt={6} />
    <Sparkles at={36.8} x={720} y={420} spread={320} count={12} />
    <Telop text="Its cut-in, movie and voice" at={44.4} until={60} variant="slide" x={100} y={540} align="left" size={62} />
  </>
);

// 3. The results: ten cards in and held, then the gift bonus.
export const Result: React.FC = () => (
  <>
    <Cuts cuts={CUTS.result} />
    <Telop text="Your ten cards" at={0.6} until={7.7} variant="pop" x={110} y={540} align="left" size={84} />
    <Telop text="Plus a gift bonus" at={8.4} until={13.7} variant="slide" x={110} y={540} align="left" size={84} />
  </>
);

// 4. Exchange points: the list, the confirm, the card coming out with its movie.
export const Exchange: React.FC = () => (
  <>
    <Cuts cuts={CUTS.exchange} />
    <CornerLabel index="03" label="Exchange" until={18} />
    <Telop text="Spend your points" at={0.5} until={8.7} variant="pop" x={1840} y={900} align="right" size={88} />
    <Telop text="on the card you want" at={9.4} until={17.7} variant="slide" x={1840} y={900} align="right" size={80} />
  </>
);

// 5. Pull-count prizes: the list, one claimed.
export const Prizes: React.FC = () => (
  <>
    <Cuts cuts={CUTS.prizes} />
    <Telop text="Pull-count prizes" at={0.5} until={11.7} variant="stamp" x={1840} y={880} align="right" size={96} fill="grad" sub="claimed as you go" />
  </>
);

// 6. Select tickets: the ticket list, one tap to claim, a card picked and revealed.
export const Tickets: React.FC = () => (
  <>
    <Cuts cuts={CUTS.tickets} />
    <Telop text="Select tickets" at={0.5} until={9.7} variant="stamp" x={1840} y={880} align="right" size={100} fill="grad" sub="claimed in one tap" />
    <Telop text="Pick the card you want" at={10.4} until={16.7} variant="pop" x={1840} y={900} align="right" size={80} />
  </>
);

// 7. The game's menu, the shop and the petal coin exchange.
export const Petal: React.FC = () => (
  <>
    <Cuts cuts={CUTS.petal} />
    <Telop text="The game's menu" at={0.5} until={4.7} variant="pop" x={1840} y={900} align="right" size={84} />
    <Telop text="Petal coin exchange" at={5.4} until={15.7} variant="slide" x={1840} y={900} align="right" size={84} />
  </>
);

// 8. The card list, with the game's filters.
export const Cards: React.FC = () => (
  <>
    <Cuts cuts={CUTS.cards} />
    <CornerLabel index="04" label="Cards" until={15} />
    <Telop text="Every card" at={0.5} until={14.7} variant="stamp" x={1880} y={960} align="right" size={92} fill="grad" sub="with the game's filters" />
  </>
);

// 9. A card's page: trained and untrained, its home movie, full screen, the level slider, a voice with the skills.
export const Card: React.FC = () => (
  <>
    <Cuts cuts={CUTS.card} />
    <CornerLabel index="04" label="Cards" until={27} />
    <Telop text="Before & after training" at={0.5} until={6.7} variant="pop" x={90} y={960} align="left" size={78} />
    <Telop text="Its movies, full screen" at={7.4} until={14.7} variant="slide" x={90} y={960} align="left" size={78} />
    <Telop text="Levels, skills, voices" at={15.4} until={26.7} variant="pop" x={90} y={960} align="left" size={78} />
  </>
);

// 10. Shared links: a banner's and a card's previews in a chat, as the build writes them (vite.config.ts sharePages).
const EMBEDS = [
  {
    url: "coolguy5530.github.io/hasu-web-reader/gacha/1050409.html",
    title: "2025 WINTER LIMITED COLLECTION VOL.2",
    lines: ["2025.12.19 – 12.29 (JST)", "UR 桂城泉・セラス柳田リリエンフェルト「令嬢モブ！」", "SR 徒町小鈴「diamondz」"],
    image: "og/1050409.jpg",
    at: 0.3,
  },
  {
    url: "coolguy5530.github.io/hasu-web-reader/card/1021501.html",
    title: "Dream Believers (UR 乙宗梢)",
    lines: ["UR 乙宗梢「Dream Believers」のイラスト、ステータス、スキル、ボイス"],
    image: "og/1021501.jpg",
    at: 3.5,
  },
];

export const Share: React.FC = () => (
  <>
    <div style={{ position: "absolute", inset: 0, background: "#313338" }} />
    {EMBEDS.map((e, i) => <Embed key={i} {...e} x={i ? 990 : 90} />)}
    <CornerLabel index="05" label="Share" until={14} />
    <Telop text="Links that preview" at={0.6} until={13.7} variant="pop" x={960} y={960} size={88} />
  </>
);

const EMBED_W = 720;

/** A chat message with a link and its preview card (Discord's dark theme), springing up at its beat. */
function Embed({ url, title, lines, image, at, x }: { url: string; title: string; lines: string[]; image: string; at: number; x: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { f } = useBeats();
  const k = spring({ frame: frame - f(at), fps, config: { damping: 15, stiffness: 170 } });
  const jp = "'Inter', 'Hiragino Sans', 'Noto Sans JP', sans-serif";
  return (
    <div style={{ position: "absolute", left: x, top: 120, width: 840, opacity: Math.min(1, k * 1.6), transform: `translateY(${(1 - k) * 80}px)`, fontFamily: jp }}>
      <div style={{ display: "flex", gap: 22 }}>
        <div style={{ width: 70, height: 70, borderRadius: 35, background: GRADIENT, flex: "none" }} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ color: "#f2f3f5", fontWeight: 700, fontSize: 30 }}>hasu fan <span style={{ color: "#949ba4", fontWeight: 500, fontSize: 22, marginLeft: 8 }}>Today at 21:00</span></div>
          <div style={{ color: "#00a8fc", fontSize: 27, marginTop: 6, overflowWrap: "anywhere" }}>https://{url}</div>
          {/* Discord's embed: capped in width (520 px at 1x; this frame draws Discord about 1.4x), its text wrapping inside */}
          <div style={{ marginTop: 14, background: "#2b2d31", borderLeft: "8px solid #938aff", borderRadius: 8, padding: "20px 24px 24px", width: EMBED_W,
            boxSizing: "border-box", overflow: "hidden" }}>
            <div style={{ color: "#dbdee1", fontSize: 22, overflowWrap: "anywhere" }}>Hasunosora Archive</div>
            <div style={{ color: "#00a8fc", fontWeight: 700, fontSize: 30, marginTop: 8, lineHeight: 1.3, overflowWrap: "anywhere" }}>{title}</div>
            {lines.map((l, i) => <div key={i} style={{ color: "#dbdee1", fontSize: 23, lineHeight: 1.4, marginTop: i ? 2 : 10, overflowWrap: "anywhere" }}>{l}</div>)}
            <Img src={staticFile(image)} style={{ width: "100%", height: "auto", aspectRatio: "1200 / 630", borderRadius: 8, marginTop: 18, display: "block", objectFit: "cover" }} />
          </div>
        </div>
      </div>
    </div>
  );
}

// 11. End card: the site, the gacha and its address.
export const EndCard: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { f } = useBeats();
  const k = (b: number, d = 14, s = 180) => spring({ frame: frame - f(b), fps, config: { damping: d, stiffness: s } });
  const fadeOut = interpolate(frame, [f(9), f(10)], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const a = k(0.5), b = k(1.5), c = k(3);
  return (
    <div style={{ position: "absolute", inset: 0 }}>
      <Backdrop src="clips/g06_ticket_desk.mp4" from={26.58} blur={8} dim={0.45} />
      <div style={{ position: "absolute", left: 960, top: 470, transform: `translate(-50%, -50%) rotate(${frame * 0.25}deg) scale(${a})` }}>
        <Diamond size={900} stroke="rgba(255,255,255,.35)" strokeWidth={1.6} />
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 300, textAlign: "center", transform: `translateY(${(1 - a) * 60}px)`, opacity: a }}>
        <span style={{ fontFamily: FONT, fontWeight: 900, fontStyle: "italic", fontSize: 128, letterSpacing: "-0.02em", color: "#fff",
          WebkitTextStroke: `20px ${INK}`, paintOrder: "stroke fill", filter: `drop-shadow(0 10px 0 ${INK}) drop-shadow(0 16px 26px rgba(0,0,0,.5))` }}>
          Hasunosora Archive
        </span>
      </div>
      <div style={{ position: "absolute", left: "50%", top: 520, transform: `translateX(-50%) skewX(-12deg) scaleX(${b})`, background: GRADIENT, padding: "10px 46px 14px",
        borderRadius: 14, border: "5px solid #fff", boxShadow: `0 8px 0 ${INK}, 0 12px 30px rgba(0,0,0,.4)` }}>
        <div style={{ transform: "skewX(12deg)", fontFamily: FONT, fontWeight: 800, fontSize: 64, color: "#fff", whiteSpace: "nowrap", textShadow: "0 3px 0 rgba(21,26,54,.5)" }}>
          Gacha
        </div>
      </div>
      <div style={{ position: "absolute", left: "50%", top: 720, transform: `translateX(-50%) translateY(${(1 - c) * 40}px)`, opacity: c,
        fontFamily: FONT, fontWeight: 700, fontSize: 46, color: "#fff", padding: "12px 40px", borderRadius: 999, border: "4px solid rgba(255,255,255,.9)",
        background: "rgba(11,14,31,.6)", letterSpacing: "0.01em", whiteSpace: "nowrap" }}>
        coolguy5530.github.io/hasu-web-reader/gacha.html
      </div>
      <Sparkles at={1.5} x={960} y={560} spread={700} count={12} />
      <div style={{ position: "absolute", inset: 0, background: "#000", opacity: fadeOut }} />
    </div>
  );
};
