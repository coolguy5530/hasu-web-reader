/**
 * The Live Grand Prix on the page (docs/grand-prix.md): the banner of the one the site runs (its logo, days, status, sign-in, the
 * player's plays and Pt. today), its rankings, and the counted run's start confirm, after the game's TPopupVirtualLoveLiveTop,
 * TPopupVirtualLoveLiveRanking and TPopupLiveGrandPrixStartConfirm, in the site's look and plain English (#680).
 */
import { useEffect, useState } from "react";
import { Trophy } from "lucide-react";
import { assetUrl } from "../../remoteAssets";
import { FOCUS } from "../../components/readerFocus";
import { lookup } from "../english";
import { scoresAsLatest } from "../engine/rules";
import { type Ranking, type SeasonInfo, forgetMe, ranking, signOut } from "../gp/api";
import { Sheet, Words, chip } from "./parts";
import { type GpState, clearSignInError, playsLeft, refresh, signedOut, startSignIn } from "./grandPrix";

/** a word of the game's screens in English, or ours where its table has none */
export const say = (ja: string, english: string) => lookup(ja) ?? english;
export const logoUrl = (id: number) => assetUrl(`/assets/live/idol-stage/cards/logo/${id}.webp`);
const n = (v: string | number | bigint) => BigInt(v).toLocaleString("en-US");
const ordinal = (r: number) => `${r}${r % 100 >= 11 && r % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][r % 10] ?? "th"}`;
/** a span of game days, as the game counted them (a day from 04:00 JST: docs/grand-prix.md, R8) */
export const daysText = (from: number, to: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", day: "numeric", month: "short", year: "numeric" }).formatRange(new Date(from - 4 * 3600_000), new Date(to - 4 * 3600_000));
/** a moved clock, as "+1 day 3 h" */
const shiftText = (ms: number) => {
  const h = Math.round(Math.abs(ms) / 3600_000);
  const d = Math.floor(h / 24);
  return `${ms < 0 ? "−" : "+"}${[d && `${d} day${d > 1 ? "s" : ""}`, h % 24 && `${h % 24} h`].filter(Boolean).join(" ") || "<1 h"}`;
};
/** the series' name in English ("Stage A") */
const seriesName = (name: string) => say(name, name.replace("ステージ", "Stage "));

function statusText(g: GpState, s: SeasonInfo): string {
  if (g.status === "open") return `Day ${s.days.indexOf(s.today!) + 1} of ${s.days.length}`;
  if (g.status === "notice") return `Starts ${daysText(s.times[0], s.times[0])}`;
  if (g.status === "results") return "Final results";
  return `Starts ${daysText(s.times[0], s.times[0])}`;
}

/** The banner, at the top of the Live Grand Prix's list */
export function GrandPrixBanner({ g, onOpen }: { g: GpState; onOpen: (id: number) => void }) {
  const [ranks, setRanks] = useState(false);
  const s = g.season;
  if (!g.loaded) return <p role="status" className="py-4 text-sm text-muted">Loading…</p>;
  if (g.down || !s) return <p className="py-4 text-sm text-muted">{g.down ? "Can’t reach the Grand Prix right now. You can still rehearse." : "No Grand Prix scheduled."}</p>;
  const today = s.today;
  const best = today ? g.mine?.best[today] : undefined;
  return (
    <section aria-label="Live Grand Prix" className="mb-2 mt-4 overflow-hidden rounded-lg border border-line bg-surface/40">
      <div className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
        <img src={logoUrl(s.id)} alt="" width={391} height={158} className="w-full max-w-[391px] shrink-0 self-center" />
        <div className="min-w-0 flex-1">
          <p className="text-base font-medium"><Words ja={s.name} /> {s.preview && <span className="ml-1 rounded bg-action-gradient px-1.5 py-0.5 align-middle text-[11px] font-medium text-white">Preview</span>}</p>
          <p className="mt-0.5 text-xs text-muted">{daysText(s.times[0], s.times[1])} · {statusText(g, s)}</p>
          {s.rules && !scoresAsLatest(s.rules) && <p className="mt-0.5 text-xs text-muted">Scored as the game was then (client {s.rules})</p>}
          {s.preview && <p className="mt-1 text-xs text-muted">Beta preview. Scores don’t carry over.</p>}
          {!!s.shifted && <p className="mt-1 text-xs text-[#f5c542]">Test clock: {shiftText(s.shifted)}</p>}
          {g.player ? (
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <span>Signed in as <span className="text-fg">{g.player.name}</span></span>
              <button type="button" onClick={() => (signOut(), signedOut())} className={`underline underline-offset-2 hover:text-fg ${FOCUS}`}>Sign out</button>
              <button type="button" onClick={() => confirm("Delete your Grand Prix runs and rankings? This can’t be undone.") && void forgetMe().then(signedOut, () => alert("Couldn’t delete. Try again later."))}
                className={`underline underline-offset-2 hover:text-fg ${FOCUS}`}>Delete my data</button>
            </p>
          ) : (
            <div className="mt-2">
              <button type="button" onClick={() => void startSignIn()} className={`h-10 rounded-md bg-[#5865F2] px-4 text-sm font-medium text-white ${FOCUS}`}>Sign in with Discord</button>
              <p className="mt-1 text-xs text-muted">Your Discord name appears in the rankings.</p>
            </div>
          )}
          {g.waiting > 0 && <p className="mt-1 text-xs text-muted">{g.waiting === 1 ? "1 run" : `${g.waiting} runs`} will upload when you’re back online.</p>}
          {g.signInError && <p role="alert" className="mt-1 text-xs text-[#ff8a8a]">Couldn’t sign in: {g.signInError} <button type="button" className="underline" onClick={clearSignInError}>OK</button></p>}
        </div>
      </div>
      {g.status === "open" && g.player && (
        <ul className="border-t border-line px-3 py-1">
          {s.series.map((x) => {
            const left = playsLeft(g, x);
            const b = best?.[x.id];
            return (
              <li key={x.id} className="flex items-center gap-3 py-1.5 text-sm">
                <span className="w-16 shrink-0">{seriesName(x.name)}</span>
                <span className="min-w-0 flex-1 text-xs text-muted">{say("本日の獲得Pt.", "Today")}: <span className="tabular-nums text-fg">{b ? `${n(b.pt)} Pt.` : say("未挑戦", "Not played")}</span></span>
                {left !== null && <span className="shrink-0 text-xs text-muted"><span className="tabular-nums text-fg">{left}</span> left</span>}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex gap-2 border-t border-line p-3">
        <button type="button" onClick={() => setRanks(true)} disabled={g.status === "next" || g.status === "notice"} className={`flex h-10 items-center gap-1.5 rounded-md bg-surface px-4 text-sm disabled:opacity-40 ${FOCUS}`}><Trophy size={15} aria-hidden /> Rankings</button>
        <button type="button" onClick={() => onOpen(s.id)} className={`h-10 rounded-md bg-action-gradient px-4 text-sm font-medium text-white ${FOCUS}`}>{g.status === "open" ? "Play" : "Rehearse"}</button>
      </div>
      {ranks && <RankingSheet g={g} season={s} onClose={() => setRanks(false)} />}
    </section>
  );
}

type Board = "solo" | "event" | string;
/** TPopupVirtualLoveLiveRanking: 個人ランキングスコア and ステージ別グランプリPt., 当日 and 前日, and the whole Grand Prix's */
function RankingSheet({ g, season: s, onClose }: { g: GpState; season: SeasonInfo; onClose: () => void }) {
  const last = s.days.filter((d) => d <= (s.today ?? s.days[s.days.length - 1])).pop() ?? s.days[0];
  const days = [last, s.days[s.days.indexOf(last) - 1]].filter(Boolean);
  const [board, setBoard] = useState<Board>("solo");
  const [day, setDay] = useState(last);
  const [got, setGot] = useState<Ranking | "failed" | null>(null);
  useEffect(() => {
    let gone = false;
    setGot(null);
    ranking(s.key, board, board === "event" ? undefined : day).then((r) => !gone && setGot(r), () => !gone && setGot("failed"));
    return () => void (gone = true);
  }, [s.key, board, day]);
  const isPt = board !== "solo" && board !== "event";
  const value = (v: string) => (isPt ? `${n(v)} Pt.` : n(v));
  return (
    <Sheet title="Rankings" onClose={onClose}>
      <div className="sticky top-0 z-10 border-b border-line bg-ink px-4 py-3">
        <div role="group" aria-label="Ranking" className="flex flex-wrap gap-1.5">
          <button type="button" aria-pressed={board === "solo"} onClick={() => setBoard("solo")} className={chip(board === "solo")}>Daily score</button>
          {s.series.map((x) => <button key={x.id} type="button" aria-pressed={board === String(x.id)} onClick={() => setBoard(String(x.id))} className={chip(board === String(x.id))}>{seriesName(x.name)}</button>)}
          <button type="button" aria-pressed={board === "event"} onClick={() => setBoard("event")} className={chip(board === "event")}>Overall</button>
        </div>
        {board !== "event" && (
          <div role="group" aria-label="Day" className="mt-2 flex gap-1.5">
            {days.map((d, i) => <button key={d} type="button" aria-pressed={day === d} onClick={() => setDay(d)} className={chip(day === d)}>{i === 0 ? (s.today ? "Today" : "Last day") : s.today ? "Yesterday" : "Day before"}</button>)}
          </div>
        )}
      </div>
      <div className="px-4 py-2">
        {got === null ? <p role="status" className="py-8 text-center text-sm text-muted">Loading…</p>
          : got === "failed" ? <p className="py-8 text-center text-sm text-muted">Couldn’t load the rankings.</p>
            : !got.top.length ? <p className="py-8 text-center text-sm text-muted">No one has played yet.</p> : (
              <>
                {g.player && (
                  <p className="mb-2 rounded-md bg-surface px-3 py-2 text-sm">You: {got.me ? <><span className="tabular-nums">{ordinal(got.me.rank)}</span> · <span className="tabular-nums">{value(got.me.value)}</span></> : <span className="text-muted">{say("未挑戦", "Not played")}</span>}</p>
                )}
                <ol>
                  {got.top.map((r) => (
                    <li key={r.user} className={`flex items-center gap-3 border-b border-line py-2.5 text-sm ${r.user === g.player?.id ? "text-action" : ""}`}>
                      <span className="w-12 shrink-0 tabular-nums text-muted">{ordinal(r.rank)}</span>
                      <span className="min-w-0 flex-1 truncate">{r.name}</span>
                      <span className="shrink-0 tabular-nums">{value(r.value)}</span>
                    </li>
                  ))}
                </ol>
                {got.players > got.top.length && <p className="py-3 text-center text-xs text-muted">Top {got.top.length} of {got.players.toLocaleString("en-US")} players</p>}
              </>
            )}
      </div>
    </Sheet>
  );
}

/** TPopupLiveGrandPrixStartConfirm: a ranked run's start, with the plays it uses */
export function StartConfirm({ stage, left, plays, onYes, onClose }: { stage: string; left: number | null; plays: number; onYes: () => void; onClose: () => void }) {
  return (
    <Sheet title="Ranked run" onClose={onClose}
      foot={<div className="flex gap-2 p-3"><button type="button" onClick={onClose} className={`h-12 flex-1 rounded-md bg-surface text-sm ${FOCUS}`}>Cancel</button><button type="button" onClick={onYes} className={`h-12 flex-1 rounded-md bg-action-gradient text-sm font-medium text-white ${FOCUS}`}>Start</button></div>}>
      <div className="space-y-2 px-4 py-4 text-sm">
        <p><Words ja={stage} /> counts for the rankings.</p>
        {left !== null && <p className="text-muted">Play <span className="tabular-nums">{plays - left + 1}</span> of <span className="tabular-nums">{plays}</span> today.</p>}
        <p className="text-muted">You can’t restart it, and quitting still uses the play.</p>
      </div>
    </Sheet>
  );
}

export { refresh };
