import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Captions, ChevronDown, ChevronLeft, ChevronRight, Expand, Pause, Play, RotateCcw, RotateCw, Sparkles, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { GameRange } from "../components/GameRange";
import { MemberBadge } from "../components/MemberBadge";
import { EdgeArrows, useEdgeEnds } from "../components/EdgeArrows";
import { scrollCarouselTo } from "../components/scrollCarousel";
import { useEscape } from "./escape";
import type { GachaIndex } from "./catalog";
import { NAMES_EN } from "./listState";
import { CardCorner } from "./CardCorner";
import { cardTitle, frameOf, fullArt, getMovie, homeFor, homeMovie, RARITY_ORDER, RARITY_TEXT, thumb, listThumb, type CardEntry, type CardsFile } from "./cards";
import { isVertical, Segmented } from "./CardViewer";
import { gachaSound } from "./sound";
import { HeroVoiceSubtitles, useActiveVoiceSub, VoiceRowBody } from "./CardVoiceSubtitles";
import { obtainedAt } from "./cardList";
import { CornerLoading, HeldLayers, useHeldView, useImageReady, ViewVideo } from "./cardMedia";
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
  voiceUrl,
  type CardDetail,
  type CardSkill,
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

export const PAGE_TEXT = {
  ja: {
    back: "カード一覧", prev: "前のカード", next: "次のカード", zoom: "拡大", close: "閉じる", rotate: "回転", replay: "最初から再生", subs: "字幕",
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
    back: "Cards", prev: "Previous card", next: "Next card", zoom: "Full screen", close: "Close", rotate: "Rotate", replay: "Replay", subs: "Subtitles",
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

export function CardPage({ series, cards, index, lang, save, list, onBack, onOpen, onMember, gachaHref, header }: {
  series: number;
  cards: CardsFile;
  index: GachaIndex | null;
  lang: Lang;
  save?: GachaSave;
  /** the list as filtered, for prev / next */
  list: number[];
  onBack: () => void;
  onOpen: (series: number) => void;
  /** the list filtered to a member */
  onMember: (member: number) => void;
  gachaHref: (g: number) => string;
  /** the language button and anything else for the header's right end */
  header?: ReactNode;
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
  const [trainMode, setTrainMode] = useState<"training" | "message">("training");
  const [zoom, setZoom] = useState(false);
  const [movieFs, setMovieFs] = useState(false);
  const [subsOn, setSubsOn] = useState(true);
  const [replayRun, setReplayRun] = useState(0);
  useEscape(() => setZoom(false), zoom);
  useEscape(() => setMovieFs(false), movieFs);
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
    setMovieFs(false);
    setStageIdx(-1);
    setLevel(0);
    setSkillLv(0);
    gachaSound.endMoment(0.15);
    gachaSound.endTrainingMoment(0.15);
    gachaSound.stopCardVoice(0.12);
    scrollTo({ top: 0 });
  }, [series]);
  useEffect(
    () => () => {
      gachaSound.endMoment(0.1);
      gachaSound.endTrainingMoment(0.1);
      gachaSound.stopCardVoice(0.1);
    },
    [],
  );

  // the get movie's sound, as the gacha popup plays it: the pull's BGM under the movie and the card's get voice
  // (gacha_0002, 5 s into the intro; gachaSound.startMoment / endMoment, src/gacha/sound.ts). A tap on the page's Get
  // movie plays it even with the gacha's sound off: its mute button isn't on this page
  useEffect(() => {
    if (media !== "get") return;
    gachaSound.startMoment(series, { forceAudio: true });
    return () => gachaSound.endMoment(0.22);
  }, [media, series, replayRun]);

  // the training movie's corresponding voice (`TrainingMovieAnimationSceneController.StartTrainingVideo`, 5.1.0
  // RVA 0x4220524): EvolveTimes 1 plays `picture_ur_training_<series>_in` -> `_loop` + `training_0001` at 4 s
  // (1 s delay + 3 s cover fade); EvolveTimes 2 plays `_loop` + `message_0001` (cards with only `message_0001`,
  // e.g. BR/LR/DR, play `_in` -> `_loop` + `message_0001`).
  const trainingVoice = detail?.voices?.find((v) => v[0] === "training_0001") ?? null;
  const messageVoice = detail?.voices?.find((v) => v[0] === "message_0001") ?? null;
  const hasBothTrainVoices = !!(trainingVoice && messageVoice);
  const effectiveTrainMode: "training" | "message" = hasBothTrainVoices
    ? trainMode
    : trainingVoice
      ? "training"
      : messageVoice
        ? "message"
        : "training";
  const trainingStartsLoop = hasBothTrainVoices && effectiveTrainMode === "message";

  useEffect(() => {
    if (media !== "training") return;
    const v = effectiveTrainMode === "message" ? messageVoice : trainingVoice;
    if (!v) {
      gachaSound.endTrainingMoment(0.22);
      return;
    }
    const delayS = trainingStartsLoop ? 1.0 : 4.0;
    gachaSound.startTrainingMoment(series, voiceUrl(series, v), v[0], delayS);
    return () => gachaSound.endTrainingMoment(0.22);
  }, [media, series, effectiveTrainMode, trainingVoice, messageVoice, trainingStartsLoop, replayRun]);

  const replayMovie = useCallback(() => {
    if (media === "get" || media === "training") gachaSound.unlock(true);
    setReplayRun((n) => n + 1);
  }, [media]);

  // the training movie's line (TrainingMovieAnimationSceneController.StartTrainingVideo, 5.1.0 RVA 0x4220524):
  // EvolveTimes 1 plays picture_ur_training_<series>_in, then _loop, with training_0001 4 s in (a 1 s wait and the
  // cover's 3 s fade); EvolveTimes 2 plays _loop with message_0001 1 s in. A card with only message_0001 plays it as
  // the first
  const trainingVoice = detail?.voices?.find((v) => v[0] === "training_0001") ?? null;
  const messageVoice = detail?.voices?.find((v) => v[0] === "message_0001") ?? null;
  const bothTrainVoices = !!(trainingVoice && messageVoice);
  const trainVoice = bothTrainVoices ? (trainMode === "message" ? messageVoice : trainingVoice) : (trainingVoice ?? messageVoice);
  const trainingStartsLoop = bothTrainVoices && trainMode === "message";
  useEffect(() => {
    if (media !== "training" || !trainVoice) return;
    gachaSound.startTrainingMoment(series, voiceUrl(series, trainVoice), trainVoice[0], trainingStartsLoop ? 1 : 4);
    return () => gachaSound.endTrainingMoment(0.22);
  }, [media, series, trainVoice, trainingStartsLoop]);

  const pos = list.indexOf(series);
  const prev = pos > 0 ? list[pos - 1] : null;
  const next = pos >= 0 && pos < list.length - 1 ? list[pos + 1] : null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || (e.target as HTMLElement)?.closest("input, textarea, [role=slider]")) return;
      if (zoom || movieFs) return;
      if (e.key === "ArrowLeft" && prev) onOpen(prev);
      else if (e.key === "ArrowRight" && next) onOpen(next);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [prev, next, onOpen, zoom, movieFs]);

  const maxStats = useMemo(() => {
    const m = [0, 0, 0, 0];
    for (const c of Object.values(cards.cards)) c.x?.forEach((v, i) => (m[i] = Math.max(m[i], v)));
    return m;
  }, [cards]);
  const memberCards = useMemo(() => {
    if (!card) return [];
    return Object.entries(cards.cards)
      .filter(([, c]) => c.m.includes(card.m[0]))
      .sort(([a, ca], [b, cb]) => RARITY_ORDER.indexOf(ca.r) - RARITY_ORDER.indexOf(cb.r) || Number(a) - Number(b))
      .map(([s]) => Number(s));
  }, [cards, card]);

  if (!card) return null;
  const artId = after ? card.art[card.art.length - 1] : card.art[0];
  const hasAfter = card.art.length > 1;
  const stages = detail?.stages ?? [];
  const stage = stages[stageIdx < 0 ? stages.length - 1 : stageIdx];
  const lv = stage ? (level && level >= stage.lv[0] && level <= stage.lv[1] ? level : stage.lv[1]) : 0;
  // (an LR's first stage counts from level 0, GetLevelBoundaries; a card's lowest level is 1)
  const memberName = (m: number) => (lang === "en" ? NAMES_EN[m] : (cards.members[m] ?? "").replace(/\s+/g, ""));
  const keys = stage ? (mode === "sis" ? stage.sis : stage.rg) : [];
  const shownSkills = keys.map((k) => (k ? detail?.skills[k] : undefined));
  const maxSkillLv = Math.max(1, ...shownSkills.map((s) => (s ? skillLevels(s) : 1)));
  const sLv = skillLv && skillLv <= maxSkillLv ? skillLv : maxSkillLv;
  const owned = save?.owned[series];
  const titles = new Map(index?.banners.map((b) => [b.id, b]) ?? []);
  const fb = card.fb ?? [];
  const pool = (card.pool ?? []).filter((g) => !fb.includes(g));
  const title = lang === "en" ? (detail?.en?.name ?? card.en ?? card.name) : card.name;
  const subTitle = lang === "en" && title !== card.name ? card.name : null;

  return (
    <div className="min-h-dvh bg-ink pb-[env(safe-area-inset-bottom)] text-fg" lang={lang}>
      <header className="sticky top-0 z-20 border-b border-line bg-ink/95 backdrop-blur">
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
        <div className="lg:col-start-1 lg:row-start-1">
          <Stage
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
            hasTrainingToggle={hasBothTrainVoices}
            fullscreen={movieFs && media !== "art"}
            onExitFullscreen={() => setMovieFs(false)}
            onReplay={media === "get" || media === "training" ? replayMovie : undefined}
            detail={detail}
            lang={lang}
            subsOn={subsOn}
            onToggleSubs={() => setSubsOn((v) => !v)}
            labels={{ close: p.close, replay: p.replay, subs: p.subs }}
          >
            {/* before / after training (the popup's Training segment), on the picture where the art or home movie has both */}
            {(media === "art" ? hasAfter : media === "home" && (card.home?.length ?? 0) > 1) && (
              <div className="absolute bottom-2.5 left-2.5 z-30 rounded-full bg-black/55 backdrop-blur">
                <Segmented
                  label={p.version}
                  value={after ? "after" : "before"}
                  options={[
                    { value: "before", label: p.before },
                    { value: "after", label: p.after },
                  ]}
                  onChange={(x) => setAfter(x === "after")}
                />
              </div>
            )}
            {/* training 1 (`training_0001` + intro->loop) vs voice message (`message_0001` + loop), where the card has both */}
            {media === "training" && hasBothTrainVoices && (
              <div className="absolute bottom-2.5 left-2.5 z-30 rounded-full bg-black/55 backdrop-blur">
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
              </div>
            )}
            {!(movieFs && media !== "art") && (
              <div className="absolute bottom-2.5 right-2.5 z-30 flex items-center gap-1.5">
                {detail?.voices && (
                  <button
                    type="button"
                    onClick={() => setSubsOn((v) => !v)}
                    aria-pressed={subsOn}
                    aria-label={p.subs}
                    title={p.subs}
                    className={`flex h-10 w-10 items-center justify-center rounded-full backdrop-blur transition ${FOCUS} ${
                      subsOn ? "bg-black/60 text-white hover:bg-black/75" : "bg-black/45 text-white/45 hover:bg-black/65 hover:text-white/80"
                    }`}
                  >
                    <Captions size={16} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (media === "art") setZoom(true);
                    else setMovieFs(true);
                  }}
                  aria-label={p.zoom}
                  title={p.zoom}
                  className={`flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur hover:bg-black/70 ${FOCUS}`}
                >
                  <Expand size={16} />
                </button>
              </div>
            )}
            <div className="absolute bottom-2.5 right-2.5 z-30 flex gap-1.5">
              {detail?.voiceText && (
                <button
                  type="button"
                  onClick={() => setSubsOn((on) => !on)}
                  aria-pressed={subsOn}
                  aria-label={p.subs}
                  title={p.subs}
                  className={`flex h-10 w-10 items-center justify-center rounded-full backdrop-blur ${subsOn ? "bg-black/55 text-white hover:bg-black/70" : "bg-black/40 text-white/45 hover:bg-black/60"} ${FOCUS}`}
                >
                  <Captions size={16} />
                </button>
              )}
              {media === "art" && (
                <button type="button" onClick={() => setZoom(true)} aria-label={p.zoom} title={p.zoom} className={`flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur hover:bg-black/70 ${FOCUS}`}>
                  <Expand size={16} />
                </button>
              )}
            </div>
          </Stage>
          {/* what the picture shows (the popup's Show segment): only where there's more than the art */}
          {!!(card.home?.length || card.movie || detail?.training) && (
            <div className="overflow-x-auto px-3 py-2.5 [scrollbar-width:none] lg:px-0">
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
        </div>

        {/* what it is */}
        <div className="px-3.5 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:px-0 lg:pb-10">
          <div className={`font-sans text-sm font-medium ${RARITY_TEXT[card.r] ?? "text-white/80"}`}>{card.r}</div>
          <h1 className="font-jp text-[22px] font-medium leading-snug">{title}</h1>
          {subTitle && <div className="font-jp text-sm text-muted">{subTitle}</div>}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            {card.m.map((m) => (
              <button key={m} type="button" onClick={() => onMember(m)} className={`flex min-h-8 items-center gap-1.5 rounded-md font-jp text-sm text-fg/90 hover:text-action ${FOCUS}`}>
                <MemberSymbol chara={m} />
                {memberName(m)}
              </button>
            ))}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {detail && <Tag icon={styleIcon(detail.style)}>{p.styles[detail.style]}</Tag>}
            {detail && <Tag icon={moodIcon(detail.mood)}>{p.moods[detail.mood]}</Tag>}
            {card.lt && <Tag>{STRINGS[lang].limiteds[card.lt]}</Tag>}
          </div>
          {save && <p className="mt-2 font-jp text-xs text-muted">{owned ? p.pulled(obtainedAt(owned)) : p.notPulled}</p>}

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
                {lang === "en" && detail?.en && <SkillCredit mode={mode} src={detail.en.src} />}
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

          {memberCards.length > 1 && (
            <Section title={p.memberCards(memberName(card.m[0]))} action={<button type="button" onClick={() => onMember(card.m[0])} className={`font-jp text-xs text-action ${FOCUS}`}>{p.all}</button>}>
              <MemberStrip list={memberCards} current={series} cards={cards} lang={lang} onOpen={onOpen} labels={[p.morePrev, p.moreNext]} />
            </Section>
          )}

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
      {zoom && <Zoom src={assetUrl(fullArt(artId))} alt={title} close={p.close} rotateLabel={p.rotate} upright={isVertical(card)} onClose={() => setZoom(false)} />}
    </div>
  );
}

const fmtDate = (iso: string, lang: Lang) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return lang === "en" ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : `${y}/${m}/${d}`;
};

