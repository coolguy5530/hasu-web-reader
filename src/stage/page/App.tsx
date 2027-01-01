import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, Play as PlayIcon, Plus, Search } from "lucide-react";
import { HomeLink } from "../../components/HomeLink";
import { useMedia } from "../../useMedia";
import { FOCUS } from "../../components/readerFocus";
import { CAST_NAMES_EN } from "../../live/memberColors";
import { FRIEND, type StageSet } from "../engine/data";
import { type Library, type Song, type StageGroup, type StageRef, buildSet, canPlay, deckProblem, hasDrCard, notOutYet } from "../library";
import { type BestDeck, type PlayOptions, bestDeck, bestLove, collectFrom, switches } from "../play";
import type { StageCast } from "../view/stage";
import { CardPicker } from "./CardPicker";
import { DeckPanel } from "./DeckPanel";
import { SetupWindow } from "./SetupWindow";
import { GradeChallenge } from "./GradeChallenge";
import { DreamDetail } from "./DreamDetail";
import { LiveView, showSubtitles, subtitlesOn } from "./LiveView";
import { type Lent, type NamedDeck, chooseDeck, chooseSupport, chosenDeck, decksFor, saveDecks, savedDecks, supportCard } from "./decks";
import { MODES, type Mode, loadChart, loadLibrary, loadStages } from "./load";
import { CardFace, SectionList, Sheet, Words, jacketUrl } from "./parts";
import { en, matches } from "../english";
import { runClosed, runFailed, runOpened } from "../telemetry";
import { type RunAsk, GpError, finishRun, noAnswer, rehearse, startRun } from "../gp/api";
import { GrandPrixBanner, StartConfirm, logoUrl } from "./GrandPrixPanel";
import { AreaMap, AreaTicket, DailyCard, DreamSeries, GradeTicket, GrandPrixCalendar, areaStars, dreamCard } from "./GameLists";
import { GameLock, GameStars, ModeBanner, ModeMenu, bannerOf, modeColour } from "./ModeMenu";
import { isLive, keepRun, playsLeft, refresh, startSignIn, useGrandPrix } from "./grandPrix";

/** what's open, kept in the address so a link or a reload comes back to it */
/** `mode` null: the mode menu */
interface Place { mode: Mode | null; group: number; stage: number; song: number }
function read(): Place {
  const q = new URLSearchParams(location.search);
  const n = (k: string) => Number(q.get(k)) || 0;
  const mode = MODES.find((m) => m.id === q.get("mode"))?.id ?? null;
  return { mode, group: n("group"), stage: n("stage"), song: n("song") };
}
const address = (p: Place) => {
  const url = new URL(location.href);
  for (const [k, v] of Object.entries(p)) if (v) url.searchParams.set(k, String(v)); else url.searchParams.delete(k);
  return url;
};

export function App() {
  const [data, setData] = useState<{ lib: Library; lent: Lent[] } | null>(null);
  const [failed, setFailed] = useState(0);
  const [error, setError] = useState(false);
  /** the first of the lists' failures, told once a try (the cards and the stages often fail together) */
  const firstError = useRef<unknown>(null);
  const [at, setAt] = useState(read);
  const [groups, setGroups] = useState<StageGroup[] | null>(null);
  const [live, setLive] = useState<Opened | null>(null);
  /** what the Grand Prix service said of the run just played, if it went wrong */
  const [note, setNote] = useState<Note | null>(null);

  useEffect(() => {
    setError(false);
    loadLibrary().then(setData, (e) => (console.error(e), (firstError.current ??= e), setError(true)));
  }, [failed]);
  useEffect(() => {
    let gone = false;
    setGroups(null);
    if (!at.mode) return;
    loadStages(at.mode).then((g) => !gone && setGroups(g), (e) => (console.error(e), (firstError.current ??= e), !gone && setError(true)));
    return () => {
      gone = true;
    };
  }, [at.mode, failed]);
  useEffect(() => {
    if (!error) return;
    runFailed("stages", firstError.current, { mode: read().mode ?? "menu" });
    firstError.current = null;
  }, [error]);
  // Back closes the live, then the stage
  useEffect(() => {
    const pop = () => {
      setLive(null);
      setAt(read());
    };
    addEventListener("popstate", pop);
    return () => removeEventListener("popstate", pop);
  }, []);
  const go = useCallback((p: Place, push: false | "stage" | "mode" = false) => {
    history[push ? "pushState" : "replaceState"](push ? { [push]: 1 } : history.state, "", address(p));
    setAt(p);
  }, []);

  const group = groups?.find((g) => g.id === at.group) ?? null;
  const stage = group?.stages.find((s) => s.id === at.stage) ?? null;
  const leaveStage = () => (history.state?.stage ? history.back() : go({ ...at, stage: 0, song: 0 }));
  const leaveMode = () => (history.state?.mode ? history.back() : go({ mode: null, group: 0, stage: 0, song: 0 }));
  // a wide screen shows the list beside the open set's stages (Stages, md:grid-cols-2), so back leaves the mode; a phone shows one
  // at a time, so back goes to the list first
  const besideList = useMedia("(min-width: 768px)");
  const toList = !stage && !!at.group && !besideList;

  if (live) return (
    <>
      <LiveView lib={data!.lib} set={live.set} cast={live.cast} result={live.result} seed={live.seed} counted={live.counted} onLeave={() => (setNote(null), history.back())} />
      {note && <p role={note.calm ? "status" : "alert"} className={`fixed inset-x-0 top-0 z-[70] mx-auto max-w-md px-4 py-2 text-center text-sm text-white ${note.calm ? "bg-black/75" : "bg-[#5a1f1f]"}`}>{note.text}</p>}
    </>
  );
  return (
    <div className="min-h-dvh bg-ink text-fg">
      <header className="sticky top-0 z-20 border-b border-line bg-ink">
        <div className="mx-auto flex max-w-5xl items-center gap-1 px-2 py-1">
          {stage || at.mode ? (
            <button type="button" onClick={stage ? leaveStage : toList ? () => go({ ...at, group: 0 }) : leaveMode} aria-label={stage ? "Back to the stages" : toList ? "Back to the list" : "Back to the modes"} className={`flex h-11 w-11 items-center justify-center rounded-md text-muted hover:text-fg ${FOCUS}`}><ChevronLeft size={20} aria-hidden /></button>
          ) : <HomeLink size={18} className={`h-11 w-11 rounded-md text-muted hover:text-fg ${FOCUS}`} />}
          <h1 className="min-w-0 truncate text-base font-medium">{stage && group ? <Words ja={stage.name} /> : at.mode ? MODES.find((m) => m.id === at.mode)!.label : "School Idol Stage"}</h1>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 pb-24 pt-4">
        {error ? (
          <div className="py-16 text-center">
            <p className="text-sm text-muted">The stages didn’t load.</p>
            <button type="button" onClick={() => setFailed(failed + 1)} className={`mt-3 h-11 rounded-md bg-surface px-5 text-sm ${FOCUS}`}>Try again</button>
          </div>
        ) : !at.mode ? <ModeMenu onMode={(mode) => go({ mode, group: 0, stage: 0, song: 0 }, "mode")} />
          : !data || !groups ? <p role="status" className="py-16 text-center text-sm text-muted">Loading…</p>
          : stage && group ? (
            <Setup key={`${stage.id}`} {...data} mode={at.mode} group={group} stage={stage} song={at.song} onSong={(song) => go({ ...at, song })} onNote={setNote}
              onPlay={(l) => {
                history.pushState({ live: 1 }, "", location.href);
                setLive(l);
              }} />
          ) : <Stages lib={data.lib} mode={at.mode} groups={groups} group={group}
            onGroup={(g) => go({ ...at, group: g, stage: 0, song: 0 })} onStage={(g, s) => go({ ...at, group: g, stage: s, song: 0 }, "stage")} />}
      </main>
    </div>
  );
}

