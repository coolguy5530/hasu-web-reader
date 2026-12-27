/**
 * The Live Grand Prix on the page (docs/grand-prix.md): the banner of the one the site runs (its logo, days, status, sign-in, the
 * player's plays and Pt. today), its rankings, and the counted run's start confirm. The game's words where it had them
 * (TPopupVirtualLoveLiveTop, TPopupVirtualLoveLiveRanking, TPopupLiveGrandPrixStartConfirm), in the site's look.
 */
import { useEffect, useState } from "react";
import { Trophy } from "lucide-react";
import { assetUrl } from "../../remoteAssets";
import { FOCUS } from "../../components/readerFocus";
import { lookup } from "../english";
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
/** a moved clock, as "ahead 1 day 3 h" */
const shiftText = (ms: number) => {
  const h = Math.round(Math.abs(ms) / 3600_000);
  const d = Math.floor(h / 24);
  return `${ms < 0 ? "back" : "ahead"} ${[d && `${d} day${d > 1 ? "s" : ""}`, h % 24 && `${h % 24} h`].filter(Boolean).join(" ") || "under an hour"}`;
};
/** the series' name in English ("Stage A") */
const seriesName = (name: string) => say(name, name.replace("ステージ", "Stage "));

function statusText(g: GpState, s: SeasonInfo): string {
  if (g.status === "open") return `Day ${s.days.indexOf(s.today!) + 1} of ${s.days.length}`;
  if (g.status === "notice") return `Starts ${daysText(s.times[0], s.times[0])}`;
  if (g.status === "results") return "Over: the final rankings";
  return `Next, from ${daysText(s.times[0], s.times[0])}`;
}