function NavButton({ to, label, onOpen, children }: { to: number | null; label: string; onOpen: (s: number) => void; children: ReactNode }) {
  return (
    <button type="button" disabled={!to} onClick={() => to && onOpen(to)} aria-label={label} title={label} className={`flex h-11 w-10 shrink-0 items-center justify-center rounded-md text-muted enabled:hover:bg-surface enabled:hover:text-fg disabled:opacity-30 ${FOCUS}`}>
      {children}
    </button>
  );
}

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
 *
 * For movies (`home`, `get`, `training`), `fullscreen` promotes this exact container in-place into a full-viewport
 * overlay (plus Fullscreen API where supported), keeping video, BGM, voice audio, and synced subtitles running
 * continuously without restarting.
 */
function Stage({
  card,
  series,
  media,
  artId,
  homeId,
  prev,
  next,
  onOpen,
  replayRun,
  trainingStartsLoop,
  hasTrainingToggle,
  fullscreen,
  onExitFullscreen,
  onReplay,
  detail,
  lang,
  subsOn,
  onToggleSubs,
  labels,
  children,
}: {
  card: CardEntry;
  series: number;
  media: MediaKind;
  artId: number;
  /** the home movie for the chosen version (homeFor) */
  homeId: number | null;
  prev: number | null;
  next: number | null;
  onOpen: (s: number) => void;
  replayRun: number;
  trainingStartsLoop: boolean;
  hasTrainingToggle: boolean;
  fullscreen: boolean;
  onExitFullscreen: () => void;
  onReplay?: () => void;
  detail: CardDetail | null;
  lang: Lang;
  subsOn: boolean;
  onToggleSubs: () => void;
  labels: { close: string; replay: string; subs: string };
  children: ReactNode;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const hideTimer = useRef<number | null>(null);
  const [getPart, setGetPart] = useState<"in" | "loop">("in");
  const [trainPart, setTrainPart] = useState<"in" | "loop">(trainingStartsLoop ? "loop" : "in");
  // a movie starts at its opening part whenever it's picked again, switched between Training 1 / Voice message,
  // replayed, or the card changes (reset during render: no render shows the new choice at the old part)
  const [partsFor, setPartsFor] = useState(`${media}:${series}:${trainingStartsLoop ? 1 : 0}:${replayRun}`);
  // each pick of a movie is a new element, so it plays from its intro (a held, ended intro would be reused, frozen)
  const [run, setRun] = useState(0);
  if (partsFor !== `${media}:${series}:${trainingStartsLoop ? 1 : 0}:${replayRun}`) {
    setPartsFor(`${media}:${series}:${trainingStartsLoop ? 1 : 0}:${replayRun}`);
    setGetPart("in");
    setTrainPart(trainingStartsLoop ? "loop" : "in");
    setRun((n) => n + 1);
  }

  // Enter/exit native Fullscreen API where supported (desktop/Android), falling back seamlessly to fixed inset-0 (iOS)
  useEffect(() => {
    if (!fullscreen) {
      if (document.fullscreenElement === stageRef.current) void document.exitFullscreen?.().catch(() => {});
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const el = stageRef.current;
    let enteredNative = false;
    if (el && el.requestFullscreen && document.fullscreenElement !== el) {
      void el.requestFullscreen().catch(() => {});
    }
    const onFsChange = () => {
      if (document.fullscreenElement === el) enteredNative = true;
      else if (enteredNative) onExitFullscreen();
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("fullscreenchange", onFsChange);
      if (document.fullscreenElement === el) void document.exitFullscreen?.().catch(() => {});
    };
  }, [fullscreen, onExitFullscreen]);

  // Auto-hide fullscreen chrome after 3.5 s (tap toggles it back, YouTube/LiveViewer style)
  const bumpChrome = useCallback(() => {
    setChromeVisible(true);
    if (hideTimer.current !== null) clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setChromeVisible(false), 3500);
  }, []);
  useEffect(() => {
    if (!fullscreen) {
      setChromeVisible(true);
      if (hideTimer.current !== null) clearTimeout(hideTimer.current);
      return;
    }
    bumpChrome();
    return () => {
      if (hideTimer.current !== null) clearTimeout(hideTimer.current);
    };
  }, [fullscreen, bumpChrome]);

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
  const video = fullscreen ? "h-full w-full object-contain" : "h-full max-h-full w-auto max-w-full object-contain";
  const hasBottomToggle =
    media === "art"
      ? card.art.length > 1
      : media === "home"
        ? (card.home?.length ?? 0) > 1
        : media === "training" && hasTrainingToggle;
  // Clear bottom controls (inline corner buttons on phones & desktop, or fullscreen safe area + bottom pill)
  const subLift = fullscreen ? (hasBottomToggle && chromeVisible ? 68 : 28) : 54;

  return (
    <div className={fullscreen ? "aspect-[1280/830] w-full bg-black lg:rounded-xl" : undefined}>
      <div
        ref={stageRef}
        className={
          fullscreen
            ? "fixed inset-0 z-50 flex h-dvh w-screen items-center justify-center overflow-hidden bg-black pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]"
            : "relative flex aspect-[1280/830] w-full touch-pan-y items-center justify-center overflow-hidden bg-black lg:rounded-xl"
        }
        onClick={(e) => {
          if (!fullscreen) return;
          if ((e.target as HTMLElement).closest("button, [role=radiogroup]")) return;
          if (chromeVisible) {
            if (hideTimer.current !== null) clearTimeout(hideTimer.current);
            setChromeVisible(false);
          } else {
            bumpChrome();
          }
        }}
        onPointerMove={(e) => {
          if (fullscreen && e.pointerType === "mouse") bumpChrome();
        }}
        onPointerDown={(e) => {
          if (!fullscreen && e.pointerType !== "mouse") swipe.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerUp={(e) => {
          const s = swipe.current;
          swipe.current = null;
          if (!s || fullscreen) return;
          const dx = e.clientX - s.x;
          if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(e.clientY - s.y)) {
            const to = dx < 0 ? next : prev;
            if (to) onOpen(to);
          }
        }}
        onPointerCancel={() => (swipe.current = null)}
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
              <ViewVideo src={assetUrl(homeMovie(l.id))} loop className={video} onReady={onReady} onProgress={onProgress} />
            ) : l.kind === "get" ? (
              <ViewVideo
                src={assetUrl(getMovie(l.series, l.part))}
                loop={l.part === "loop"}
                className={video}
                // the card's get voice 5 s into the movie, as the pull plays it (gachaSound.movieStarted)
                onPlaying={() => l.part === "in" && gachaSound.movieStarted()}
                onEnded={() => l.part === "in" && isWanted() && setGetPart("loop")}
                onReady={onReady}
                onProgress={onProgress}
              />
            ) : (
              <ViewVideo
                src={assetUrl(trainingMovie(l.series, l.part))}
                loop={l.part === "loop"}
                className={video}
                onPlaying={() => (trainingStartsLoop ? l.part === "loop" : l.part === "in") && gachaSound.trainingMovieStarted()}
                onEnded={() => l.part === "in" && isWanted() && setTrainPart("loop")}
                onReady={onReady}
                onProgress={onProgress}
              />
            )
          }
        />
        <HeroVoiceSubtitles
          series={series}
          detail={detail}
          defaultCid={card.m[0] ?? null}
          lang={lang}
          enabled={subsOn}
          lift={subLift}
          fullscreen={fullscreen}
        />
        <CornerLoading waiting={held.waiting} progress={held.progress} className="right-3 top-3" />
        {fullscreen && (
          <div
            className={`fixed right-3 top-[max(12px,env(safe-area-inset-top))] z-30 flex gap-2 transition-opacity duration-200 ${
              chromeVisible ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
          >
            {onReplay && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  bumpChrome();
                  onReplay();
                }}
                aria-label={labels.replay}
                title={labels.replay}
                className={`flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur hover:bg-black/80 ${FOCUS}`}
              >
                <RotateCcw size={18} />
              </button>
            )}
            {detail?.voices && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  bumpChrome();
                  onToggleSubs();
                }}
                aria-pressed={subsOn}
                aria-label={labels.subs}
                title={labels.subs}
                className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur ${FOCUS} ${
                  subsOn ? "bg-black/60 text-white hover:bg-black/80" : "bg-black/45 text-white/45 hover:bg-black/70"
                }`}
              >
                <Captions size={18} />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onExitFullscreen();
              }}
              aria-label={labels.close}
              title={labels.close}
              className={`flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur hover:bg-black/80 ${FOCUS}`}
            >
              <X size={18} />
            </button>
          </div>
        )}
        <div className={fullscreen && !chromeVisible ? "pointer-events-none opacity-0 transition-opacity duration-200" : "transition-opacity duration-200"}>
          {children}
        </div>
      </div>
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
  return (
    <li className="flex gap-3 border-b border-line py-3 last:border-0">
      {skill.i ? <img src={assetUrl(skillIcon(skill.i))} alt="" loading="lazy" className="h-11 w-11 shrink-0 object-contain" /> : <span className="h-11 w-11 shrink-0" />}
      <div className="min-w-0">
        <div className="font-jp text-[11px] text-muted">{kind}</div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-jp text-sm font-medium">
          {en?.name ?? skill.n}
          {!!ap && <span className="rounded-full bg-action-gradient px-2 py-px font-sans text-[11px] font-medium text-white">AP {ap}</span>}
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

function SkillCredit({ mode, src }: { mode: "sis" | "rg"; src?: string[] }) {
  const hasKach = mode === "sis" && (src ? src.includes("k") : true);
  const hasLinkura = src ? src.includes("l") : false;
  if (!hasKach && !hasLinkura) return null;
  const link = "text-action underline underline-offset-2";
  return (
    <p className="mt-2 text-[11px] text-muted">
      English skill text from{" "}
      {hasKach && (
        <a href="https://kachagain.com/linklike/cards.php" target="_blank" rel="noreferrer" className={link}>
          kachagain
        </a>
      )}
      {hasKach && hasLinkura && " and "}
      {hasLinkura && (
        <a href="https://github.com/idol-bbq-utils/linkura-master-translation" target="_blank" rel="noreferrer" className={link}>
          linkura-master-translation
        </a>
      )}
      , with the game's numbers.
    </p>
  );
}

/** The card's voice lines: one plays at a time on gachaSound's voice channel, so a tapped line takes over from a movie's
 *  (fading it out) and is subtitled over the picture; the movie's own line shows here as playing too. */
function Voices({ series, detail, defaultCid, lang, p }: { series: number; detail: CardDetail; defaultCid: number | null; lang: Lang; p: (typeof PAGE_TEXT)["ja"] | (typeof PAGE_TEXT)["en"] }) {
  const { active, cues, cueIdx, barRef } = useActiveVoiceSub(series, detail, defaultCid);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  useEffect(() => setExpanded(new Set()), [series]);
  const playing = active?.cue ?? null;
  const toggle = (v: [string, string | null, 1?]) => {
    if (playing === v[0]) {
      gachaSound.stopCardVoice();
      return;
    }
    gachaSound.playCardVoice(series, voiceUrl(series, v), v[0], { source: "manual" });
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
                  className={`flex h-11 min-w-0 flex-1 items-center gap-2.5 px-2.5 text-left font-jp text-xs hover:bg-[#182131] ${FOCUS}`}
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-action-gradient text-white" aria-hidden>
                    {on ? <Pause size={11} className="fill-white" /> : <Play size={11} className="ml-px fill-white" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium">{p.voiceName(v[0], v[1])}</span>
                  {en && (
                    <span className={`shrink-0 rounded px-1.5 py-px font-sans text-[10px] ${isHuman ? "bg-action/15 text-action" : "bg-white/5 text-muted"}`}>
                      {isHuman ? "LLLL Voices" : "AI"}
                    </span>
                  )}
                  {len !== undefined && <span className="shrink-0 font-sans text-[11px] tabular-nums text-muted">{len < 60 ? `${len.toFixed(1)}s` : `${Math.floor(len / 60)}:${String(Math.round(len % 60)).padStart(2, "0")}`}</span>}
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
 * is held to the screen's height). A vertical card's art (BR: stored a quarter turn round) opens upright.
 */
function Zoom({ src, alt, close, rotateLabel, upright, onClose }: { src: string; alt: string; close: string; rotateLabel: string; upright: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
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
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={alt} className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black outline-none" onClick={onClose}>
      <img
        src={src}
        alt={alt}
        onClick={(e) => e.stopPropagation()}
        onLoad={(e) => e.currentTarget.naturalHeight && setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
        className="max-w-none transition-transform duration-[350ms] ease-out motion-reduce:transition-none"
        style={{ touchAction: "pinch-zoom", width: fitW, height: fitW / aspect, transform: `rotate(${turn}deg) scale(${scale})` }}
      />
      <div className="fixed right-3 top-[max(12px,env(safe-area-inset-top))] flex gap-2">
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
    </div>
  );
}
