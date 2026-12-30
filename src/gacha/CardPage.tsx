import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Captions, ChevronDown, ChevronLeft, ChevronRight, Expand, ListMusic, LoaderCircle, Pause, Play, RotateCcw, RotateCw, Shrink, Sparkles, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { GameRange } from "../components/GameRange";
import { MemberBadge } from "../components/MemberBadge";
import { EdgeArrows, useEdgeEnds } from "../components/EdgeArrows";
import { scrollCarouselTo } from "../components/scrollCarousel";
import { useEscape } from "./escape";
import { MEMBER_ORDER, type GachaIndex } from "./catalog";
import { NAMES_EN } from "./listState";
import { CardCorner } from "./CardCorner";
import { cardTitle, frameOf, fullArt, getMovie, homeFor, homeMovie, RARITY_ORDER, RARITY_TEXT, thumb, thumbTrained, listThumb, type CardEntry, type CardsFile } from "./cards";
import { isVertical, Segmented } from "./CardViewer";
import { gachaSound, loadSoundJson, useActiveVoice, type ActiveVoice } from "./sound";
import { cueAt, HeroVoiceSubtitles, useActiveVoiceSub, VoiceRowBody } from "./CardVoiceSubtitles";
import { BAR_TEXT, fmtLength, LineDownload, VoiceBar, VoiceDock, VoicePicker } from "./VoiceBar";
import { obtainedAt } from "./cardList";
import { LimitBreakRow } from "./LimitBreakPanel";
import { useMedia } from "../useMedia";
import { useNowPlaying } from "../nowPlaying";
import { CornerLoading, HeldLayers, useHeldView, useImageReady, ViewVideo } from "./cardMedia";
import { canFullscreen, elementFullscreen, enterFullscreen, exitFullscreen, useIsFullscreen, type WebkitVideo } from "./fullscreen";
import {
  apAt,
  englishAt,
  loadCardDetail,
  memberSymbol,
  moodIcon,
  skillIcon,
  skillLevels,
  statAt,
  styleIcon,
  textAt,
  textParts,
  trainingMovie,
  voiceCuesFor,
  voiceUrl,
  type CardDetail,
  type CardSkill,
  type VoiceSubCue,
} from "./cardDetail";
import type { GachaSave } from "./state";
import { STRINGS, type Lang } from "./strings";

/**
 * A card's own page (cards.html?c=<series>, #156, docs/card-viewer.md): the art before / after training and its
 * movies, what the card is, its stats at any level of each training stage, its skills in both game modes at any skill
 * level, its voice lines, how it was given out, and the member's other cards. Prev / next step through the list as
 * it's filtered (arrow keys; a swipe on the art).
 */

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";
/** focus from the keyboard, not a click (Safari before 15.4 has no :focus-visible: any focus counts there) */
const keyboardFocus = (el: Element) => {
  try {
    return el.matches(":focus-visible");
  } catch {
    return true;
  }
};
/** the picture's controls (and the play bar itself): a tap on one isn't a tap on the picture, the mouse on one keeps
 *  the bar up */
const CONTROLS = "button, [role=slider], [role=radiogroup], [data-voice-bar]";
/** the play bar on the picture and in the art's full screen */
const BAR_CLASS = "min-w-0 flex-1 rounded-full bg-black/60 pl-0.5 pr-1.5 backdrop-blur";
type StagePointer = Pick<React.HTMLAttributes<HTMLDivElement>, "onPointerMove" | "onPointerLeave" | "onPointerDownCapture">;

export const PAGE_TEXT = {
  ja: {
    back: "カード一覧", prev: "前のカード", next: "次のカード", zoom: "拡大", full: "全画面", unzoom: "全画面を終了", close: "閉じる", rotate: "回転", replay: "最初から再生", subs: "字幕",
    before: "特訓前", after: "特訓後", art: "イラスト", home: "ホーム", show: "表示", version: "特訓", get: "獲得演出", training: "特訓演出", train1: "特訓1回目", trainMsg: "ボイスメッセージ",
    stage: (e: number) => (e === 0 ? "特訓前" : `${e}回`), stageLong: (e: number) => (e === 0 ? "特訓前" : `特訓${e}回`), stats: "ステータス", level: "Lv.", skillLevel: "スキルLv.",
    stat: ["スマイル", "ピュア", "クール", "メンタル"],
    styles: ["", "パフォーマー", "ムードメーカー", "チアリーダー", "トリックスター"],
    moods: ["", "ハッピー", "ニュートラル", "メロウ"],
    skills: "スキル", sis: "スクールアイドルステージ", rg: "リズムゲーム",
    sisKinds: ["スペシャルアピール", "スキル", "特性"], rgKinds: ["センタースキル", "スキル", "センター特性"], ex: "EXスペシャルアピール",
    none: "なし", voices: "ボイス", play: "再生", stop: "停止", showText: "セリフを表示", hideText: "セリフを閉じる", expandAll: "すべて開く", collapseAll: "すべて閉じる",
    voiceName: (cue: string, name: string | null) =>
      name ?? ({ gacha_0001: "ガチャ 1", gacha_0002: "ガチャ 2", training_0001: "特訓", message_0001: "ボイスメッセージ", spappeal_0101: "スペシャルアピール発動 2", spduet_0101: "デュエット" } as Record<string, string>)[cue] ?? cue,
    obtain: "入手", firstGacha: "初登場", firstGachaText: (d: string) => `${d} のガチャ`, featured: "ピックアップされたガチャ", pool: "排出されたガチャ",
    morePool: (n: number) => `ほか ${n} 件のガチャで排出`, gp: "GP PRIZE交換", gpCost: (n: number, from: string) => `GP PRIZE交換チケット ×${n}（${from}〜）`,
    tickets: "セレクトチケット", moreTickets: (n: number) => `ほか ${n} 件`, noSource: "入手方法はデータにありません",
    pulled: (d: string) => `入手日時 ${d}`, notPulled: "まだガチャで引いていません",
    memberCards: (n: string) => `${n}のカード`, all: "すべて見る", morePrev: "左へスクロール", moreNext: "右へスクロール", loading: "読み込み中…", failed: "読み込めませんでした", retry: "再読み込み",
    voiceCredit: (
      <>
        ボイスの文字起こし:{" "}
        <a href="https://irodori-drop.com/others/lovelive/hasunosora/linklikecard-portal/" target="_blank" rel="noreferrer" className="text-action underline underline-offset-2">
          いろどり
        </a>
        {"・"}
        <a href="https://wikiwiki.jp/llll_wiki/" target="_blank" rel="noreferrer" className="text-action underline underline-offset-2">
          Link! Like! Love Live! Wiki*
        </a>
      </>
    ) as ReactNode,
  },
  en: {
    back: "Cards", prev: "Previous card", next: "Next card", zoom: "Full screen", full: "Full screen", unzoom: "Exit full screen", close: "Close", rotate: "Rotate", replay: "Replay", subs: "Subtitles",
    before: "Before training", after: "After training", art: "Art", home: "Home", show: "Show", version: "Training", get: "Get movie", training: "Training movie", train1: "Training", trainMsg: "Voice message",
    stage: (e: number) => (e === 0 ? "Untrained" : `×${e}`), stageLong: (e: number) => (e === 0 ? "Untrained" : `Trained ×${e}`), stats: "Stats", level: "Lv.", skillLevel: "Skill Lv.",
    stat: ["Smile", "Pure", "Cool", "Mental"],
    styles: ["", "Performer", "Moodmaker", "Cheerleader", "Trickstar"],
    moods: ["", "Happy", "Neutral", "Mellow"],
    skills: "Skills", sis: "School Idol Stage", rg: "Rhythm game",
    sisKinds: ["Special appeal", "Skill", "Trait"], rgKinds: ["Center skill", "Skill", "Center trait"], ex: "EX special appeal",
    none: "None", voices: "Voices", play: "Play", stop: "Stop", showText: "Show text", hideText: "Hide text", expandAll: "Expand all", collapseAll: "Collapse all",
    voiceName: (cue: string, _name: string | null) =>
      ({ gacha_0001: "Gacha 1", gacha_0002: "Gacha 2", livestart_0001: "Live start", skill_0001: "Skill", spappeal_0001: "Special appeal", spappeal_0101: "Special appeal 2", spduet_0101: "Duet", training_0001: "Training", message_0001: "Voice message" } as Record<string, string>)[cue] ?? cue,
    obtain: "How to get", firstGacha: "First out", firstGachaText: (d: string) => `in a gacha on ${d}`, featured: "Featured on", pool: "In the pool of",
    morePool: (n: number) => `in ${n} more gachas`, gp: "GP PRIZE exchange", gpCost: (n: number, from: string) => `${n} GP PRIZE tickets (from ${from})`,
    tickets: "Select tickets", moreTickets: (n: number) => `${n} more`, noSource: "How it was given out isn't in the data",
    pulled: (d: string) => `Obtained ${d}`, notPulled: "Not pulled in the gacha yet",
    memberCards: (n: string) => `${n}'s cards`, all: "See all", morePrev: "Scroll left", moreNext: "Scroll right", loading: "Loading…", failed: "Couldn't load this card", retry: "Try again",
    voiceCredit: (
      <>
        Japanese voice transcripts from{" "}
        <a href="https://irodori-drop.com/others/lovelive/hasunosora/linklikecard-portal/" target="_blank" rel="noreferrer" className="text-action underline underline-offset-2">
          Irodori
        </a>
        {" and "}
        <a href="https://wikiwiki.jp/llll_wiki/" target="_blank" rel="noreferrer" className="text-action underline underline-offset-2">
          Link! Like! Love Live! Wiki*
        </a>
        .
      </>
    ) as ReactNode,
  },
};

type MediaKind = "art" | "home" | "get" | "training";

const STAT_COLOR = ["#ff7eb3", "#6fdca0", "#73b9ff", "#c2a3ff"];