/** The banner, at the top of the Live Grand Prix's list */
export function GrandPrixBanner({ g, onOpen }: { g: GpState; onOpen: (id: number) => void }) {
  const [ranks, setRanks] = useState(false);
  const s = g.season;
  if (!g.loaded) return <p role="status" className="py-4 text-sm text-muted">Looking for this year’s Grand Prix…</p>;
  if (g.down || !s) return <p className="py-4 text-sm text-muted">{g.down ? "The Grand Prix rankings aren’t answering just now. Rehearsals still work." : "No Grand Prix is coming up."}</p>;
  const today = s.today;
  const best = today ? g.mine?.best[today] : undefined;
  return (
    <section aria-label="This year’s Live Grand Prix" className="mb-2 mt-4 overflow-hidden rounded-lg border border-line bg-surface/40">
      <div className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
        <img src={logoUrl(s.id)} alt="" width={391} height={158} className="w-full max-w-[391px] shrink-0 self-center" />
        <div className="min-w-0 flex-1">
          <p className="text-base font-medium"><Words ja={s.name} /> {s.preview && <span className="ml-1 rounded bg-action-gradient px-1.5 py-0.5 align-middle text-[11px] font-medium text-white">Preview</span>}</p>
          <p className="mt-0.5 text-xs text-muted">{daysText(s.times[0], s.times[1])} · {statusText(g, s)}</p>
          {s.preview && <p className="mt-1 text-xs text-muted">Played early for the beta. The real one runs on its anniversary, and these scores stay with the preview.</p>}
          {!!s.shifted && <p className="mt-1 text-xs text-[#f5c542]">Its clock is moved {shiftText(s.shifted)} for testing.</p>}
          {g.player ? (
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <span>Signed in as <span className="text-fg">{g.player.name}</span></span>
              <button type="button" onClick={() => (signOut(), signedOut())} className={`underline underline-offset-2 hover:text-fg ${FOCUS}`}>Sign out</button>
              <button type="button" onClick={() => confirm("Delete your Grand Prix data? Your runs and places on every ranking go.") && void forgetMe().then(signedOut, () => alert("That didn’t work. Try again later."))}
                className={`underline underline-offset-2 hover:text-fg ${FOCUS}`}>Delete my data</button>
            </p>
          ) : (
            <div className="mt-2">
              <button type="button" onClick={() => void startSignIn()} className={`h-10 rounded-md bg-[#5865F2] px-4 text-sm font-medium text-white ${FOCUS}`}>Sign in with Discord</button>
              <p className="mt-1 text-xs text-muted">To play for the rankings. Your Discord display name shows on them.</p>
            </div>
          )}
          {g.waiting > 0 && <p className="mt-1 text-xs text-[#f5c542]">{g.waiting === 1 ? "1 run isn’t sent yet." : `${g.waiting} runs aren’t sent yet.`} They’ll go when you’re back online.</p>}
          {g.signInError && <p role="alert" className="mt-1 text-xs text-[#ff8a8a]">Signing in didn’t work ({g.signInError}). <button type="button" className="underline" onClick={clearSignInError}>OK</button></p>}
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
                {left !== null && <span className="shrink-0 text-xs text-muted">{say("残り回数", "Left")} <span className="tabular-nums text-fg">{left}</span></span>}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex gap-2 border-t border-line p-3">
        <button type="button" onClick={() => setRanks(true)} disabled={g.status === "next" || g.status === "notice"} className={`flex h-10 items-center gap-1.5 rounded-md bg-surface px-4 text-sm disabled:opacity-40 ${FOCUS}`}><Trophy size={15} aria-hidden /> {say("ランキング", "Ranking")}</button>
        <button type="button" onClick={() => onOpen(s.id)} className={`h-10 rounded-md bg-action-gradient px-4 text-sm font-medium text-white ${FOCUS}`}>{g.status === "open" ? "Its stages" : "Its stages (rehearsal)"}</button>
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
    <Sheet title={say("ライブグランプリ ランキング", "Live Grand Prix Ranking")} onClose={onClose}>
      <div className="sticky top-0 z-10 border-b border-line bg-ink px-4 py-3">
        <div role="group" aria-label="Ranking" className="flex flex-wrap gap-1.5">
          <button type="button" aria-pressed={board === "solo"} onClick={() => setBoard("solo")} className={chip(board === "solo")}>{say("個人ランキングスコア", "Ranking score")}</button>
          {s.series.map((x) => <button key={x.id} type="button" aria-pressed={board === String(x.id)} onClick={() => setBoard(String(x.id))} className={chip(board === String(x.id))}>{seriesName(x.name)}</button>)}
          <button type="button" aria-pressed={board === "event"} onClick={() => setBoard("event")} className={chip(board === "event")}>Whole Grand Prix</button>
        </div>
        {board !== "event" && (
          <div role="group" aria-label="Day" className="mt-2 flex gap-1.5">
            {days.map((d, i) => <button key={d} type="button" aria-pressed={day === d} onClick={() => setDay(d)} className={chip(day === d)}>{i === 0 ? (s.today ? say("当日", "Today") : "Last day") : say("前日", "The day before")}</button>)}
          </div>
        )}
      </div>
      <div className="px-4 py-2">
        {got === null ? <p role="status" className="py-8 text-center text-sm text-muted">Loading…</p>
          : got === "failed" ? <p className="py-8 text-center text-sm text-muted">The rankings didn’t load.</p>
            : !got.top.length ? <p className="py-8 text-center text-sm text-muted">{say("現在のランキング情報はありません。", "No rankings yet.")}</p> : (
              <>
                {g.player && (
                  <p className="mb-2 rounded-md bg-surface px-3 py-2 text-sm">{say("自分の順位", "Your rank")}: {got.me ? <><span className="tabular-nums">{ordinal(got.me.rank)}</span> · <span className="tabular-nums">{value(got.me.value)}</span></> : <span className="text-muted">{say("未挑戦", "Not played")}</span>}</p>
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
                {got.players > got.top.length && <p className="py-3 text-center text-xs text-muted">The top {got.top.length} of {got.players.toLocaleString("en-US")}</p>}
              </>
            )}
      </div>
    </Sheet>
  );
}

/** TPopupLiveGrandPrixStartConfirm: a counted run's start, with the plays it uses */
export function StartConfirm({ stage, left, plays, onYes, onClose }: { stage: string; left: number | null; plays: number; onYes: () => void; onClose: () => void }) {
  return (
    <Sheet title={say("ライブグランプリ挑戦確認", "Live Grand Prix")} onClose={onClose}
      foot={<div className="flex gap-2 p-3"><button type="button" onClick={onClose} className={`h-12 flex-1 rounded-md bg-surface text-sm ${FOCUS}`}>{say("キャンセル", "Cancel")}</button><button type="button" onClick={onYes} className={`h-12 flex-1 rounded-md bg-action-gradient text-sm font-medium text-white ${FOCUS}`}>Play</button></div>}>
      <div className="space-y-3 px-4 py-4 text-sm">
        <p className="whitespace-pre-line">{say("ライブグランプリのLIVEに挑戦します。\nよろしいですか？", "You're about to play a Live Grand Prix LIVE.\nAre you sure?")}</p>
        <p className="text-muted"><Words ja={stage} /></p>
        {left !== null && <p className="whitespace-pre-line">{say("今回の挑戦：\n", "This attempt:\n")}<span className="tabular-nums">{plays - left + 1} / {plays}</span></p>}
        <p className="text-[#ff8a8a]">{say("※リハーサルではありません", "*This isn't a rehearsal")}</p>
        <p className="text-xs text-muted">It can’t be started over, and leaving it uses the play.</p>
      </div>
    </Sheet>
  );
}

export { refresh };