/** a message over the page: an error, or `calm` news (a run kept to upload later) */
interface Note { text: string; calm?: boolean }
/** a live as it's opened: a counted Live Grand Prix run's with the service's seed */
interface Opened { set: StageSet; cast: StageCast; result: PlayOptions["result"]; seed?: number; counted?: boolean }

const terms: Record<number, string> = { 103: "103rd", 104: "104th", 105: "105th" };
/** a Live Grand Prix's days, as the game counted them: masterdata's times are UTC and a day runs from 04:00 JST (docs/grand-prix.md,
 *  R8), so an end at 03:59 belongs to the day before */
const gpDays = ([from, to]: [string, string]) => {
  const at = (s: string) => new Date(Date.parse(`${s.replace(" ", "T")}Z`) - 4 * 3600_000);
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", day: "numeric", month: "short", year: "numeric" });
  return f.formatRange(at(from), at(to));
};
/** GrandPrixReleaseCondition: a Grand Prix stage opens once the one before it is cleared: in this browser, or for a signed-in player of
 *  the Grand Prix on now, by the runs the service saw (`clears`) */
const opener = (group: StageGroup, s: StageRef, clears?: number[]) => {
  const before = s.after ? group.stages.find((x) => x.id === s.after) : undefined;
  if (!before) return null;
  return (clears ? !clears.includes(before.id) : bestLove(before.id) < BigInt(before.scores[0])) ? before : null;
};
/** virtual_love_live_select_difficulty_locl_text_live_grandprix, the client's words */
const LOCKED = "ライブグランプリのステージ\n「{0}」を\nクリアすると解放されます";
/** grandprix_description_dr_card_disable, the client's words */
const NO_DR = "レアリティがDRのカードは\n\u3000ライブグランプリでは編成できません。";
const lockedText = (shut: StageRef) => en(LOCKED).replace("{0}", en(shut.name)).replaceAll("\n", " ");
/** MusicsRecord.MusicType, a song's appeal type (GameDefine.eAppealType) */
const SONG_TYPES: Record<number, string> = { 1: "Smile", 2: "Pure", 3: "Cool" };
/** what a stage's songs are, when it names none (GameDefine.eQuestMusicsType) */
const songRule = ([kind, value]: [number, number]) =>
  kind === 3 ? `Any song with ${CAST_NAMES_EN[value]} in the center`
    : kind === 4 ? `Any ${SONG_TYPES[value] ?? ""} song`
      : kind === 6 ? `Any ${SONG_TYPES[value % 10] ?? ""} song of the ${terms[Math.floor(value / 10)] ?? ""} term` : "Any song";
const line = `flex w-full items-center gap-3 border-b border-line py-3 text-left hover:bg-surface/60 ${FOCUS}`;