export function CardPage({ series, cards, index, lang, save, onSave, list, onBack, onOpen, onMember, gachaHref, header, topOffset }: {
  series: number;
  cards: CardsFile;
  index: GachaIndex | null;
  lang: Lang;
  save?: GachaSave;
  /** the save changed here (a limit break): the page's owner keeps and stores it */
  onSave?: (next: GachaSave) => void;
  /** the list as filtered, for prev / next */
  list: number[];
  onBack: () => void;
  onOpen: (series: number) => void;
  /** the list filtered to a member */
  onMember: (member: number) => void;
  gachaHref: (g: number) => string;
  /** the language button and anything else for the header's right end */
  header?: ReactNode;
  /** sticky top offset when the site-wide wide header sits above this page */
  topOffset?: number;
}) {
  const p = PAGE_TEXT[lang];
  const card = cards.cards[series];
  // the details with the card they're for: on the render that moves to another card, the last card's aren't taken for
  // its (a file named with the new card and the old card's cue, say)
  const [loaded, setLoaded] = useState<{ series: number; detail: CardDetail } | null>(null);
  const detail = loaded?.series === series ? loaded.detail : null;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [after, setAfter] = useState(false);
  const [media, setMedia] = useState<MediaKind>("art");
  // the training movie's two plays, where the card has both lines: 特訓1回目 (training_0001) or the voice message
  const [trainMode, setTrainMode] = useState<"training" | "message">("training");
  const [subsOn, setSubsOn] = useState(true);
  const [zoom, setZoom] = useState(false);
  useEscape(() => setZoom(false), zoom);
  // how many times the movie's been started over (a new run plays it from its opening part)
  const [replayRun, setReplayRun] = useState(0);
  // a movie full screen (#412): the picture itself, its subtitles and controls with it, or on an iPhone the movie in
  // the system's player (fullscreen.ts; the art has its own view, Zoom)
  const stageEl = useRef<HTMLDivElement>(null);
  const full = useIsFullscreen(stageEl);
  const fullRef = useRef(full);
  fullRef.current = full;
  /** the movie into the system's player (Stage sets it) */
  const nativeFull = useRef<(() => void) | null>(null);
  const toggleFull = () => {
    const box = stageEl.current;
    if (!box) return;
    if (full) exitFullscreen();
    else if (elementFullscreen()) enterFullscreen(box);
    else nativeFull.current?.();
  };
  // the line on the voice channel, if it's this card's: the play bar on the picture drives it (VoiceBar.tsx)
  const voice = useActiveVoice();
  const pageVoice = voice?.series === series ? voice : null;
  const voiceRef = useRef(pageVoice);
  voiceRef.current = pageVoice;
  // the line list, open out of its button
  const [picker, setPicker] = useState(false);
  useEscape(() => setPicker(false), picker);
  // a tap on the picture shows or hides the bar (useBarShown)
  const { shown: barShown, bump: bumpBar, hide: hideBar, pointer: barPointer, focus: barFocus } = useBarShown(pageVoice, picker);
  // from 640 px the picture's buttons are at the bar's end; a phone keeps them in place, the bar at their left
  const wideBar = useMedia("(min-width: 640px)");
  /** the mouse over the picture brings the bar back from 640 px, as on YouTube (narrower, a click shows or hides it as
   *  a tap does) */
  const stagePointer = barPointer(wideBar);
  // the bar docked at the bottom of the screen while the picture is scrolled away (and a line runs or is held)
  const stageBox = useRef<HTMLDivElement>(null);
  const [stageAway, setStageAway] = useState(false);
  useEffect(() => {
    const el = stageBox.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setStageAway(e.intersectionRatio < 0.3), { threshold: [0, 0.3, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, [!!card]);
  const docked = stageAway && !full && !zoom && !!pageVoice && !pageVoice.ended;
  // the line list closes as the art's full screen opens or closes (it's in the view on top: one reached past from the
  // keyboard doesn't come along, nor does the full screen's come back over the picture) and as the picture's scrolled
  // away
  useEffect(() => setPicker(false), [zoom]);
  useEffect(() => {
    if (stageAway) setPicker(false);
  }, [stageAway]);
  const dockSub = useActiveVoiceSub(series, detail, card?.m[0] ?? null, docked);
  const dockLine = dockSub.cueIdx >= 0 ? dockSub.cues[dockSub.cueIdx] ?? null : null;
  const [stageIdx, setStageIdx] = useState(-1);
  const [level, setLevel] = useState(0);
  const [mode, setMode] = useState<"sis" | "rg">("sis");
  const [skillLv, setSkillLv] = useState(0);

  useEffect(() => {
    let live = true;
    setLoaded(null);
    setFailed(false);
    loadCardDetail(series).then(
      (d) => live && setLoaded({ series, detail: d }),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [series, attempt]);
  // a new card starts at its art before training, its last stage at the top level, skills at the top level
  useEffect(() => {
    setAfter(false);
    setMedia("art");
    setTrainMode("training");
    setZoom(false);
    if (fullRef.current) exitFullscreen();
    setStageIdx(-1);
    setLevel(0);
    setSkillLv(0);
    setPicker(false);
    gachaSound.stopCardVoice(0.12);
    scrollTo({ top: 0 });
  }, [series]);
  useEffect(() => () => gachaSound.stopCardVoice(0.1), []);
  // which file a movie's BGM is comes from sound.json: on hand before the tap, so the BGM's download starts with it
  useEffect(() => {
    if (card?.movie || card?.trainBgm) void loadSoundJson();
  }, [card?.movie, card?.trainBgm]);

  // the get movie's sound, as the gacha popup plays it: the card's collection BGM and get voice
  // (gacha_0002, 5 s into the intro; gachaSound.startMoment / endMoment, src/gacha/sound.ts). A tap on the page's Get
  // movie plays it even with the gacha's sound off: its mute button isn't on this page
  useEffect(() => {
    if (media !== "get") return;
    gachaSound.startMoment(series, card?.getBgm, { forceAudio: true });
    return () => gachaSound.endMoment(0.22);
  }, [media, series, card?.getBgm, replayRun]);

  // the training movie's line (TrainingMovieAnimationSceneController.StartTrainingVideo, 5.1.0 RVA 0x4220524):
  // EvolveTimes 1 plays picture_ur_training_<series>_in, then _loop, with training_0001 4 s in (a 1 s wait and the
  // cover's 3 s fade); EvolveTimes 2 plays _loop with message_0001 1 s in. A card with only message_0001 plays it as
  // the first. Under it, the card's training movie BGM if it has one (DR cards: Link-Like System)
  const trainingVoice = detail?.voices?.find((v) => v[0] === "training_0001") ?? null;
  const messageVoice = detail?.voices?.find((v) => v[0] === "message_0001") ?? null;
  const bothTrainVoices = !!(trainingVoice && messageVoice);
  const trainVoice = bothTrainVoices ? (trainMode === "message" ? messageVoice : trainingVoice) : (trainingVoice ?? messageVoice);
  const trainingStartsLoop = bothTrainVoices && trainMode === "message";
  useEffect(() => {
    if (media !== "training" || !trainVoice) return;
    gachaSound.startTrainingMoment(series, voiceUrl(series, trainVoice), trainVoice[0], trainingStartsLoop ? 1 : 4, card?.trainBgm);
    return () => gachaSound.endTrainingMoment(0.22);
  }, [media, series, trainVoice, trainingStartsLoop, card?.trainBgm, replayRun]);
  const replayMovie = useCallback(() => {
    gachaSound.unlock(true);
    setReplayRun((n) => n + 1);
  }, []);

  const pos = list.indexOf(series);
  const prev = pos > 0 ? list[pos - 1] : null;
  const next = pos >= 0 && pos < list.length - 1 ? list[pos + 1] : null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || (e.target as HTMLElement)?.closest("input, textarea, [role=slider]")) return;
      // Space or K plays and pauses the line, as on YouTube (a focused button takes its own Space), the art's full screen
      // too (its bar shows itself for the change)
      const v = voiceRef.current;
      if (v && (e.key === "k" || (e.key === " " && !(e.target as HTMLElement)?.closest("button, a")))) {
        e.preventDefault();
        gachaSound.toggle();
        bumpBar();
      } else if (zoom || full) return; // (full screen, the arrows don't leave the picture)
      else if (e.key === "ArrowLeft" && prev) onOpen(prev);
      else if (e.key === "ArrowRight" && next) onOpen(next);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [prev, next, onOpen, zoom, full, bumpBar]);

  const maxStats = useMemo(() => {
    const m = [0, 0, 0, 0];
    for (const c of Object.values(cards.cards)) c.x?.forEach((v, i) => (m[i] = Math.max(m[i], v)));
    return m;
  }, [cards]);
  // each member's cards, a row each (a duo or trio card has one per member, #476), where she has others
  const memberCards = useMemo(() => {
    if (!card) return [];
    const all = Object.entries(cards.cards)
      .filter(([, c]) => c.m.some((m) => card.m.includes(m)))
      .sort(([a, ca], [b, cb]) => RARITY_ORDER.indexOf(ca.r) - RARITY_ORDER.indexOf(cb.r) || Number(a) - Number(b));
    return card.m
      .map((m) => ({ m, list: all.filter(([, c]) => c.m.includes(m)).map(([s]) => Number(s)) }))
      .filter((row) => row.list.length > 1);
  }, [cards, card]);
  const memberName = (m: number) => (lang === "en" ? NAMES_EN[m] : (cards.members[m] ?? "").replace(/\s+/g, ""));
  const title = !card ? "" : lang === "en" ? (detail?.en?.name ?? card.en ?? card.name) : card.name;
  // the lock screen's player, for a voice line or a movie: the card's name, its members and its picture as shown
  useNowPlaying(
    card
      ? {
          title,
          artist: card.m.map(memberName).join(lang === "en" ? " & " : "・"),
          artwork: after && card.art.length > 1 ? thumbTrained(series) : thumb(series),
        }
      : null
  );

  if (!card) return null;
  const artId = after ? card.art[card.art.length - 1] : card.art[0];
  const hasAfter = card.art.length > 1;
  const stages = detail?.stages ?? [];
  const stage = stages[stageIdx < 0 ? stages.length - 1 : stageIdx];
  const lv = stage ? (level && level >= stage.lv[0] && level <= stage.lv[1] ? level : stage.lv[1]) : 0;
  // (an LR's first stage counts from level 0, GetLevelBoundaries; a card's lowest level is 1)
  const keys = stage ? (mode === "sis" ? stage.sis : stage.rg) : [];
  const shownSkills = keys.map((k) => (k ? detail?.skills[k] : undefined));
  const maxSkillLv = Math.max(1, ...shownSkills.map((s) => (s ? skillLevels(s) : 1)));
  const sLv = skillLv && skillLv <= maxSkillLv ? skillLv : maxSkillLv;
  const owned = save?.owned[series];
  const titles = new Map(index?.banners.map((b) => [b.id, b]) ?? []);
  const fb = card.fb ?? [];
  const pool = (card.pool ?? []).filter((g) => !fb.includes(g));
  const subTitle = lang === "en" && title !== card.name ? card.name : null;
  // the play bar is up, in the picture's bottom row
  const barUp = !!pageVoice && barShown;
  // before / after training (the popup's Training segment), where the art or home movie has both; or the training
  // movie's two plays. Under the picture with the Show segment, not over it (the user, 2026-12-28: a row for it under
  // the play bar left a gap)
  const versions = media === "art" ? hasAfter : media === "home" && (card.home?.length ?? 0) > 1;
  const trainSwitch = media === "training" && bothTrainVoices;
  const showsMore = !!(card.home?.length || card.movie || detail?.training);
  const versionSwitch = versions ? (
    <Segmented
      label={p.version}
      value={after ? "after" : "before"}
      options={[
        { value: "before", label: p.before },
        { value: "after", label: p.after },
      ]}
      onChange={(x) => setAfter(x === "after")}
    />
  ) : trainSwitch ? (
    <Segmented
      label={p.training}
      value={trainMode}
      options={[
        { value: "training" as const, label: p.train1 },
        { value: "message" as const, label: p.trainMsg },
      ]}
      onChange={(m) => {
        gachaSound.unlock(true);
        if (m === trainMode) setReplayRun((n) => n + 1);
        setTrainMode(m);
      }}
    />
  ) : null;
  // from 640 px, while a line is on, the picture's buttons are at the right end of the bar's row, shown and hidden with
  // it, as YouTube's are (the user, 2026-12-25: a row under the bar for the buttons alone looked unfinished). Hidden,
  // the row only fades out: its buttons stay in the tab order (a key brings the row back) and keep their focus, and
  // nothing moves
  const buttonsInBar = wideBar && !!pageVoice;
  const bar = pageVoice && <VoiceBar voice={pageVoice} lang={lang} onInteract={bumpBar} className={BAR_CLASS} />;
  /** the picture's buttons (the line list, subtitles, full screen), at the right of the bar's row or the bottom row;
   *  using one keeps the play bar up */
  const look = (on = true) => `flex h-10 w-10 items-center justify-center rounded-full backdrop-blur ${on ? "bg-black/55 text-white hover:bg-black/70" : "bg-black/40 text-white/45 hover:bg-black/60"} ${FOCUS}`;
  /** the line list and subtitles buttons, on the picture and in the art's full screen (`bump`: its bar stays up); the
   *  list opens out of its button (VoicePicker), in the one on top (`inZoom`: the full screen's) */
  const voiceButtons = (bump: () => void, inZoom = false) => (
    <>
      {detail?.voices && (
        <div className="relative">
          <button type="button" onClick={() => setPicker((o) => !o)} aria-expanded={picker} aria-haspopup="dialog" aria-label={BAR_TEXT[lang].lines} title={BAR_TEXT[lang].lines} className={look()}>
            <ListMusic size={16} />
          </button>
          {picker && inZoom === zoom && (
            <VoicePicker
              lines={detail.voices.map(([cue, name]) => ({ cue, name: p.voiceName(cue, name), length: detail.voiceLen?.[cue] }))}
              current={pageVoice}
              lang={lang}
              onClose={() => setPicker(false)}
              onPick={(cue) => {
                const v = detail.voices!.find((x) => x[0] === cue)!;
                if (pageVoice?.cue !== cue) gachaSound.playCardVoice(series, voiceUrl(series, v), cue);
                else gachaSound.toggle();
                setPicker(false);
              }}
            />
          )}
        </div>
      )}
      {(detail?.voiceText || detail?.voiceEn) && (
        <button
          type="button"
          onClick={() => {
            setSubsOn((on) => !on);
            bump();
          }}
          aria-pressed={subsOn}
          aria-label={p.subs}
          title={p.subs}
          className={look(subsOn)}
        >
          <Captions size={16} />
        </button>
      )}
    </>
  );
  const pictureButtons = (
    <>
      {voiceButtons(() => barUp && bumpBar())}
      {full && (media === "get" || media === "training") && (
        <button
          type="button"
          onClick={() => {
            replayMovie();
            bumpBar();
          }}
          aria-label={p.replay}
          title={p.replay}
          className={look()}
        >
          <RotateCcw size={16} />
        </button>
      )}
      {(media === "art" || canFullscreen()) && (
        <button type="button" onClick={() => {
            if (media !== "art") return toggleFull();
            setZoom(true);
          }} aria-label={full ? p.unzoom : media === "art" ? p.zoom : p.full} title={full ? p.unzoom : media === "art" ? p.zoom : p.full} className={look()}>
          {full ? <Shrink size={16} /> : <Expand size={16} />}
        </button>
      )}
    </>
  );

  return (
    <div className="min-h-dvh bg-ink pb-[env(safe-area-inset-bottom)] text-fg" lang={lang}>
      <header className="sticky top-0 z-20 border-b border-line bg-ink/95 backdrop-blur" style={topOffset ? { top: topOffset } : undefined}>
        <div className="mx-auto flex h-12 max-w-6xl items-center gap-1 px-1">
          <button type="button" onClick={onBack} aria-label={p.back} title={p.back} className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-fg ${FOCUS}`}>
            <ArrowLeft size={18} />
          </button>
          <div className="min-w-0 flex-1 truncate font-jp text-sm font-medium">{title}</div>
          {pos >= 0 && <span className="hidden shrink-0 px-1 text-xs tabular-nums text-muted xs:block">{pos + 1} / {list.length}</span>}
          <NavButton to={prev} label={p.prev} onOpen={onOpen}><ChevronLeft size={18} /></NavButton>
          <NavButton to={next} label={p.next} onOpen={onOpen}><ChevronRight size={18} /></NavButton>
          {header}
        </div>
      </header>

      {/* phone: one column; wide: the picture with the voices and the rest under it on the left, the card's facts,
          stats and skills on the right */}
      <div className="mx-auto max-w-6xl lg:grid lg:grid-cols-[minmax(0,1.45fr)_minmax(360px,1fr)] lg:grid-rows-[auto_1fr] lg:gap-x-8 lg:px-4 lg:pt-4">
        {/* the picture and its movies */}
        <div ref={stageBox} className="lg:col-start-1 lg:row-start-1">
          <Stage
            boxRef={stageEl}
            full={full}
            nativeFull={nativeFull}
            card={card}
            series={series}
            media={media}
            artId={artId}
            homeId={homeFor(card, after)}
            prev={prev}
            next={next}
            onOpen={onOpen}
            replayRun={replayRun}
            trainingStartsLoop={trainingStartsLoop}
            detail={detail}
            lang={lang}
            // (the art's full screen has its own)
            subsOn={subsOn && !zoom}
            // the movie on screen, when the line on the channel is its own: it follows the line's clock
            movieVoice={pageVoice?.movie && pageVoice.source === media ? pageVoice : null}
            // from 640 px a click only shows it (the next mouse move would bring it straight back)
            onTap={pageVoice ? (mouse) => ((mouse && wideBar) || !barShown ? bumpBar() : hideBar()) : undefined}
            pointer={stagePointer}
          >
            {/* the controls along the picture's bottom, one row. On a phone always there: the play bar at its left while
                it's up, the picture's buttons at its right, which stay put (no jump under a finger, focus kept). From
                640 px, while a line is on, the play bar with the buttons at its end */}
            <div
              className={`absolute inset-x-2.5 z-30 ${full ? "bottom-[max(0.625rem,env(safe-area-inset-bottom))]" : "bottom-2.5"}`}
              {...barFocus}
            >
              {buttonsInBar ? (
                <div className={`flex items-center gap-1.5 transition-opacity duration-200 ${barShown ? "" : "pointer-events-none opacity-0"}`}>
                  {bar}
                  <div className="flex shrink-0 gap-1.5">{pictureButtons}</div>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  {barUp ? bar : <div className="flex-1" />}
                  <div className="flex shrink-0 gap-1.5">{pictureButtons}</div>
                </div>
              )}
            </div>
            {/* in full screen (the picture's box alone) the version switch is at its top left */}
            {full && versionSwitch && (
              <div className="absolute left-[max(0.625rem,env(safe-area-inset-left))] top-[max(0.625rem,env(safe-area-inset-top))] z-30 rounded-full bg-black/55 backdrop-blur">
                {versionSwitch}
              </div>
            )}
          </Stage>
          {/* what the picture shows (the popup's Show segment), only where there's more than the art; at its right (or
              under it, where both don't fit) the version switch, but for full screen */}
          {(showsMore || (!full && versionSwitch)) && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5 lg:px-0">
              {showsMore && (
                <div className="min-w-0 max-w-full overflow-x-auto [scrollbar-width:none]">
                  <Segmented
                    label={p.show}
                    value={media}
                    options={[
                      { value: "art" as const, label: p.art },
                      ...(card.home?.length ? [{ value: "home" as const, label: p.home, icon: <Sparkles size={12} className="shrink-0" aria-hidden /> }] : []),
                      ...(card.movie ? [{ value: "get" as const, label: p.get, icon: <Play size={12} className="shrink-0 fill-current" aria-hidden /> }] : []),
                      ...(detail?.training ? [{ value: "training" as const, label: p.training, icon: <Play size={12} className="shrink-0 fill-current" aria-hidden /> }] : []),
                    ]}
                    onChange={(kind) => {
                      if (kind === "get" || kind === "training") gachaSound.unlock(true); // a tap: browsers start sound only from one
                      if (kind === media && (kind === "get" || kind === "training")) setReplayRun((n) => n + 1);
                      setMedia(kind);
                    }}
                  />
                </div>
              )}
              {!full && versionSwitch}
            </div>
          )}
        </div>

        {/* what it is */}
        <div className="px-3.5 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:px-0 lg:pb-10">
          <div className={`font-sans text-sm font-medium ${RARITY_TEXT[card.r] ?? "text-white/80"}`}>{card.r}</div>
          <h1 className="font-jp text-[22px] font-medium leading-snug">{title}</h1>
          {subTitle && <div className="font-jp text-sm text-muted">{subTitle}</div>}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            {/* a link to her cards in the list, for the members it filters by (not Maika and Aoi, #477) */}
            {card.m.map((m) =>
              MEMBER_ORDER.includes(m) ? (
                <button key={m} type="button" onClick={() => onMember(m)} className={`flex min-h-8 items-center gap-1.5 rounded-md font-jp text-sm text-fg/90 hover:text-action ${FOCUS}`}>
                  <MemberSymbol chara={m} />
                  {memberName(m)}
                </button>
              ) : (
                <span key={m} className="flex min-h-8 items-center gap-1.5 font-jp text-sm text-fg/90">
                  <MemberSymbol chara={m} />
                  {memberName(m)}
                </span>
              ),
            )}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {detail && <Tag icon={styleIcon(detail.style)}>{p.styles[detail.style]}</Tag>}
            {detail && <Tag icon={moodIcon(detail.mood)}>{p.moods[detail.mood]}</Tag>}
            {card.lt && <Tag>{STRINGS[lang].limiteds[card.lt]}</Tag>}
          </div>
          {save && <p className="mt-2 font-jp text-xs text-muted">{owned ? p.pulled(obtainedAt(owned)) : p.notPulled}</p>}
          {save && owned && <LimitBreakRow series={series} costs={card.lbc} save={save} lang={lang} onSave={onSave} />}

          {failed && (
            <p className="mt-6 font-jp text-sm text-muted">
              {p.failed}{" "}
              <button type="button" onClick={() => setAttempt((n) => n + 1)} className={`text-action underline underline-offset-2 ${FOCUS}`}>{p.retry}</button>
            </p>
          )}
          {!detail && !failed && <p className="mt-6 font-jp text-sm text-muted">{p.loading}</p>}

          {stage && (
            <>
              <Section title={p.stats}>
                <div className="flex gap-1" role="group">
                  {stages.map((s, i) => (
                    <button
                      key={s.e}
                      type="button"
                      aria-pressed={s === stage}
                      onClick={() => {
                        setStageIdx(i);
                        setLevel(0);
                      }}
                      className={`h-10 min-w-0 flex-1 rounded-md border font-jp text-xs ${FOCUS} ${s === stage ? "border-action bg-action/10 text-fg" : "border-line text-muted hover:text-fg"}`}
                    >
                      {p.stage(s.e)}
                    </button>
                  ))}
                </div>
                <label className="mt-3 flex items-center gap-3 font-jp text-xs text-muted">
                  <span className="shrink-0">{p.level}</span>
                  <GameRange min={Math.max(1, stage.lv[0])} max={stage.lv[1]} value={lv} onChange={(e) => setLevel(Number(e.target.value))} className="min-w-0 flex-1" aria-label={p.level} />
                  <span className="w-12 shrink-0 text-right font-sans text-sm text-fg tabular-nums">{lv}</span>
                </label>
                <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-3">
                  {p.stat.map((label, i) => {
                    const v = statAt(stage, i, lv);
                    return (
                      <div key={label}>
                        <div className="flex items-baseline justify-between font-jp text-xs text-muted">
                          {label}
                          <span className="font-sans text-base text-fg tabular-nums">{v.toLocaleString()}</span>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface">
                          <div className="h-full rounded-full" style={{ width: `${Math.min(100, (v / (maxStats[i] || 1)) * 100)}%`, background: STAT_COLOR[i] }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Section>

              <Section title={p.skills}>
                <div className="flex rounded-lg bg-surface p-0.5" role="group">
                  {(["sis", "rg"] as const).map((m) => (
                    <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={`h-10 flex-1 rounded-md font-jp text-xs ${FOCUS} ${mode === m ? "bg-action-gradient text-white" : "text-muted hover:text-fg"}`}>
                      {p[m]}
                    </button>
                  ))}
                </div>
                {maxSkillLv > 1 && (
                  <label className="mt-3 flex items-center gap-3 font-jp text-xs text-muted">
                    <span className="shrink-0">{p.skillLevel}</span>
                    <GameRange min={1} max={maxSkillLv} value={sLv} onChange={(e) => setSkillLv(Number(e.target.value))} className="min-w-0 flex-1" aria-label={p.skillLevel} />
                    <span className="w-12 shrink-0 text-right font-sans text-sm text-fg tabular-nums">{sLv}</span>
                  </label>
                )}
                <div className="mt-1 font-jp text-[11px] text-muted">{p.stageLong(stage.e)}</div>
                <ul>
                  {keys.map((k, i) => {
                    const s = k ? detail!.skills[k] : undefined;
                    const kind = mode === "sis" ? (i === 0 && s?.ex ? p.ex : p.sisKinds[i]) : p.rgKinds[i];
                    return <SkillRow key={i} kind={kind} skill={s} skey={k} level={sLv} detail={detail!} lang={lang} none={p.none} />;
                  })}
                </ul>
                {lang === "en" && detail?.en && <SkillCredit mode={mode} src={detail.en.src} ai={keys.some((k) => !!k && !!detail!.en?.skills[k]?.a && !!englishAt(detail!, k, sLv))} />}
              </Section>
            </>
          )}

        </div>

        <div className="px-3.5 pb-10 lg:col-start-1 lg:row-start-2 lg:px-0">
          {detail?.voices && <Voices series={series} detail={detail} defaultCid={card.m[0] ?? null} lang={lang} p={p} />}

          <Section title={p.obtain}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-jp text-sm">
              {detail?.firstGacha && (
                <>
                  <dt className="text-muted">{p.firstGacha}</dt>
                  <dd>{p.firstGachaText(fmtDate(detail.firstGacha, lang))}</dd>
                </>
              )}
              {detail?.gp?.map((g) => (
                <FragmentRow key={g.from + g.cost} dt={p.gp} dd={p.gpCost(g.cost, fmtDate(g.from, lang))} />
              ))}
            </dl>
            <BannerList label={p.featured} ids={fb} titles={titles} href={gachaHref} lang={lang} />
            {pool.length > 0 && <PoolList label={p.pool} more={p.morePool} ids={pool} titles={titles} href={gachaHref} lang={lang} />}
            {!!detail?.tickets?.length && <Tickets label={p.tickets} more={p.moreTickets} tickets={detail.tickets} lang={lang} />}
            {detail && !fb.length && !pool.length && !detail.gp && !detail.tickets && <p className="font-jp text-sm text-muted">{p.noSource}</p>}
          </Section>

          {memberCards.map(({ m, list }) => (
            <Section key={m} title={p.memberCards(memberName(m))} action={<button type="button" onClick={() => onMember(m)} className={`font-jp text-xs text-action ${FOCUS}`}>{p.all}</button>}>
              <MemberStrip list={list} current={series} cards={cards} lang={lang} onOpen={onOpen} labels={[p.morePrev, p.moreNext]} />
            </Section>
          ))}

          <div className="mt-8 grid grid-cols-2 gap-2">
            {[prev, next].map((s, i) =>
              s ? (
                <button key={i} type="button" onClick={() => onOpen(s)} className={`flex min-w-0 items-center gap-2 rounded-lg border border-line p-2 text-left font-jp text-xs hover:border-action ${i ? "flex-row-reverse text-right" : ""} ${FOCUS}`}>
                  <img src={assetUrl(thumb(s))} alt="" className="w-10 shrink-0 rounded" style={{ aspectRatio: "512 / 704" }} />
                  <span className="min-w-0">
                    <span className="block text-[11px] text-muted">{i ? p.next : p.prev}</span>
                    <span className="block truncate">{cards.cards[s] ? cardTitle(cards.cards[s], lang) : ""}</span>
                  </span>
                </button>
              ) : (
                <span key={i} />
              ),
            )}
          </div>
        </div>
      </div>
      {zoom && (
        <Zoom
          src={assetUrl(fullArt(artId))}
          alt={title}
          close={p.close}
          rotateLabel={p.rotate}
          upright={isVertical(card)}
          onClose={() => setZoom(false)}
          voice={pageVoice}
          lang={lang}
          buttons={(bump) => voiceButtons(bump, true)}
          subtitles={<HeroVoiceSubtitles series={series} detail={detail} defaultCid={card.m[0] ?? null} lang={lang} enabled={subsOn} lift={44} />}
          menuOpen={picker}
        />

      )}
      {docked && pageVoice && (
        <>
          {/* room under the page's end, so the dock doesn't cover it */}
          <div className="h-28" aria-hidden />
          <VoiceDock
            voice={pageVoice}
            lang={lang}
            name={p.voiceName(pageVoice.cue, detail?.voices?.find((v) => v[0] === pageVoice.cue)?.[1] ?? null)}
            subtitle={dockLine ? (lang === "en" && dockLine.en) || dockLine.ja : null}
            subtitleLang={lang === "en" && dockLine?.en ? "en" : "ja"}
            onBack={() => stageBox.current?.scrollIntoView({ behavior: "smooth", block: "center" })}
          />
        </>
      )}
    </div>
  );
}

const fmtDate = (iso: string, lang: Lang) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return lang === "en" ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : `${y}/${m}/${d}`;
};

/**
 * The play bar's showing and hiding, the picture's and the art's full screen's: shown for a new line and, while it
 * plays, for 3 s after a touch or a mouse move over the picture (as on YouTube: held, ended or its file downloading, it
 * stays; the mouse resting on a control, or a control with keyboard focus, or the line list open keeps it); the mouse
 * leaving it hides it.
 */
function useBarShown(voice: ActiveVoice | null, hold = false) {
  const [shown, setShown] = useState(true);
  const timer = useRef(0);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  // `hold`: the line list is open out of its button, the bar and buttons with it stay up
  const holdRef = useRef(hold);
  holdRef.current = hold;
  const overControls = useRef(false);
  const focusInControls = useRef(false);
  const bump = useCallback(() => {
    setShown(true);
    clearTimeout(timer.current);
    if (voiceRef.current?.playing && !holdRef.current && !overControls.current && !focusInControls.current) timer.current = window.setTimeout(() => setShown(false), 3000);
  }, []);
  const hide = useCallback(() => {
    clearTimeout(timer.current);
    setShown(false);
  }, []);
  // (a new line, a start, a hold or an end shows it again; once a downloading line starts, its 3 s begin)
  useEffect(() => bump(), [voice?.id, voice?.playing, voice?.paused, voice?.ended, hold, bump]);
  useEffect(() => () => clearTimeout(timer.current), []);
  /** on the picture: the mouse moving over it (bringing the bar back if `mouseShows`) or leaving it */
  const pointer = (mouseShows: boolean): StagePointer => ({
    onPointerMove: (e) => {
      if (e.pointerType !== "mouse") return;
      overControls.current = !!(e.target as Element).closest(CONTROLS);
      if (mouseShows && voiceRef.current) bump();
    },
    onPointerLeave: (e) => {
      if (e.pointerType !== "mouse") return;
      overControls.current = false;
      if (voiceRef.current?.playing && !holdRef.current && !focusInControls.current) hide();
    },
    // a touch: the mouse isn't resting on a control (a trackpad's last hover doesn't hold the bar up)
    onPointerDownCapture: (e) => {
      if (e.pointerType !== "mouse") overControls.current = false;
    },
  });
  /** on the box of controls */
  const focus: Pick<React.HTMLAttributes<HTMLDivElement>, "onFocus" | "onBlur"> = {
    onFocus: (e) => {
      if (!keyboardFocus(e.target)) return;
      focusInControls.current = true;
      bump();
    },
    onBlur: (e) => {
      if (!focusInControls.current || e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      focusInControls.current = false;
      bump();
    },
  };
  return { shown, bump, hide, pointer, focus };
}

function NavButton({ to, label, onOpen, children }: { to: number | null; label: string; onOpen: (s: number) => void; children: ReactNode }) {
  return (
    <button type="button" disabled={!to} onClick={() => to && onOpen(to)} aria-label={label} title={label} className={`flex h-11 w-10 shrink-0 items-center justify-center rounded-md text-muted enabled:hover:bg-surface enabled:hover:text-fg disabled:opacity-30 ${FOCUS}`}>
      {children}
    </button>
  );
}

/** the label of the line's subtitle track in an iPhone's system player (Stage) */
const PLAYER_SUBS = "字幕";

/** what the stage shows: the art, the home movie, or a part of the get or training movie, of one card */
type StageLayer = { key: string; series: number; name: string; /** the art its backdrop blurs */ art: number } & (
  { kind: "art"; id: number } | { kind: "home"; id: number } | { kind: "get"; part: "in" | "loop" } | { kind: "training"; part: "in" | "loop" }
);

/** The art filling the stage, `onReady` once decoded. */
function StageArt({ id, alt, onReady }: { id: number; alt: string; onReady: () => void }) {
  const ready = useImageReady(onReady);
  return <img ref={ready} src={assetUrl(fullArt(id))} alt={alt} className="absolute inset-0 h-full w-full object-cover" />;
}

/**
 * The art (landscape) or a movie (portrait) over the art blurred; a horizontal swipe steps to the previous / next. A
 * switch keeps the view on screen until the next has a frame, with the corner loading pill while it waits (cardMedia.tsx).
 * The voice line playing (a movie's or one from Voices) is subtitled over it, above the corner buttons. A movie whose
 * line is on the channel follows the line's clock: held when it's held, and on a seek moved to the same point, in its
 * intro or, past it, its loop (a part not on screen loads from that point).
 */
function Stage({ boxRef, full, nativeFull, card, series, media, artId, homeId, prev, next, onOpen, replayRun, trainingStartsLoop, detail, lang, subsOn, movieVoice, onTap, pointer, children }: {
  boxRef: React.RefObject<HTMLDivElement>;
  /** full screen: it fills the screen, and a swipe doesn't leave the card */
  full: boolean;
  /** set to put the movie in the system's player (an iPhone's full screen) */
  nativeFull: React.MutableRefObject<(() => void) | null>;
  card: CardEntry;
  series: number;
  media: MediaKind;
  artId: number;
  /** the home movie for the chosen version (homeFor) */
  homeId: number | null;
  prev: number | null;
  next: number | null;
  onOpen: (s: number) => void;
  /** the training movie's voice message: its loop alone, no intro */
  trainingStartsLoop: boolean;
  /** goes up each time the movie is started over */
  replayRun: number;
  detail: CardDetail | null;
  lang: Lang;
  subsOn: boolean;
  movieVoice: ActiveVoice | null;
  /** a tap on the picture (not a swipe or a control); `mouse`: a click */
  onTap?: (mouse: boolean) => void;
  /** the mouse moving over the picture or leaving it */
  pointer?: StagePointer;
  children: ReactNode;
}) {
  const [getPart, setGetPart] = useState<"in" | "loop">("in");
  const [trainPart, setTrainPart] = useState<"in" | "loop">(trainingStartsLoop ? "loop" : "in");
  // a movie starts at its opening part whenever it's picked again, the training movie's play is switched or the card
  // changes (reset during render: no render shows the new choice at the old part)
  const parts = `${media}:${series}:${trainingStartsLoop ? 1 : 0}:${replayRun}`;
  const [partsFor, setPartsFor] = useState(parts);
  // each pick of a movie is a new element, so it plays from its intro (a held, ended intro would be reused, frozen)
  const [run, setRun] = useState(0);
  // the movies' parts' lengths by card, movie and part (for the clock's point), the movie elements by layer, and where
  // a part loaded by a seek starts
  const lengths = useRef(new Map<string, number>());
  const els = useRef(new Map<string, HTMLVideoElement>());
  const seekStart = useRef<{ key: string; t: number } | null>(null);
  if (partsFor !== parts) {
    setPartsFor(parts);
    setGetPart("in");
    setTrainPart(trainingStartsLoop ? "loop" : "in");
    setRun((n) => n + 1);
  }
  const base = { series, name: card.name, art: artId };
  const wanted: StageLayer =
    media === "get"
      ? { ...base, key: `${series}:get:${run}:${getPart}`, kind: "get", part: getPart }
      : media === "training"
        ? { ...base, key: `${series}:training:${run}:${trainPart}`, kind: "training", part: trainPart }
        : media === "home" && homeId
          ? { ...base, key: `${series}:home:${homeId}`, kind: "home", id: homeId }
          : { ...base, key: `${series}:art:${artId}`, kind: "art", id: artId };
  const held = useHeldView(wanted);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const mousePress = useRef(false);
  const video = "h-full max-h-full w-auto max-w-full object-contain";

  // the clock's point in the movie on screen: its intro up to the intro's length (a training voice message has none),
  // then around its loop
  const pointAt = (t: number): { part: "in" | "loop"; at: number } => {
    const kind = media === "get" ? "get" : "training";
    const noIntro = kind === "training" && trainingStartsLoop;
    const intro = noIntro ? 0 : lengths.current.get(`${series}:${kind}:in`);
    if (!noIntro && (intro === undefined || t < intro)) return { part: "in", at: t };
    const loop = lengths.current.get(`${series}:${kind}:loop`);
    const into = t - (intro ?? 0);
    return { part: "loop", at: loop ? into % loop : into };
  };
  // and back: a point in a part of the movie on screen to the clock, in its loop the time around it nearest `near` (the
  // clock now: the loop's lengths are all one picture)
  const clockAt = (part: "in" | "loop", at: number, near: number): number => {
    if (part === "in") return at;
    const kind = media === "get" ? "get" : "training";
    const intro = kind === "training" && trainingStartsLoop ? 0 : (lengths.current.get(`${series}:${kind}:in`) ?? 0);
    const loop = lengths.current.get(`${series}:${kind}:loop`);
    return intro + at + (loop ? Math.max(0, Math.round((near - intro - at) / loop)) * loop : 0);
  };
  const live = useRef({ movieVoice, pointAt, clockAt, run, subsOn, detail, lang });
  live.current = { movieVoice, pointAt, clockAt, run, subsOn, detail, lang };
  /** the line on the voice channel if it's the line of this card's `kind` of movie, as it is now (read from the channel:
   *  behind an iPhone's system player, the page may not have rendered its latest state yet) */
  const lineOf = (kind: string) => {
    const v = gachaSound.activeVoice();
    return v?.movie && v.series === series && v.source === kind ? v : null;
  };
  // held with the line (one past its end plays on: its loop keeps going; so does a movie whose line a tapped one took
  // over). Only the movie on screen: one still loading plays hidden to load (a paused one stops loading in Safari, and
  // pausing it mid-start drops its seek), and is held and put on the clock as it's shown (movieReady)
  const hold = !!movieVoice?.paused;
  const shownKey = held.shown?.key;
  useEffect(() => {
    if (shownKey !== wanted.key) return;
    const el = els.current.get(wanted.key);
    if (!el) return;
    if (hold) el.pause();
    else if (el.paused) void el.play().catch(() => {});
  }, [hold, wanted.key, shownKey]);
  // a seek: the movie to the clock's point, now in the part on screen, or by loading the other part from it
  useEffect(() => {
    if (!movieVoice?.seeks || (media !== "get" && media !== "training")) return;
    const { part, at } = pointAt(gachaSound.position());
    const el = els.current.get(wanted.key) as WebkitVideo | undefined;
    // (an intro playing its loop in an iPhone's full screen is the loop. In that full screen another part would be a new
    // element, which would end it: a point at the intro's very end waits there for the loop to come in place; and the
    // movie a drag on the system's bar has just put somewhere isn't moved again under the finger)
    const native = !!el?.webkitDisplayingFullscreen;
    const onScreen = loopInPlace.current === wanted.key ? "loop" : media === "get" ? getPart : trainPart;
    if (el && (onScreen === part || native)) {
      if (onScreen === part && (!native || Math.abs(el.currentTime - at) > 0.15)) el.currentTime = at;
      return;
    }
    seekStart.current = { key: `${series}:${media}:${run + 1}:${part}`, t: at };
    (media === "get" ? setGetPart : setTrainPart)(part);
    setRun((n) => n + 1);
  }, [movieVoice?.seeks]);
  /** a movie layer's element (one callback per layer, so a render doesn't re-register it): kept for the clock, its
   *  part's length noted under its own card and movie */
  const refs = useRef(new Map<string, (el: HTMLVideoElement | null) => void>());
  const movieEl = (l: { key: string; series: number; kind: string; part: "in" | "loop" }) => {
    let cb = refs.current.get(l.key);
    if (!cb) {
      cb = (el) => {
        if (!el) {
          els.current.delete(l.key);
          refs.current.delete(l.key);
          return;
        }
        els.current.set(l.key, el);
        const note = () => el.duration && lengths.current.set(`${l.series}:${l.kind}:${l.part}`, el.duration);
        if (el.readyState >= HTMLMediaElement.HAVE_METADATA) note();
        else el.addEventListener("loadedmetadata", note, { once: true });
        watchNative(el as WebkitVideo, l);
      };
      refs.current.set(l.key, cb);
    }
    return cb;
  };
  /** the intro playing in place of its loop (an iPhone's full screen, below): its layer's key; and the layer its loop
   *  goes into back on the page, with that element */
  const loopInPlace = useRef<string | null>(null);
  const handoff = useRef<{ key: string; from: HTMLVideoElement } | null>(null);
  /** the movie into the system's player: the one wanted if it's loaded far enough (the one shown may be on its way
   *  out, an ended intro whose loop is loading, and its element going would end the full screen), else the one shown */
  nativeFull.current = () => {
    const wantedEl = els.current.get(wanted.key) as WebkitVideo | undefined;
    const el = wantedEl && wantedEl.readyState >= HTMLMediaElement.HAVE_METADATA ? wantedEl : (els.current.get(held.shown?.key ?? "") as WebkitVideo | undefined);
    if (!el?.webkitEnterFullscreen) return;
    el.addEventListener("webkitbeginfullscreen", () => playerSubs(el), { once: true });
    try {
      el.webkitEnterFullscreen();
    } catch {
      // (not loaded far enough yet)
    }
  };
  /**
   * The line's subtitles in the system's player, which shows none of the page's: a text track of one cue as long as any
   * movie, its text the phrase where the line's clock stands, put in as it changes (on a timer: the page's subtitles
   * tick on animation frames, which a page behind the player may not get). None while the page's subtitles are off;
   * taken down as the full screen ends (inline, Safari would draw the track over the picture too).
   */
  const playerSubs = (el: WebkitVideo) => {
    const track = [...el.textTracks].find((t) => t.label === PLAYER_SUBS) ?? el.addTextTrack("subtitles", PLAYER_SUBS, live.current.lang);
    track.mode = "showing";
    const clear = () => [...(track.cues ?? [])].forEach((c) => track.removeCue(c));
    let text = "";
    let line: { cue: string; detail: CardDetail | null; cues: VoiceSubCue[] } | null = null;
    const tick = () => {
      // (an element taken out while its player opened never says the full screen ended)
      if (!el.isConnected) return stop();
      const { subsOn: on, detail: d } = live.current;
      const v = gachaSound.activeVoice();
      let now = "";
      if (on && v?.series === series) {
        if (line?.cue !== v.cue || line.detail !== d) line = { cue: v.cue, detail: d, cues: voiceCuesFor(d, v.cue, card.m[0] ?? null) };
        const c = line.cues[cueAt(line.cues, gachaSound.voiceTime(v))];
        now = (c && ((live.current.lang === "en" && c.en) || c.ja)) ?? "";
      }
      if (now === text) return;
      text = now;
      clear();
      // (an empty cue between phrases: the system's player keeps drawing a cue taken out until another comes in)
      track.addCue(new VTTCue(0, 86400, text));
    };
    const stop = () => {
      clearInterval(timer);
      el.removeEventListener("webkitendfullscreen", stop);
      clear();
      track.mode = "disabled";
    };
    clear();
    const timer = setInterval(tick, 100);
    tick();
    el.addEventListener("webkitendfullscreen", stop);
  };
  /**
   * An iPhone's full screen, the movie in the system's player (fullscreen.ts): its controls hold and play the line with
   * it, and it plays on into its loop in the same element, the intro's ended (a new element would end the full screen,
   * and only a tap can start one). A drag on the system's bar (or a 10 s skip) moves the line with it, as the page's
   * bar does: the movie's time on the line's clock (clockAt); the loop's own wrap back to its start isn't one, the
   * clock leads the movie. Back on the page, the loop goes into its own layer from where it is, and the movie onto the
   * line's clock.
   */
  const watchNative = (el: WebkitVideo, l: { key: string; series: number; kind: string; part: "in" | "loop" }) => {
    el.addEventListener("pause", () => {
      const v = lineOf(l.kind);
      // (an intro reaching its end pauses too, just before it ends)
      if (el.webkitDisplayingFullscreen && !el.ended && v && !v.paused) gachaSound.pause();
    });
    el.addEventListener("play", () => {
      if (el.webkitDisplayingFullscreen && lineOf(l.kind)?.paused) gachaSound.play();
    });
    // where it was before a seek, to tell the loop's wrap (from its last quarter second or so to its start) from a drag
    let was = 0;
    el.addEventListener("timeupdate", () => {
      if (!el.seeking) was = el.currentTime;
    });
    el.addEventListener("seeked", () => {
      const from = was;
      was = el.currentTime;
      const v = lineOf(l.kind);
      if (!el.webkitDisplayingFullscreen || !v) return;
      const loop = l.part === "loop" || loopInPlace.current === l.key;
      if (loop && el.currentTime < 0.5 && from > el.duration - 0.6) return;
      const pos = gachaSound.position();
      const t = live.current.clockAt(loop ? "loop" : "in", el.currentTime, pos);
      if (Math.abs(t - pos) > 0.3) gachaSound.seek(t);
    });
    el.addEventListener("webkitendfullscreen", () => {
      const { pointAt: point, run: r } = live.current;
      const v = lineOf(l.kind);
      if (loopInPlace.current === l.key) {
        loopInPlace.current = null;
        const key = `${l.series}:${l.kind}:${r + 1}:loop`;
        seekStart.current = { key, t: el.currentTime };
        // (it plays on while the new layer loads: that one takes its time from it as it's shown)
        handoff.current = { key, from: el };
        (l.kind === "get" ? setGetPart : setTrainPart)("loop");
        setRun((n) => n + 1);
      } else if (v && !v.ended) {
        const p = point(gachaSound.position());
        if (p.part === l.part && Math.abs(el.currentTime - p.at) > 0.15) el.currentTime = p.at;
      }
      if (v && !v.paused && el.paused) void el.play().catch(() => {});
    });
  };
  /** the intro has ended: on to the loop (in the same element in an iPhone's full screen) */
  const introEnded = (l: { key: string; series: number; kind: "get" | "training" }, isWanted: () => boolean) => {
    if (!isWanted()) return;
    const el = els.current.get(l.key) as WebkitVideo | undefined;
    if (!el?.webkitDisplayingFullscreen) return (l.kind === "get" ? setGetPart : setTrainPart)("loop");
    loopInPlace.current = l.key;
    el.addEventListener("loadedmetadata", () => el.duration && lengths.current.set(`${l.series}:${l.kind}:loop`, el.duration), { once: true });
    el.loop = true;
    el.src = assetUrl(l.kind === "get" ? getMovie(l.series, "loop") : trainingMovie(l.series, "loop"));
    void el.play().catch(() => {});
  };
  /** a movie layer shown: on the line's clock (a part loaded by a seek, or one that loaded while the clock ran on, is
   *  put where the clock is now), and held if the line is held */
  const movieReady = (key: string, part: "in" | "loop", onReady: () => void) => () => {
    onReady();
    const el = els.current.get(key);
    const { movieVoice: v, pointAt: point } = live.current;
    const carry = handoff.current?.key === key ? handoff.current.from : null;
    if (carry) handoff.current = null;
    if (el && carry && !v) el.currentTime = carry.currentTime;
    if (!el || !v) return;
    const p = point(gachaSound.position());
    if (p.part === part && Math.abs(el.currentTime - p.at) > 0.15) el.currentTime = p.at;
    if (v.paused) el.pause();
  };
  const startFor = (key: string) => (seekStart.current?.key === key ? seekStart.current.t : 0);
  return (
    <div
      ref={boxRef}
      data-picture
      className={`relative flex w-full touch-pan-y items-center justify-center overflow-hidden bg-black ${full ? "h-full" : "aspect-[1280/830] lg:rounded-xl"}`}
      {...pointer}
      onPointerDown={(e) => {
        swiped.current = false;
        mousePress.current = e.pointerType === "mouse";
        if (e.pointerType !== "mouse" && !full) swipe.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerUp={(e) => {
        const s = swipe.current;
        swipe.current = null;
        if (!s) return;
        const dx = e.clientX - s.x;
        if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(e.clientY - s.y)) {
          swiped.current = true;
          const to = dx < 0 ? next : prev;
          if (to) onOpen(to);
        }
      }}
      onPointerCancel={() => (swipe.current = null)}
      onClick={(e) => {
        if (swiped.current || (e.target as HTMLElement).closest(CONTROLS)) return;
        onTap?.(mousePress.current);
      }}
    >
      {/* the blurred art behind a movie (the art itself covers the stage), going with the picture on screen */}
      {(held.shown ?? wanted).kind !== "art" || wanted.kind !== "art" ? (
        <img src={assetUrl(fullArt((held.shown ?? wanted).art))} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-xl" />
      ) : null}
      <HeldLayers
        held={held}
        render={(l, { onReady, onProgress, isWanted }) =>
          l.kind === "art" ? (
            <StageArt id={l.id} alt={l.name} onReady={onReady} />
          ) : l.kind === "home" ? (
            <ViewVideo src={assetUrl(homeMovie(l.id))} loop className={video} elRef={(el) => (el ? els.current.set(l.key, el) : els.current.delete(l.key))} onReady={onReady} onProgress={onProgress} />
          ) : l.kind === "get" ? (
            <ViewVideo
              src={assetUrl(getMovie(l.series, l.part))}
              loop={l.part === "loop"}
              className={video}
              startAt={startFor(l.key)}
              elRef={movieEl(l)}
              // the movie's clock starts (the card's get voice 5 s in, as the pull plays it; gachaSound.movieStarted)
              onPlaying={() => l.part === "in" && gachaSound.movieStarted()}
              onEnded={() => l.part === "in" && introEnded(l, isWanted)}
              onReady={movieReady(l.key, l.part, onReady)}
              onProgress={onProgress}
            />
          ) : (
            <ViewVideo
              src={assetUrl(trainingMovie(l.series, l.part))}
              loop={l.part === "loop"}
              className={video}
              startAt={startFor(l.key)}
              elRef={movieEl(l)}
              // the movie's clock starts from the first part's start (its line 4 s or 1 s in; gachaSound.trainingMovieStarted)
              onPlaying={() => l.part === (trainingStartsLoop ? "loop" : "in") && gachaSound.trainingMovieStarted()}
              onEnded={() => l.part === "in" && introEnded(l, isWanted)}
              onReady={movieReady(l.key, l.part, onReady)}
              onProgress={onProgress}
            />
          )
        }
      />
      {/* just above the bottom row of controls */}
      <HeroVoiceSubtitles series={series} detail={detail} defaultCid={card.m[0] ?? null} lang={lang} enabled={subsOn} lift={54} /* above the picture's row of controls */ fullscreen={full} />
      <CornerLoading waiting={held.waiting} progress={held.progress} className="right-3 top-3" />
      {children}
    </div>
  );
}

/** The member's symbol as the game's card detail draws it (icon_charasymbol), or her badge where the game has none
 * (Sachi; scripts/export_card_icons.py exports the rest). */
function MemberSymbol({ chara }: { chara: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [chara]);
  return failed ? <MemberBadge characterId={chara} size={20} decorative /> : <img src={assetUrl(memberSymbol(chara))} alt="" onError={() => setFailed(true)} className="h-5 w-5" />;
}

function Tag({ icon, children }: { icon?: string; children: ReactNode }) {
  return (
    <span className={`inline-flex h-8 items-center gap-1.5 rounded-full border border-line pr-3 font-jp text-xs text-fg/90 ${icon ? "pl-1.5" : "pl-3"}`}>
      {icon && <img src={assetUrl(icon)} alt="" className="h-5 w-5 object-contain" />}
      {children}
    </span>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="mb-2.5 flex items-center gap-2 font-jp text-[15px] font-medium">
        {title}
        {action && <span className="ml-auto">{action}</span>}
      </h2>
      {children}
    </section>
  );
}

function FragmentRow({ dt, dd }: { dt: string; dd: string }) {
  return (
    <>
      <dt className="text-muted">{dt}</dt>
      <dd>{dd}</dd>
    </>
  );
}

function Text({ parts }: { parts: { text: string; num: boolean }[] }) {
  return (
    <>
      {parts.map((t, i) => (t.num ? <span key={i} className="font-medium text-action">{t.text}</span> : <span key={i}>{t.text}</span>))}
    </>
  );
}

function SkillRow({ kind, skill, skey, level, detail, lang, none }: { kind: string; skill?: CardSkill; skey: string | null; level: number; detail: CardDetail; lang: Lang; none: string }) {
  if (!skill || !skey) {
    return (
      <li className="flex gap-3 border-b border-line py-3 last:border-0">
        <span className="h-11 w-11 shrink-0" />
        <div>
          <div className="font-jp text-[11px] text-muted">{kind}</div>
          <div className="font-jp text-sm text-muted">{none}</div>
        </div>
      </li>
    );
  }
  const lv = Math.min(level, skillLevels(skill));
  const ap = apAt(skill, lv);
  const en = lang === "en" ? englishAt(detail, skey, lv) : null;
  const ai = !!en && !!detail.en?.skills[skey]?.a;
  return (
    <li className="flex gap-3 border-b border-line py-3 last:border-0">
      {skill.i ? <img src={assetUrl(skillIcon(skill.i))} alt="" loading="lazy" className="h-11 w-11 shrink-0 object-contain" /> : <span className="h-11 w-11 shrink-0" />}
      <div className="min-w-0">
        <div className="font-jp text-[11px] text-muted">{kind}</div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-jp text-sm font-medium">
          {en?.name ?? skill.n}
          {!!ap && <span className="rounded-full bg-action-gradient px-2 py-px font-sans text-[11px] font-medium text-white">AP {ap}</span>}
          {ai && <span className="rounded-full border border-line px-2 py-px font-sans text-[11px] font-medium text-muted">AI</span>}
        </div>
        {en && <div className="font-jp text-[11px] text-muted">{skill.n}</div>}
        <p className="mt-1 font-jp text-[13px] leading-relaxed text-fg/85">
          <Text parts={en ? en.parts : textParts(textAt(skill, lv))} />
        </p>
        {en && (
          <p className="mt-0.5 font-jp text-[11px] leading-relaxed text-muted">
            <Text parts={textParts(textAt(skill, lv))} />
          </p>
        )}
      </div>
    </li>
  );
}

function SkillCredit({ mode, src, ai }: { mode: "sis" | "rg"; src?: string[]; ai: boolean }) {
  // School Idol Stage skills are the site's own English ("s", #547); the rhythm game's are linkura's; card titles kachagain's
  // and Idol Story's (data_cache/card_titles_en.json). The site's own English, and its fills ("e"), were written with AI:
  // those skills say AI next to their name
  const hasLinkura = mode === "rg" && !!src?.includes("l");
  const link = "text-action underline underline-offset-2";
  return (
    <p className="mt-2 text-[11px] text-muted">
      English card titles from{" "}
      <a href="https://kachagain.com/linklike/cards.php" target="_blank" rel="noreferrer" className={link}>kachagain</a>
      {" and "}
      <a href="https://idol.st/LinkLike/cards/" target="_blank" rel="noreferrer" className={link}>Idol Story</a>
      {hasLinkura && (
        <>
          ; skill text from{" "}
          <a href="https://github.com/idol-bbq-utils/linkura-master-translation" target="_blank" rel="noreferrer" className={link}>linkura-master-translation</a>
          , with the game's numbers
        </>
      )}
      .{ai && " Skills marked AI were translated with AI and may have mistakes."}
    </p>
  );
}

/** The card's voice lines: one plays at a time on gachaSound's voice channel, so a tapped line takes over from a movie's
 *  (fading it out) and is subtitled over the picture; the movie's own line shows here too. A row's button pauses and
 *  plays its line (a movie's with its movie), as the play bar on the picture does. */
function Voices({ series, detail, defaultCid, lang, p }: { series: number; detail: CardDetail; defaultCid: number | null; lang: Lang; p: (typeof PAGE_TEXT)["ja"] | (typeof PAGE_TEXT)["en"] }) {
  const { active, cues, cueIdx, barRef } = useActiveVoiceSub(series, detail, defaultCid);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  useEffect(() => setExpanded(new Set()), [series]);
  const playing = active?.cue ?? null;
  // the line's file isn't in yet (its length comes with it)
  const loading = !!active && !active.length;
  const toggle = (v: [string, string | null, 1?]) => {
    if (playing !== v[0]) gachaSound.playCardVoice(series, voiceUrl(series, v), v[0]);
    else gachaSound.toggle();
  };
  const toggleExpand = (cue: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(cue)) next.delete(cue);
      else next.add(cue);
      return next;
    });
  };
  const hasJa = !!detail.voiceText && Object.keys(detail.voiceText).length > 0;
  const humanSet = new Set(detail.voiceEnHuman ?? []);
  const textCues = detail.voices!.filter((v) => !!(detail.voiceText?.[v[0]] || (lang === "en" && detail.voiceEn?.[v[0]]))).map((v) => v[0]);
  const allExpanded = textCues.length > 0 && textCues.every((c) => expanded.has(c));
  return (
    <Section
      title={p.voices}
      action={
        textCues.length > 0 ? (
          <button
            type="button"
            onClick={() => setExpanded(allExpanded ? new Set() : new Set(textCues))}
            className={`font-jp text-xs text-action hover:underline ${FOCUS}`}
          >
            {allExpanded ? p.collapseAll : p.expandAll}
          </button>
        ) : undefined
      }
    >
      <ul className="space-y-1.5">
        {detail.voices!.map((v) => {
          const on = playing === v[0];
          const isOpen = expanded.has(v[0]);
          const len = detail.voiceLen?.[v[0]];
          const ja = detail.voiceText?.[v[0]];
          const en = lang === "en" ? detail.voiceEn?.[v[0]] : undefined;
          const isHuman = !!en && humanSet.has(v[0]);
          const hasBody = !!(ja || en);
          return (
            <li key={v[0]} className={`overflow-hidden rounded-lg bg-surface transition ${on ? "ring-1 ring-action" : ""}`}>
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => toggle(v)}
                  aria-pressed={on}
                  aria-busy={(on && loading) || undefined}
                  className={`relative flex h-11 min-w-0 flex-1 items-center gap-2.5 px-2.5 text-left font-jp text-xs hover:bg-[#182131] ${FOCUS}`}
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-action-gradient text-white" aria-hidden>
                    {on && gachaSound.waiting(active) ? <LoaderCircle size={12} className="animate-spin" /> : on && active?.playing ? <Pause size={11} className="fill-white" /> : <Play size={11} className="ml-px fill-white" />}
                  </span>
                  {/* its file still coming in: a thin download line along the row */}
                  {on && loading && <LineDownload />}
                  <span className="min-w-0 flex-1 truncate font-medium">{p.voiceName(v[0], v[1])}</span>
                  {en && (
                    <span className={`shrink-0 rounded px-1.5 py-px font-sans text-[10px] ${isHuman ? "bg-action/15 text-action" : "bg-white/5 text-muted"}`}>
                      {isHuman ? "LLLL Voices" : "AI"}
                    </span>
                  )}
                  {len !== undefined && <span className="shrink-0 font-sans text-[11px] tabular-nums text-muted">{fmtLength(len)}</span>}
                </button>
                {hasBody && (
                  <button
                    type="button"
                    onClick={() => toggleExpand(v[0])}
                    aria-expanded={isOpen}
                    aria-label={isOpen ? p.hideText : p.showText}
                    title={isOpen ? p.hideText : p.showText}
                    className={`flex h-11 w-10 shrink-0 items-center justify-center border-l border-line/50 text-muted hover:bg-[#182131] hover:text-fg ${FOCUS}`}
                  >
                    <ChevronDown size={15} className={`transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`} />
                  </button>
                )}
              </div>
              {hasBody && (
                <VoiceRowBody
                  cues={on ? cues : []}
                  active={on}
                  expanded={isOpen}
                  cueIdx={on ? cueIdx : -1}
                  barRef={barRef}
                  ja={ja}
                  en={en}
                  lang={lang}
                  defaultCid={defaultCid}
                  source={
                    en
                      ? isHuman
                        ? { kind: "human", href: `https://ginkle.top/card/${series}/` }
                        : { kind: "ai" }
                      : undefined
                  }
                />
              )}
            </li>
          );
        })}
      </ul>
      {lang === "ja" && hasJa && <p className="mt-2 font-jp text-[11px] text-muted">{p.voiceCredit}</p>}
    </Section>
  );
}

