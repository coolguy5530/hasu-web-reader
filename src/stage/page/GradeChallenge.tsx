/**
 * A Grade Challenge season as the game's screen (GradeChallengeSceneView, level52: scripts/export_stage_ui.py gradechallenge): its
 * background, its period, the prize panel (how much more LOVE the next prize needs, the season's ladder behind its list button),
 * its three stages as medallions (each stage's icon, its member and the stars its best has lit) and the window of the stages' songs
 * with their best LOVE and the season's total. LOVE is this browser's, as the result's season total is; the grade, Grade Pt.,
 * rankings and the prizes' items are the server's or a player's progress, so they're left out.
 */
import { type ReactNode, useState } from "react";
import { FOCUS } from "../../components/readerFocus";
import { assetUrl } from "../../remoteAssets";
import { en } from "../english";
import type { Song, StageGroup } from "../library";
import { type Standby, Sprite, W, Words, at, u, useGameScreen } from "./Standby";
import { Sheet, Words as Ja, jacketUrl } from "./parts";

const VIEW = "SafeArea/GradeChallengeView";
const PRIZE = `${VIEW}/GradeChallengePrizePanel`;
const RANKING = `${VIEW}/GradeChallengeRankingPanel`;
const H = 1920;
/** what the page shows of the canvas: from over the period to the season's total */
const TOP = 140;
const BOTTOM = 1640;
const picture = (name: string) => assetUrl(`/assets/live/idol-stage/challenge/${name}.webp`);
/** CommonCharaIcon.UpdateIconNormal (0x4B15910): the member's face, icon_face_<id>_01 (CharaFaceType.Normal), the live's copy */
const memberIcon = (chara: number) => assetUrl(`/assets/live/ui/face/icon_face_${chara}_01_128.webp`);
/** masterdata's UTC as the game shows it, in Japan's time: M/D HH:mm */
const jst = (utc: string) => {
  const d = new Date(Date.parse(`${utc.replace(" ", "T")}Z`) + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};

export function GradeChallenge(p: { group: StageGroup; songs: Map<number, Song>; best: (stage: number) => bigint; onStage: (id: number) => void }) {
  const s = useGameScreen("gradechallenge");
  if (s === "failed") return <p className="py-10 text-center text-sm text-muted">This season didn’t load. Reload to try again.</p>;
  if (!s) return <p role="status" className="py-16 text-center text-sm text-muted">Loading…</p>;
  return <Season s={s} {...p} />;
}

function Season({ s, group, songs, best, onStage }: { s: Standby; group: StageGroup; songs: Map<number, Song>; best: (stage: number) => bigint; onStage: (id: number) => void }) {
  const [listing, setListing] = useState(false);
  const b = s.boxes(H);
  const n = (path: string, nth = 0) => s.find(path, nth);
  const sp = (path: string, children?: ReactNode) => <Sprite key={path} s={s} i={n(path)} box={b[n(path)]}>{children}</Sprite>;
  const words = (path: string, text: ReactNode, cls = "") => <Words key={path} s={s} i={n(path)} box={b[n(path)]} text={text} className={cls} />;
  const total = group.stages.reduce((sum, st) => sum + best(st.id), 0n);
  const prizes = group.prizes ?? [];
  const next = prizes.find((x) => BigInt(x) > total);
  const loves = (x: bigint) => x.toLocaleString("en-US");
  // the rows: the window's cell (MusicRankingCell1) stacked down its panel, the cell's parts where they sit in it
  const cell = n(`${RANKING}/MusicRankingPanel/MusicRankingCell1`);
  const panel = b[n(`${RANKING}/MusicRankingPanel`)];
  const inCell = (name: string) => {
    const i = s.json.nodes.findIndex((x) => x.n === name && x.p === cell);
    return { i, dx: b[i].left - b[cell].left, dy: b[i].top - b[cell].top, w: b[i].w, h: b[i].h };
  };
  const parts = { chara: inCell("CommonCharaIcon"), back: inCell("MusicIcoBackground"), jacket: inCell("MusicIcon"), title: inCell("MusicTitleText"), score: inCell("HighScoreText"), love: inCell("Text"), line: inCell("Line") };
  return (
    <div className="relative mx-auto w-full max-w-[560px] select-none overflow-hidden" style={{ containerType: "inline-size", height: u(BOTTOM - TOP), ["--u" as string]: `calc(100cqw / ${W})` }}>
      <div className="absolute inset-x-0" style={{ top: u(-TOP), height: u(H) }}>
        {group.bg && <img src={picture(`image_grade_challenge_background_${group.bg}`)} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />}
        {sp(`${VIEW}/PeriodPanel`)}
        {group.times && words(`${VIEW}/PeriodPanel/PeriodText`, `${en("開催期間：")}${jst(group.times[0])} ～ ${jst(group.times[1])}`)}
        {/* the next prize: how much more LOVE it needs, or complete; its item is the server's, left out */}
        {sp(`${PRIZE}/PanelImage`)}
        {sp(`${PRIZE}/Title`)}{words(`${PRIZE}/Title/Text`, en("プライズ"))}
        {next !== undefined ? (
          <>
            {sp(`${PRIZE}/NextImage`)}
            {/* its two Texts: あと, then LOVE */}
            <Words s={s} i={n(`${PRIZE}/Text`)} box={b[n(`${PRIZE}/Text`)]} text={en("あと")} className="whitespace-nowrap" />
            {words(`${PRIZE}/NextPrizeLoveText`, loves(BigInt(next) - total))}
            <Words s={s} i={n(`${PRIZE}/Text`, 1)} box={b[n(`${PRIZE}/Text`, 1)]} text="LOVE" />
          </>
        ) : prizes.length > 0 && sp(`${PRIZE}/CompleteObject`)}
        {prizes.length > 0 && (
          <>
            {sp(`${PRIZE}/ListButton`)}{words(`${PRIZE}/ListButton/Text`, en("一覧"))}
            <button type="button" aria-label="Prizes" onClick={() => setListing(true)} className={`absolute rounded-[calc(var(--u)*30)] ${FOCUS}`} style={at(b[n(`${PRIZE}/ListButton`)])} />
          </>
        )}
        {/* the stages: each one's icon (tap to open it), its member in the frame and its stars */}
        {group.stages.map((st, k) => {
          const root = `${VIEW}/GradeChallengeStagePanel/GradeChallengeStage${k + 1}`;
          if (k > 2 || !st.icon) return null;
          const lit = st.scores.filter((x) => best(st.id) >= BigInt(x)).length;
          const icon = b[n(`${root}/StageIcon`)];
          return (
            <div key={st.id}>
              <button type="button" onClick={() => onStage(st.id)} aria-label={en(st.name)} className={`absolute rounded-full ${FOCUS}`} style={at(icon)}>
                <img src={picture(`image_grade_challenge_stage_icon_${st.icon}`)} alt="" draggable={false} className="h-full w-full" />
              </button>
              <img src={picture(`image_grade_challenge_stage_frame_${st.icon}`)} alt="" draggable={false} className="pointer-events-none absolute" style={at(b[n(`${root}/CharacterFrame`)])} />
              {st.chara && <img src={memberIcon(st.chara)} alt="" draggable={false} className="pointer-events-none absolute rounded-full" style={at(b[n(`${root}/CommonCharaIcon/ImageMask/ImageChara`)])} />}
              {[1, 2, 3].map((i) => (
                <img key={i} src={s.picture(i <= lit ? "ui_schoolidolstage_stage_star" : "ui_schoolidolstage_stage_star_off") ?? ""} alt="" draggable={false}
                  className="pointer-events-none absolute" style={at(b[n(`${root}/TernaryBorderIcon${i}/Icon`)])} />
              ))}
            </div>
          );
        })}
        {/* the window: each stage's song and its best LOVE, then the season's total */}
        {sp(RANKING)}
        {group.stages.slice(0, 3).map((st, k) => {
          const song = st.songs[0] === 2 ? songs.get(st.songs[1]) : undefined;
          const top = panel.top + k * (panel.h / 3);
          const place = (q: { dx: number; dy: number; w: number; h: number }) => at({ left: panel.left + q.dx, top: top + q.dy, w: q.w, h: q.h });
          return (
            <div key={st.id}>
              {st.chara && <img src={memberIcon(st.chara)} alt="" draggable={false} className="absolute rounded-full" style={place(parts.chara)} />}
              <Sprite s={s} i={parts.back.i} box={{ left: panel.left + parts.back.dx, top: top + parts.back.dy, w: parts.back.w, h: parts.back.h }} />
              {song && <img src={jacketUrl(song)} alt="" draggable={false} className="absolute" style={place(parts.jacket)} />}
              <Words s={s} i={parts.title.i} box={{ left: panel.left + parts.title.dx, top: top + parts.title.dy, w: parts.title.w, h: parts.title.h }} text={song ? <Ja ja={song.title} /> : en(st.name)} className="truncate" />
              <Words s={s} i={parts.score.i} box={{ left: panel.left + parts.score.dx, top: top + parts.score.dy, w: parts.score.w, h: parts.score.h }} text={loves(best(st.id))} />
              <Words s={s} i={parts.love.i} box={{ left: panel.left + parts.love.dx, top: top + parts.love.dy, w: parts.love.w, h: parts.love.h }} text="LOVE" />
              <Sprite s={s} i={parts.line.i} box={{ left: panel.left + parts.line.dx, top: top + parts.line.dy, w: parts.line.w, h: parts.line.h }} />
            </div>
          );
        })}
        {sp(`${RANKING}/TitlePanel`)}{words(`${RANKING}/TitlePanel/Text`, en("獲得合計LOVE："))}
        {words(`${RANKING}/TotalLoveText`, `${loves(total)} LOVE`)}
      </div>
      {listing && (
        <Sheet title="Prizes" onClose={() => setListing(false)}>
          <ol className="p-4">
            {prizes.map((x, i) => (
              <li key={i} className={`flex justify-between border-b border-line py-2 text-sm tabular-nums ${BigInt(x) <= total ? "text-muted line-through" : ""}`}>
                <span>Prize {i + 1}</span><span>{loves(BigInt(x))} LOVE</span>
              </li>
            ))}
          </ol>
        </Sheet>
      )}
    </div>
  );
}