/** The modes, and the stages of the open one */
function Stages({ lib, mode, groups, group, onGroup, onStage }: {
  lib: Library; mode: Mode; groups: StageGroup[]; group: StageGroup | null;
  onGroup: (id: number) => void; onStage: (group: number, stage: number) => void;
}) {
  const colour = modeColour(mode);
  const [q, setQ] = useState("");
  /** Dream Live's member popup (TPopupDreamLiveDetail), open over the series page for the card tapped */
  const [dream, setDream] = useState(0);
  const dreamGroup = dream ? groups.find((g) => g.id === dream) : undefined;
  const dreamCleared = dreamGroup ? dreamGroup.stages.filter((st) => bestLove(st.id) >= BigInt(st.scores[0])).length : 0;
  const songs = useMemo(() => new Map(lib.songs.map((s) => [s.id, s])), [lib]);
  const gp = useGrandPrix();
  // (the service's clears where it said them; this browser's bests if it didn't answer)
  const clears = group && isLive(gp, group.grandPrix?.id) && gp.player ? gp.mine?.clears : undefined;
  const words = q.trim().toLowerCase();
  const list = groups.filter((g) => !words || matches(g.name, words) || (!!g.chara && (CAST_NAMES_EN[g.chara] ?? "").toLowerCase().includes(words)));
  const byTerm = (ts: number[]) => ts.map((t): [string, StageGroup[]] => [terms[t] ? `${terms[t]} term` : "After the 105th term", list.filter((g) => g.term === t)]);
  const sections: [string, StageGroup[]][] = mode === "standard" ? byTerm([105, 104, 103])
    : mode === "grandprix" ? byTerm([...new Set(list.map((g) => g.term!))].sort((a, b) => b - a)) : [["", list]];
  const stageRows = group && <StageList lib={lib} mode={mode} group={group} clears={clears} songs={songs} onStage={onStage} />;
  return (
    <>
      <div className={`max-w-[22rem] ${group ? "hidden md:block" : ""}`}><ModeBanner banner={bannerOf(mode).banner} label={bannerOf(mode).label} /></div>
      {mode === "grandprix" && <div className={group ? "hidden md:block" : ""}><GrandPrixBanner g={gp} onOpen={onGroup} /></div>}
      {/* side by side from md (768 px): App's back button leaves the mode from there (besideList), so change both together */}
      <div className="mt-4 grid gap-x-8 md:grid-cols-2">
        <div className={group ? "hidden md:block" : ""}>
          {mode === "learning" && (
            <label className="relative mb-2 block">
              <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Song title" aria-label="Search songs"
                className={`h-11 w-full rounded-md border border-line bg-surface pl-9 pr-3 font-jp text-sm placeholder:text-muted ${FOCUS}`} />
            </label>
          )}
          {mode === "dream" ? (
            <DreamSeries groups={list} group={group} best={bestLove} onGroup={(id) => (onGroup(id), setDream(id))} fallback={<GroupRows groups={list} group={group} songs={songs} gp={gp} onGroup={onGroup} />} />
          ) : mode === "grandprix" ? (
            <GrandPrixCalendar groups={list} group={group} terms={terms} onGroup={onGroup}
              badge={(g) => (gp.season?.id === g.id ? (gp.status === "open" ? "Live now" : gp.status === "results" ? "Results" : "Up next") : null)} />
          ) : sections.map(([title, gs]) => gs.length > 0 && (
            <section key={title}>
              {title && <h2 className="flex items-center gap-2 pb-1 pt-4 text-sm font-medium text-muted"><span aria-hidden className="h-3.5 w-1 rounded-full" style={{ background: colour }} />{title}</h2>}
              {mode === "standard" ? (
                <div className="grid gap-2.5 pt-1 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2">
                  {gs.map((g) => <AreaTicket key={g.id} group={g} chosen={group?.id === g.id} got={areaStars(g, bestLove)} of={g.stages.length * 3} onClick={() => onGroup(g.id)} />)}
                </div>
              ) : mode === "daily" ? (
                <div className="space-y-2.5 pt-1">{gs.map((g) => <DailyCard key={g.id} group={g} chosen={group?.id === g.id} onClick={() => onGroup(g.id)} />)}</div>
              ) : mode === "learning" ? (
                <ul className="grid grid-cols-3 gap-x-2.5 gap-y-3 pt-1 sm:grid-cols-4 md:grid-cols-3 lg:grid-cols-4">
                  {gs.map((g) => {
                    const song = songs.get(g.song!);
                    return (
                      <li key={g.id}>
                        <button type="button" onClick={() => onGroup(g.id)} aria-current={group?.id === g.id || undefined} className={`block w-full text-left ${FOCUS} rounded-md`}>
                          {song && <img src={jacketUrl(song)} alt="" loading="lazy" className={`aspect-square w-full rounded-md object-cover ${group?.id === g.id ? "outline outline-2 outline-offset-2 outline-action" : ""}`} />}
                          <Words ja={g.name} className="mt-1 line-clamp-2 block text-xs leading-snug" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : mode === "grade" ? (
                <GradeSeasons groups={gs} group={group} colour={colour} onGroup={onGroup} />
              ) : <GroupRows groups={gs} group={group} songs={songs} gp={gp} onGroup={onGroup} />}
            </section>
          ))}
          {!list.length && <p className="py-6 text-sm text-muted">No song matches.</p>}
        </div>
        <div className={group ? "" : "hidden md:block"}>
          {group ? (
            <>
              {mode === "standard" ? <AreaMap group={group} title={<Words ja={group.name} />} best={bestLove} onStage={(id) => onStage(group.id, id)} fallback={stageRows} />
                : mode === "challenge" ? <GradeChallenge group={group} songs={songs} best={bestLove} onStage={(id) => onStage(group.id, id)} /> : (
                <>
                  <h2 className="flex items-center gap-2 pb-1 text-base font-medium"><span aria-hidden className="h-4 w-1 rounded-full" style={{ background: colour }} /><Words ja={group.name} /></h2>
                  {mode === "dream" && <img src={dreamCard(group, bestLove)} alt="" className="my-2 block aspect-[510/331] w-full max-w-[22rem] select-none" draggable={false} />}
                  {stageRows}
                </>
              )}
            </>
          ) : <p className="py-10 text-center text-sm text-muted">Pick {mode === "learning" ? "a song" : mode === "standard" ? "an area" : mode === "grandprix" ? "a Grand Prix" : mode === "dream" ? "a card" : "a set"} to see its stages.</p>}
        </div>
      </div>
      {dreamGroup && (
        <DreamDetail lib={lib} group={dreamGroup} limitBreaks={dreamCleared ? Math.min(dreamCleared - 1, 4) : null} onClose={() => setDream(0)}
          onQuest={() => {
            // the quest: the member's next stage to clear, or the last once they all are
            const next = dreamGroup.stages.find((st) => bestLove(st.id) < BigInt(st.scores[0])) ?? dreamGroup.stages[dreamGroup.stages.length - 1];
            setDream(0);
            onStage(dreamGroup.id, next.id);
          }} />
      )}
    </>
  );
}

/** The plain list of groups: Grand Prix logos or songs' jackets, with what they are */
function GroupRows({ groups, group, songs, gp, onGroup }: {
  groups: StageGroup[]; group: StageGroup | null; songs: Map<number, Song>; gp: ReturnType<typeof useGrandPrix>; onGroup: (id: number) => void;
}) {
  return (
    <ul>
      {groups.map((g) => {
        const song = g.song ? songs.get(g.song) : undefined;
        return (
          <li key={g.id}>
            <button type="button" onClick={() => onGroup(g.id)} aria-current={group?.id === g.id || undefined} className={`${line} ${group?.id === g.id ? "text-action" : ""}`}>
              {g.grandPrix ? <img src={logoUrl(g.id)} alt="" width={96} height={39} loading="lazy" className="h-[39px] w-24 shrink-0 object-contain" />
                : song && <img src={jacketUrl(song)} alt="" width={44} height={44} loading="lazy" className="h-11 w-11 shrink-0 rounded object-cover" />}
              <span className="min-w-0 flex-1">
                <Words ja={g.name} className="block truncate text-sm" />
                <span className="block text-xs text-muted">{song ? `${CAST_NAMES_EN[song.center] ?? ""} center, ${terms[song.term] ?? "special"} deck`
                  : g.grandPrix ? `${gpDays(g.grandPrix.times)}, ${g.stages.length} stages${gp.season?.id === g.id ? (gp.status === "open" ? " · Live now" : " · Up next") : ""}` : `${g.stages.length} stages`}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The plain list of a group's stages: Grand Prix stages with their level and lock, songs' jackets, the game's stars */
function StageList({ lib, mode, group, clears, songs, onStage }: {
  lib: Library; mode: Mode; group: StageGroup; clears: number[] | undefined; songs: Map<number, Song>; onStage: (group: number, stage: number) => void;
}) {
  return (
              <ul>
                {group.stages.map((s, i) => {
                  const song = s.songs[0] === 2 ? songs.get(s.songs[1]) : undefined;
                  const best = bestLove(s.id);
                  const shut = opener(group, s, clears);
                  return (
                    <li key={s.id}>
                      <button type="button" onClick={() => onStage(group.id, s.id)} disabled={!!shut} title={shut ? lockedText(shut) : undefined}
                        className={`${line} disabled:cursor-not-allowed disabled:opacity-50`}>
                        {song && mode !== "learning" && <img src={jacketUrl(song)} alt="" width={44} height={44} loading="lazy" className="h-11 w-11 shrink-0 rounded object-cover" />}
                        <span className="min-w-0 flex-1">
                          {mode === "learning" ? <span className="block truncate text-sm">Lv. {i + 1}</span> : <Words ja={s.name} className="block truncate text-sm" />}
                          {mode === "learning" || song ? <Words ja={mode === "learning" ? lib.sections.lives[s.live].place : song!.title} className="block truncate text-xs text-muted" />
                            : <span className="block truncate text-xs text-muted">{songRule(s.songs)}</span>}
                          {group.grandPrix && s.level !== undefined && <span className="block text-xs text-muted">{shut ? lockedText(shut) : `Lv. ${s.level}`}</span>}
                        </span>
                        {shut ? <GameLock /> : <GameStars scores={s.scores} love={best} />}
                      </button>
                    </li>
                  );
                })}
              </ul>
  );
}

/** Grade Live's ranks, by term and season under the season's ticket (a group's id: term, season 1–4, rank) */
function GradeSeasons({ groups, group, colour, onGroup }: { groups: StageGroup[]; group: StageGroup | null; colour: string; onGroup: (id: number) => void }) {
  const seasons = [...new Set(groups.map((g) => Math.floor(g.id / 10)))];
  return (
    <>
      {seasons.map((ts) => (
        <div key={ts} className="pt-3">
          <GradeTicket season={ts % 10} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {groups.filter((g) => Math.floor(g.id / 10) === ts).map((g) => (
              <button key={g.id} type="button" onClick={() => onGroup(g.id)} aria-current={group?.id === g.id || undefined}
                className={`flex h-10 min-w-[5.5rem] items-center justify-center rounded-md px-3 text-xs font-medium ${FOCUS} ${group?.id === g.id ? "text-white" : "bg-surface text-fg hover:bg-surface/70"}`}
                style={group?.id === g.id ? { background: colour } : undefined}>Rank {g.id % 10}</button>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex gap-3 py-1 text-sm"><dt className="w-24 shrink-0 text-muted">{label}</dt><dd className="min-w-0 flex-1">{children}</dd></div>;
}

/** One stage: its song, what its sections do, the deck, and the button that starts it */
/** learning_live_stage_level_1..8, the client's own words: what follows a Learning stage's name, by its QuestRank. Every song's eight
 *  stages have QuestRank 1..8 in id order (MusicLearningQuestStages, 2026-12-25), which is their order here */
const LEARNING_RANKS = ["I.", "II.", "III.", "IV.", "EX I.", "EX II.", "EX III.", "EX IV."];

/** the setup's look: the game's LIVE準備 window (the default) or the page's own layout, kept on this device (the user's ask, 2026-12-31) */
const LOOK = "idol-stage:setup-look";
function gameLook(): boolean {
  try {
    return localStorage.getItem(LOOK) !== "site";
  } catch {
    return true;
  }
}
function setGameLook(on: boolean): void {
  try {
    if (on) localStorage.removeItem(LOOK);
    else localStorage.setItem(LOOK, "site");
  } catch {
    // (storage off: the look holds for this visit)
  }
}

function Setup({ lib, lent, mode, group, stage, song: asked, onSong, onPlay, onNote }: {
  lib: Library; lent: Lent[]; mode: Mode; group: StageGroup; stage: StageRef; song: number; onSong: (id: number) => void;
  onPlay: (l: Opened) => void; onNote: (note: Note | null) => void;
}) {
  const allowed = useMemo(() => lib.songs.filter((s) => canPlay(stage, s, group.grandPrix?.times[0])), [lib, stage, group]);
  const song = allowed.find((s) => s.id === asked) ?? allowed[0];
  const [saved, setSaved] = useState(savedDecks);
  const [, redraw] = useState(0);
  const [picking, setPicking] = useState(false);
  /** the window's sheets: 詳細・ヒント, the settings, and the friend card's page before the live */
  const [sheet, setSheet] = useState<"hint" | "settings" | "friend" | null>(null);
  const [lending, setLending] = useState(false);
  const [starting, setStarting] = useState<"" | "busy" | "failed">("");
  // another deck's cards on their way: the one on show isn't the one picked
  const [deckComing, setDeckComing] = useState(false);
  const decks = useMemo(() => decksFor(lib, lent, saved, song.term), [lib, lent, saved, song.term]);
  const mine = decks.find((d) => d.id === chosenDeck(song.term)) ?? decks[0];
  // the BEST LOVE時 tab: the deck of this stage's best LOVE here (bestDeck), shown and played as a lent deck is (a change makes a copy)
  const [tab, setTab] = useState<"mine" | "best">("mine");
  // the game's LIVE準備 window, or the page's own setup (the settings' switch, kept on this device)
  const [game, setGame] = useState(gameLook);
  const switched = useRef(false);
  const switchLook = (on: boolean) => {
    setGameLook(on);
    setGame(on);
    setTab("mine");
    setSheet(null);
    switched.current = true;
  };
  // the other look in, focus goes where the switch is there: the window's settings button, the page's own switch
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    requestAnimationFrame(() => (document.querySelector<HTMLElement>(game ? "main button[aria-label='Settings']" : "main input[data-look]"))?.focus());
  }, [game]);
  // (one object while it's the same deck: DeckPanel drops a deck that's coming when the one on show changes)
  const bestRaw = JSON.stringify(bestDeck(stage.id) ?? null);
  const bestNamed = useMemo((): NamedDeck | null => {
    const b = JSON.parse(bestRaw) as BestDeck | null;
    return b && b.term === song.term ? { id: `best-${stage.id}`, name: en("BEST LOVE時"), term: b.term, ace: b.ace, slots: b.slots, lent: true } : null;
  }, [bestRaw, stage.id, song.term]);
  const deck = game && tab === "best" && bestNamed ? bestNamed : mine;
  const support = supportCard();
  const lentCard = support ? lib.cards.cards.find((c) => c.id === support) : undefined;
  // the Grand Prix the service runs now: counted runs for the rankings, and rehearsals it sees for the stages they open
  const gp = useGrandPrix();
  const ranked = isLive(gp, group.grandPrix?.id);
  const series = ranked ? gp.season!.series.find((x) => group.grandPrix!.series.find((y) => y.id === x.id)?.stages.some((y) => y.id === stage.id)) : undefined;
  const left = series ? playsLeft(gp, series) : null;
  const [confirming, setConfirming] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  // a Live Grand Prix: no DR card, and a stage opens once the one before it is cleared (a link can lead past the list's lock)
  const shut = group.grandPrix ? opener(group, stage, ranked && gp.player ? gp.mine?.clears : undefined) : null;
  // and only the cards the game had when it ran (#686): a copy of the deck without the others keeps the deck itself as it is
  const notOut = useMemo(() => (group.grandPrix ? notOutYet(lib, deck, support, group.grandPrix.times[0]) : []), [lib, deck, support, group]);
  const wrong = deckProblem(lib, deck) ?? (group.grandPrix && hasDrCard(lib, deck, support) ? "dr" : null) ?? (notOut.length ? "later" : null)
    ?? (shut ? "locked" : null);
  const live = lib.sections.lives[stage.live];
  const best = bestLove(stage.id);

  const keep = (next: NamedDeck[], id: string) => {
    chooseDeck(song.term, id);
    saveDecks(next);
    setSaved(next);
    redraw((n) => n + 1);
  };
  const copyWithout = () => {
    const out = new Set(notOut.map((c) => c.id));
    if (out.has(support)) chooseSupport(0);
    // only the lent card: nothing of the deck to copy
    if (!deck.slots.some((sl) => sl.slice(1).some((id) => out.has(id)))) return redraw((n) => n + 1);
    const slots = deck.slots.map(([chara, ...ids]) => [chara, ...ids.map((id) => (out.has(id) ? 0 : id))] as typeof deck.slots[number]);
    const copy: NamedDeck = { ...deck, id: `mine-${Date.now().toString(36)}`, name: `${deck.name} (Grand Prix)`, lent: false, slots, ace: out.has(deck.ace) ? 0 : deck.ace };
    keep([...saved, copy], copy.id);
    setTab("mine");
  };
  // the song's chart for the window's mood graph (cached: the live takes the same one); none drawn if it doesn't come
  const [songChart, setSongChart] = useState<{ song: number; keys: StageSet["chart"] } | null>(null);
  useEffect(() => {
    let current = true;
    let timer = 0;
    // (a failed load isn't cached: tried again a few times, further apart each time)
    const get = (tries: number) => loadChart(song.id).then((keys) => current && setSongChart({ song: song.id, keys }),
      () => current && tries < 3 && (timer = window.setTimeout(() => get(tries + 1), 2000 * 2 ** tries)));
    void get(0);
    return () => ((current = false), clearTimeout(timer));
  }, [song.id]);
  // gone back, or on to another stage, before its chart came
  const here = useRef<object | null>(null);
  useEffect(() => {
    here.current = {};
    return () => void (here.current = null);
  }, [stage.id, song.id]);
  const play = async (counted = false) => {
    const from = here.current;
    setStarting("busy");
    setRefused(null);
    runOpened({
      mode, stage: stage.id, song: song.id, deck: deck.slots.flatMap((s) => s.slice(1)), ace: deck.ace, support, lent: deck.lent,
      songS: Math.round(song.playTime / 1000),
    });
    let chart;
    try {
      chart = await loadChart(song.id);
    } catch (e) {
      console.error(e);
      // (gone back, or on to another song, before it failed: the run was left, not failed)
      if (!from || here.current !== from) return runClosed(), setStarting("");
      runFailed("chart", e);
      return setStarting("failed");
    }
    if (!from || here.current !== from) return runClosed(), setStarting("");
    try {
      const set = buildSet(lib, song, stage, chart, deck, group, support);
      const models = [song.center, ...song.singers].map((c) => {
        const main = set.deck.find((d) => d.chara === c)?.main as { spine?: number } | null | undefined;
        return main?.spine ? `${String(c).padStart(4, "0")}_${String(main.spine).padStart(3, "0")}` : null;
      });
      // the result names the stage alone, a Learning stage with its rank (QuestLiveResultSceneController
      // .<PrepareChangeSceneAsync>d__31::MoveNext: stageName from the stage's record; in English a space before the rank)
      const rank = mode === "learning" ? LEARNING_RANKS[group.stages.indexOf(stage)] : undefined;
      // which of LiveResultView's setups: Initialize for the standard and daily stages, each other mode its own
      const kind = mode === "daily" ? "standard" : mode;
      // a Grand Prix stage: a rehearsal, or a counted run of the one on now, whose record the service replays (docs/grand-prix.md)
      const ask: RunAsk | null = ranked && gp.player ? { season: gp.season!.key, stage: stage.id, song: song.id, deck: { term: deck.term, ace: deck.ace, slots: deck.slots }, support } : null;
      let run: { run: string; seed: number } | undefined;
      if (counted && ask) {
        try {
          run = await startRun(ask);
        } catch (e) {
          if (!from || here.current !== from) return runClosed(), setStarting("");
          setRefused(e instanceof GpError ? e.message : "Couldn’t reach the Grand Prix. Try again.");
          return runClosed(), setStarting("");
        }
        // (its play is used now: the live opens, though the page was left meanwhile)
        void refresh();
      }
      const submit = ask ? async (log: Parameters<typeof rehearse>[1], love: bigint) => {
        try {
          const r = run ? await finishRun(ask.season, run.run, log, love) : await rehearse(ask, log);
          void refresh();
          return { rows: r.rows, pt: BigInt(r.pt), best: BigInt(r.best) };
        } catch (e) {
          // no answer: kept and sent once there's a connection again (#672); a refusal is said
          if (noAnswer(e)) {
            keepRun(run ? "finish" : "rehearsal", run ? { season: ask.season, run: run.run, log, love: String(love) } : { ...ask, log });
            onNote({ text: "You’re offline. This run will upload when you’re back online.", calm: true });
          } else onNote({ text: `${run ? "Not ranked" : "Not counted"}. ${e instanceof Error ? e.message : String(e)}` });
          return null;
        }
      } : undefined;
      const grandPrix = group.grandPrix && stage.clear ? { bonuses: group.grandPrix, clear: stage.clear, rehearsal: !run, submit } : undefined;
      onNote(null);
      onPlay({ set, cast: { music: song.id, background: live.bg, models }, seed: run?.seed, counted: !!run, result: {
        stage: rank ? `${en(stage.name)} ${rank}` : en(stage.name), kind, season: mode === "challenge" ? group.stages.map((s) => s.id) : undefined, grandPrix,
        deck: { term: deck.term, slots: deck.slots, ace: deck.ace },
      } });
      setStarting("");
    } catch (e) {
      console.error(e);
      runFailed("set", e);
      setStarting("failed");
    }
  };
  // the stage's section icons in the order they play (GetSectionEffectList 0x4030030: the fever's in the song's fever section)
  const icons = stage.sections.map((_, i, all) => lib.sections.sections[all[i === song.fever - 1 ? 0 : i < song.fever - 1 ? i + 1 : i]]?.icon ?? 0);
  // the window's LIVE開始 opens the friend card's page, where a rehearsal stays open once the day's counted plays are used
  const blocked = !!wrong || starting === "busy" || deckComing;
  const facts = (
    <>
      <dl className="mt-4">
        <Fact label="Stage"><Words ja={live.place} /></Fact>
        <Fact label={stage.scores.length > 1 ? "Targets" : "Target"}><span className="tabular-nums">{stage.scores.map((s) => s.toLocaleString("en-US")).join(" / ")}</span></Fact>
        {best > 0n && <Fact label="Your best"><span className="tabular-nums">{best.toLocaleString("en-US")} LOVE</span></Fact>}
        {live.text && <Fact label="Stage skill"><Words ja={live.text} className="whitespace-pre-line" /></Fact>}
        {group.skills && group.skills.length > 0 && <Fact label="Grade skills">{group.skills.map((id, i) => <span key={id}>{i > 0 && ", "}<Words ja={lib.sections.gradeSkills[id]?.name ?? ""} /></span>)}</Fact>}
      </dl>
      <h2 className="mt-4 text-sm font-medium text-muted">Sections</h2>
      <SectionList texts={stage.sections.map((i) => lib.sections.sections[i].text)} fever={song.fever} />
    </>
  );
  const settings = (
    <>
      <label className="flex items-center gap-3 text-sm">
        <span className="min-w-0 flex-1">Setup as the game’s screen</span>
        <input type="checkbox" checked={game} onChange={(e) => switchLook(e.target.checked)} data-look className={`game-check h-4 w-4 rounded ${FOCUS}`} />
      </label>
      <label className="mt-3 flex items-center gap-3 text-sm">
        <span className="min-w-0 flex-1">Auto-collect hearts at</span>
        <select defaultValue={switches().collectAt} onChange={(e) => collectFrom(Number(e.target.value))} className={`h-11 rounded-md border border-line bg-surface px-3 text-sm tabular-nums ${FOCUS}`}>
          {[50, 60, 70, 80, 90, 100].map((v) => <option key={v} value={v}>{v} hearts</option>)}
        </select>
      </label>
      <label className="mt-3 flex items-center gap-3 text-sm">
        <span className="min-w-0 flex-1">Show subtitles</span>
        <input type="checkbox" defaultChecked={subtitlesOn()} onChange={(e) => showSubtitles(e.target.checked)} className={`game-check h-4 w-4 rounded ${FOCUS}`} />
      </label>
      <p className="mt-1 text-xs text-muted">
        The cards’ lines, in the card pages’ words: Japanese from{" "}
        <a href="https://irodori-drop.com/others/lovelive/hasunosora/linklikecard-portal/" target="_blank" rel="noreferrer" className="text-action underline underline-offset-2">Irodori</a> and{" "}
        <a href="https://wikiwiki.jp/llll_wiki/" target="_blank" rel="noreferrer" className="text-action underline underline-offset-2">Link! Like! Love Live! Wiki*</a>, English from{" "}
        <a href="https://ginkle.top/" target="_blank" rel="noreferrer" className="text-action underline underline-offset-2">LLLL Voices</a> or AI.
      </p>
    </>
  );
  const status = (
    <>
      <p role="status" className={`min-w-0 flex-1 whitespace-pre-line text-xs text-muted ${wrong === "later" ? "basis-full" : ""}`}>{starting === "failed" ? "The live didn’t load. Try again." : wrong === "dr" ? en(NO_DR)
        : wrong === "later" ? <>Not in the game yet when this ran: {notOut.slice(0, 3).map((c, i) => <span key={c.id}>{i > 0 && ", "}<Words ja={c.name} />{CAST_NAMES_EN[c.chara] ? ` (${CAST_NAMES_EN[c.chara]})` : ""}</span>)}{notOut.length > 3 && ` and ${notOut.length - 3} more`}</>
        : wrong === "locked" && shut ? lockedText(shut) : wrong ? "Each member needs a main card."
        : refused ? refused : ranked && left === 0 ? "No plays left today. You can still rehearse." : ranked && !gp.player ? "Sign in to play ranked." : ""}</p>
      {wrong === "later" && (
        <button type="button" onClick={copyWithout} className={`flex h-12 flex-1 items-center justify-center rounded-md bg-surface px-4 text-sm ${FOCUS}`}>Copy without them</button>
      )}
    </>
  );
  /** Rehearsal (a Live Grand Prix on now), and Sign in or the live's start (`wide`: it takes the row's room) */
  const start = (label: ReactNode, wide: boolean, close = () => {}) => (
    <>
      {ranked && wrong !== "later" && (
        <button type="button" disabled={blocked} onClick={() => (close(), void play(false))}
          className={`flex h-12 items-center justify-center rounded-md bg-surface px-4 text-sm disabled:opacity-40 ${FOCUS}`}>Rehearsal</button>
      )}
      {ranked && !gp.player ? (
        <button type="button" onClick={() => void startSignIn()} className={`flex h-12 items-center justify-center rounded-md bg-[#5865F2] px-4 text-sm font-medium text-white ${wide ? "flex-1" : ""} ${FOCUS}`}>Sign in</button>
      ) : (
        <button type="button" disabled={blocked || (ranked && left === 0)} onClick={() => (close(), ranked ? setConfirming(true) : void play())}
          className={`flex h-12 items-center justify-center gap-2 rounded-md bg-action-gradient px-8 text-sm font-medium text-white disabled:opacity-40 ${wide ? "flex-1" : ""} ${FOCUS}`}>
          <PlayIcon size={16} aria-hidden /> {label}
        </button>
      )}
    </>
  );
  /** the card a friend lends: the window asks on its own page after LIVE開始, the page's look under the deck */
  const supportRow = (
    <div className="flex items-center gap-3">
      <button type="button" onClick={() => setLending(true)} aria-label={`Support card: ${lentCard ? en(lentCard.name) : "none"}`} className={`block w-[84px] shrink-0 rounded-md ${FOCUS}`}>
        {lentCard ? <CardFace card={lentCard} lib={lib} />
          : <span className="flex aspect-[168/228] items-center justify-center rounded-md border border-dashed border-line text-muted"><Plus size={16} aria-hidden /></span>}
      </button>
      <div className="min-w-0 flex-1 text-xs text-muted">
        <p className="truncate text-sm text-fg">{lentCard ? <><Words ja={lentCard.name} /> ({CAST_NAMES_EN[lentCard.chara]})</> : "None"}</p>
        <p>One more card for the deck, from any member</p>
        {lentCard && <button type="button" onClick={() => (chooseSupport(0), redraw((v) => v + 1))} className={`mt-2 h-9 rounded-md bg-surface px-3 text-xs ${FOCUS}`}>Don’t use one</button>}
      </div>
    </div>
  );
  const panel = {
    lib, term: song.term, from: group.grandPrix?.times[0], saved: decks.filter((d) => !d.lent).length, deck, onLoading: setDeckComing,
    onChoose: (id: string) => (chooseDeck(song.term, id), redraw((v) => v + 1)),
    onSave: (d: NamedDeck) => (keep(saved.some((x) => x.id === d.id) ? saved.map((x) => (x.id === d.id ? d : x)) : [...saved, d], d.id), setTab("mine")),
    onDelete: (id: string) => keep(saved.filter((d) => d.id !== id), ""),
  };
  const popups = (
    <>
      {lending && (
        <CardPicker lib={lib} deck={{ ...deck, slots: [...deck.slots, [FRIEND, 0, support, 0]] }} chara={FRIEND} place={2} onClose={() => setLending(false)}
          onPick={(c) => (chooseSupport(c?.id ?? 0), redraw((v) => v + 1), setLending(false))} />
      )}
      {confirming && series && <StartConfirm stage={stage.name} left={left} plays={series.plays} onClose={() => setConfirming(false)} onYes={() => (setConfirming(false), void play(true))} />}
      {picking && <SongSheet songs={allowed} song={song} onClose={() => setPicking(false)} onPick={(s) => (onSong(s.id), setPicking(false))} />}
    </>
  );

  // the page's own setup (the user's other look): the song and the stage's facts, the deck and the settings, Play at the foot
  if (!game) {
    return (
      <div className="grid gap-x-10 gap-y-6 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div>
          <div className="flex items-center gap-4">
            <img src={jacketUrl(song)} alt="" width={96} height={96} className="h-24 w-24 shrink-0 rounded-md object-cover" />
            <div className="min-w-0">
              <p className="text-base font-medium"><Words ja={song.title} /></p>
              <p className="text-xs text-muted">{CAST_NAMES_EN[song.center]} center, {Math.floor(song.playTime / 60000)}:{String(Math.floor(song.playTime / 1000) % 60).padStart(2, "0")}</p>
              {allowed.length > 1 && <button type="button" onClick={() => setPicking(true)} className={`mt-2 h-10 rounded-md bg-surface px-3 text-xs ${FOCUS}`}>Change song</button>}
            </div>
          </div>
          {facts}
        </div>
        <div>
          <h2 className="mb-2 text-sm font-medium text-muted">Deck</h2>
          <DeckPanel {...panel} decks={decks} />
          <div className="mt-4 border-t border-line pt-4">
            <h2 className="mb-2 text-sm font-medium text-muted">Support card</h2>
            {supportRow}
          </div>
          <div className="mt-4 border-t border-line pt-4">{settings}</div>
        </div>
        <div className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-ink px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-3 gap-y-2">
            {status}
            {start("Play", false)}
          </div>
        </div>
        {popups}
      </div>
    );
  }
  return (
    <div>
      <DeckPanel {...panel} decks={deck === bestNamed ? [bestNamed] : decks}
        frame={(parts) => (
          <SetupWindow {...parts} venue={{ name: live.place, bg: live.bg, voltageStep: live.voltageStep, mentalStep: live.mentalStep }} sectionIcons={icons}
            song={{ jacket: jacketUrl(song), title: <Words ja={song.title} />, fixed: allowed.length === 1,
              chart: songChart?.song === song.id ? songChart.keys : null, fever: song.fever, playTime: song.playTime }}
            onSong={allowed.length > 1 ? () => setPicking(true) : undefined} onHint={() => setSheet("hint")} onSettings={() => setSheet("settings")}
            tab={deck === bestNamed ? "best" : "mine"} onTab={setTab} noBest={!bestNamed} onStart={() => setSheet("friend")} startDisabled={blocked} />
        )} />
      <div className="mx-auto mt-2 flex max-w-[560px] flex-wrap items-center gap-x-3 gap-y-2 px-1">{status}</div>
      {sheet === "hint" && (
        <Sheet title={en("詳細・ヒント")} onClose={() => setSheet(null)}>
          <div className="p-4">{facts}</div>
        </Sheet>
      )}
      {sheet === "settings" && (
        <Sheet title="Settings" onClose={() => setSheet(null)}>
          <div className="p-4">{settings}</div>
        </Sheet>
      )}
      {/* the friend card's page the game shows after LIVE開始 (SetFriendCardSelectPage), then the live */}
      {sheet === "friend" && (
        <Sheet title="Support card" onClose={() => setSheet(null)} foot={<div className="flex flex-wrap gap-2">{start(en("LIVE開始"), true, () => setSheet(null))}</div>}>
          <div className="p-4">{supportRow}</div>
        </Sheet>
      )}
      {popups}
    </div>
  );
}

function SongSheet({ songs, song, onPick, onClose }: { songs: Song[]; song: Song; onPick: (s: Song) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  return (
    <Sheet title="Song" onClose={onClose}>
      <div className="px-4 py-3">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Song title" aria-label="Search songs"
          className={`h-11 w-full rounded-md border border-line bg-surface px-3 font-jp text-sm placeholder:text-muted ${FOCUS}`} />
        <ul className="mt-2">
          {songs.filter((s) => !words || matches(s.title, words)).map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => onPick(s)} aria-current={s.id === song.id || undefined} className={`${line} ${s.id === song.id ? "text-action" : ""}`}>
                <img src={jacketUrl(s)} alt="" width={44} height={44} loading="lazy" className="h-11 w-11 shrink-0 rounded object-cover" />
                <span className="min-w-0"><Words ja={s.title} className="block truncate text-sm" /><span className="block text-xs text-muted">{CAST_NAMES_EN[s.center]} center, {terms[s.term] ?? "special"} deck</span></span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Sheet>
  );
}