type BannerInfo = { title: string; start: string | null; end: string | null };

function BannerLink({ g, b, href, lang }: { g: number; b?: BannerInfo; href: (g: number) => string; lang: Lang }) {
  return (
    <a href={href(g)} title={b?.title} className={`block min-w-0 rounded-lg ${FOCUS}`}>
      <img src={assetUrl(`/assets/gacha/banner/${g}.webp`)} alt={b?.title ?? String(g)} loading="lazy" className="block w-full rounded-lg" style={{ aspectRatio: "480 / 168" }} />
      {b?.start && <span className="mt-0.5 block truncate font-sans text-[11px] text-muted">{fmtDate(b.start, lang)}{b.end ? ` – ${fmtDate(b.end, lang)}` : " –"}</span>}
    </a>
  );
}

function BannerList({ label, ids, titles, href, lang }: { label: string; ids: number[]; titles: Map<number, BannerInfo>; href: (g: number) => string; lang: Lang }) {
  if (!ids.length) return null;
  return (
    <div className="mt-3">
      <div className="mb-1 font-jp text-xs text-muted">{label}</div>
      <div className="grid grid-cols-2 gap-2">
        {ids.map((g) => (
          <BannerLink key={g} g={g} b={titles.get(g)} href={href} lang={lang} />
        ))}
      </div>
    </div>
  );
}

function PoolList({ label, more, ids, titles, href, lang }: { label: string; more: (n: number) => string; ids: number[]; titles: Map<number, BannerInfo>; href: (g: number) => string; lang: Lang }) {
  const [open, setOpen] = useState(false);
  const shown = open ? ids : ids.slice(0, 4);
  return (
    <div className="mt-3">
      <div className="mb-1 font-jp text-xs text-muted">{label}</div>
      <div className="grid grid-cols-2 gap-2">
        {shown.map((g) => (
          <BannerLink key={g} g={g} b={titles.get(g)} href={href} lang={lang} />
        ))}
      </div>
      {ids.length > shown.length && (
        <button type="button" onClick={() => setOpen(true)} className={`mt-1.5 min-h-8 font-jp text-xs text-action underline underline-offset-2 ${FOCUS}`}>
          {more(ids.length - shown.length)}
        </button>
      )}
    </div>
  );
}

function Tickets({ label, more, tickets, lang }: { label: string; more: (n: number) => string; tickets: NonNullable<CardDetail["tickets"]>; lang: Lang }) {
  const [open, setOpen] = useState(false);
  const shown = open ? tickets : tickets.slice(0, 3);
  return (
    <div className="mt-3">
      <div className="mb-1 font-jp text-xs text-muted">{label}</div>
      <ul className="space-y-1 font-jp text-xs text-fg/90">
        {shown.map((t) => (
          <li key={t.name + t.from}>
            {(lang === "en" && t.en ? t.en : t.name).replace(/\u00a0/g, " ")}{" "}
            <span className="whitespace-nowrap font-sans text-[11px] text-muted">
              {fmtDate(t.from, lang)} –{t.to ? ` ${fmtDate(t.to, lang)}` : ""}
            </span>
          </li>
        ))}
      </ul>
      {tickets.length > shown.length && (
        <button type="button" onClick={() => setOpen(true)} className={`mt-1 min-h-8 font-jp text-xs text-action underline underline-offset-2 ${FOCUS}`}>
          {more(tickets.length - shown.length)}
        </button>
      )}
    </div>
  );
}

/** The member's other cards in a sideways row (a swipe), with paging arrows for a mouse, which can't (EdgeArrows). */
function MemberStrip({ list, current, cards, lang, onOpen, labels }: { list: number[]; current: number; cards: CardsFile; lang: Lang; onOpen: (s: number) => void; labels: [string, string] }) {
  const [row, setRow] = useState<HTMLUListElement | null>(null);
  const paging = useEdgeEnds(row);
  useEffect(() => {
    const el = row?.querySelector<HTMLElement>("[aria-current=true]");
    if (el && row) scrollCarouselTo(row, el, "center", false);
  }, [row, current]);
  return (
    <div className="relative">
      {/* the arrows sit on the cards' middle (84 px wide at 512:704 is 115 high), not the names under them */}
      <EdgeArrows ends={paging.ends} page={paging.page} labels={labels} className="top-[58px] -translate-y-1/2" />
      <ul ref={setRow} className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
        {list.map((s) => {
          const c = cards.cards[s];
          const label = cardTitle(c, lang);
          return (
            <li key={s} className="w-[84px] shrink-0">
              <button type="button" onClick={() => onOpen(s)} aria-current={s === current} title={`${c.r} ${label}`} className={`block w-full text-left ${FOCUS}`}>
                <span className={`relative block overflow-hidden rounded-md ring-2 ${s === current ? "ring-action" : "ring-transparent"}`} style={{ aspectRatio: "512 / 704" }}>
                  <img src={assetUrl(listThumb(s, c))} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                  <img src={assetUrl(frameOf(c))} alt="" loading="lazy" className="absolute inset-0 h-full w-full" />
                  <CardCorner sk={c.sk} mood={c.mo} ap={c.ap} />
                </span>
                <span className="mt-1 block truncate font-jp text-[11px] text-fg/85">{label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * The art full screen, pinch-zoomable (the browser's own zoom on the image), and turnable a quarter at a time (the button
 * or R): it turns clockwise over 0.35 s, its size following so it always fits the screen (on its side, the image's width
 * is held to the screen's height). A vertical card's art (BR: stored a quarter turn round) opens upright. The card's
 * voice lines come with it, as on the picture: the line list and subtitles buttons at the bottom right, the play bar
 * beside them while a line is on (shown and hidden as the picture's is; a tap on the art shows or hides it, a tap
 * around it brings a hidden one back before it closes the view), the line subtitled over them.
 */
function Zoom({ src, alt, close, rotateLabel, upright, onClose, voice, lang, buttons, subtitles, menuOpen }: {
  src: string;
  alt: string;
  close: string;
  rotateLabel: string;
  upright: boolean;
  onClose: () => void;
  /** the card's line on the voice channel */
  voice: ActiveVoice | null;
  lang: Lang;
  /** the line list and subtitles buttons (`bump` keeps this view's bar up) */
  buttons: (bump: () => void) => ReactNode;
  subtitles: ReactNode;
  /** the line list is open (out of its button, in `buttons`) */
  menuOpen: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const bar = useBarShown(voice, menuOpen);
  const mousePress = useRef(false);
  // degrees turned so far: it only ever adds a quarter, so the turn always animates clockwise
  const [turn, setTurn] = useState(upright ? 90 : 0);
  const sideways = turn % 180 !== 0;
  // the screen and the image's shape: the picture keeps its upright fit and one transform carries the turn and the scale
  // to the sideways fit, so the two move together (sizes that animate on their own overshoot the screen mid-turn)
  const [view, setView] = useState({ w: innerWidth, h: innerHeight });
  const [aspect, setAspect] = useState(1280 / 830);
  useEffect(() => {
    const on = () => setView({ w: innerWidth, h: innerHeight });
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  const fitW = Math.min(view.w, view.h * aspect); // upright: the width it gets
  const sideW = Math.min(view.h, view.w * aspect); // on its side: its width runs up the screen
  const scale = sideways ? sideW / fitW : 1;
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "r" || e.key === "R") setTurn((t) => t + 90);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={alt} data-picture className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black outline-none" onClick={() => (voice && !bar.shown ? bar.bump() : onClose())} {...bar.pointer(true)}>
      <img
        src={src}
        alt={alt}
        onPointerDown={(e) => (mousePress.current = e.pointerType === "mouse")}
        onClick={(e) => {
          e.stopPropagation();
          // (a click only shows it: the next mouse move would bring it straight back)
          if (voice) (mousePress.current || !bar.shown ? bar.bump() : bar.hide());
        }}
        onLoad={(e) => e.currentTarget.naturalHeight && setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
        className="max-w-none transition-transform duration-[350ms] ease-out motion-reduce:transition-none"
        style={{ touchAction: "pinch-zoom", width: fitW, height: fitW / aspect, transform: `rotate(${turn}deg) scale(${scale})` }}
      />
      <div data-picture-top className="fixed right-3 top-[max(12px,env(safe-area-inset-top))] flex gap-2">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setTurn((t) => t + 90);
          }}
          aria-label={rotateLabel}
          title={`${rotateLabel} (R)`}
          className={`flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white ${FOCUS}`}
        >
          <RotateCw size={18} />
        </button>
        <button type="button" onClick={onClose} aria-label={close} title={close} className={`flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white ${FOCUS}`}>
          <X size={18} />
        </button>
      </div>
      {/* the subtitle just above the row, both clear of an iPhone's home bar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 bottom-[max(0.625rem,env(safe-area-inset-bottom))]">{subtitles}</div>
      {/* hidden, the row only fades out: its buttons stay in the tab order (a key brings it back). Only the bar and the
          buttons take a tap: the black either side of them still closes the view */}
      <div
        className={`pointer-events-none absolute inset-x-2.5 bottom-[max(0.625rem,env(safe-area-inset-bottom))] z-30 flex items-center justify-end gap-1.5 transition-opacity duration-200 ${voice && !bar.shown ? "opacity-0" : "[&>*]:pointer-events-auto"}`}
        onClick={(e) => e.stopPropagation()}
        {...bar.focus}
      >
        {voice && <VoiceBar voice={voice} lang={lang} onInteract={bar.bump} className={BAR_CLASS} />}
        <div className="flex shrink-0 gap-1.5">{buttons(bar.bump)}</div>
      </div>
    </div>
  );
}
