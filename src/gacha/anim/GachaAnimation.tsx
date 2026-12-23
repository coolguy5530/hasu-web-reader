import { useEffect, useRef, useState } from "react";
import { assetUrl } from "../../remoteAssets";
import type { GachaIndex } from "../catalog";
import type { PulledCard } from "../state";
import type { Strings } from "../strings";
import { animGroup } from "../rng";
import { bgmPath, gachaSound, loadSoundJson, sePath, startBgm, voicePath } from "../sound";
import { animArt, cardArtSize, cardFace, cardInfoName, effectBgName, loadArtGeo, loadPackGeo, loadParticles, loadPull, loadScene, movieSrc, releasePull, urMovie } from "./assets";
import { cardFocus } from "./cardFocus";
import { GachaScene, textureLoads } from "./scene";
import { MuteButton } from "../MuteButton";
import { NOW_LOADING, useLoadingTask } from "../loading";
import { loadAborted, loadFailed } from "../telemetry";
import { emptyPose, evaluate, evaluateOneshots, markersBetween, sequenceStates, type Timeline } from "./timeline";

/**
 * The pull animation (#156, docs/gacha.md): the game's GetCardAnimationSceneController, its pack then its cards, played
 * from the exported scene (gacha/anim/scene.json) with the state machines of the 5.1.0 code
 * (.inspect-tmp/gacha156/phase0/notes_animation.md):
 *  - the pack (PackAnimationPlayer, PackTimelineOneGradeUp, group Single or Multi by the card count): Entry, then
 *    EntryLoop waiting for a tap (AwaitTapClip), Open, LineUp; Upgrade is always jumped over (no card is shown lower
 *    than it is in 5.1.0), then OpenIn and End
 *  - each card in result order (CardAnimationPlayer, CardTimeline, its rarity's group): R / SR In → Out → Loop, a tap in
 *    In turns the card, a tap in Loop ends it; UR / LR In → Out (the cut-in, until the start voice ends, at most 20 s;
 *    a card you already had can be tapped through after 1.5 s) → Start (the get movie's intro then its loop, the
 *    timeline running on; a tap goes to the loop) → Loop → a tap
 *  - Skip (once): ends the pack or the card on screen; after it, cards you already had below UR aren't shown.
 * The particle systems play when their objects come on (scene.ts). The markers the players receive play the SEs and
 * voices (sound.ts), switch IsSelfSkip (whether a tap counts) and bring up the card info; a new UR's cut-in ends when
 * its start voice does (SkipVoiceAfter), timed from the voices' durations so it holds with the sound off.
 */

const PACK = "AnimationRoot/PackPlayable";
const CARD = "AnimationRoot/CardPlayable";
/** PackAnimationPlayer's renderers (its serialized fields in scene.json) */
const PACK_FULL = 411;
const PACK_01 = 412;
const PACK_SPLIT = Array.from({ length: 19 }, (_, i) => 414 + i);
const CARD_SET_BACK = [458, 480, 502, 524, 546, 568, 590, 612, 634, 656];
/** CardAnimationPlayer's renderers */
const CARD_BACK = 99;
/** CardFullFocusView3d: its SpriteMask (card_open_front), the black fill (BG) and the art (card_open_front_sprite, also
 * the player's _cardFrontSpriteRenderer) */
const CARD_FOCUS = 100;
const CARD_FOCUS_BG = 101;
const CARD_FRONT = 102;
const UR_CUT_IN = 8;
const UR_LOGO = 9;

/** the SEs InitializeGachaAnimation preloads (CriCueName.Gacha*) */
const SES = ["se_gacha_start_0001", "se_gacha_start_0002", "se_gacha_start_0003", "se_gacha_turn_0001", "se_gacha_srget_0001", "se_gacha_rget_0001", "se_gacha_rareeffect_0001", "se_gacha_urturn_0001", "se_gacha_urstart_0001", "se_gacha_urget_0001"];
/** loadPull's weight in the gate's bar against each of the scene's parts (it's most of the bytes) */
const PULL_WEIGHT = 6;
/** the players' objects (their marker tracks bind them) */
const PACK_ROOT = 403;
const CARD_ROOT = 4;

const URISH = new Set(["UR", "BR", "mUR", "mBR", "LR"]);
/** CardSequenceTrack.GetNextState: R / SR In → Out → Loop; UR / LR In → Out → Start → Loop (ECardSequence) */
const NEXT_STATE: Record<"r" | "ur", Record<number, number>> = { r: { 1: 2, 2: 4 }, ur: { 1: 2, 2: 3, 3: 4 } };
/** CardAnimationPlayer._assets' EffectBackground systems (effect_bg_particle_r / sr / ur / lr): PlayInternalAsync turns
 * on the one for the card's rarity and off the others; the timeline doesn't */
const EFFECT_BG: Record<string, number> = { R: 109, SR: 119, UR: 137, LR: 156 };

type Phase =
  | { kind: "loading" }
  | { kind: "pack" }
  /** info: the card info's alpha */
  | { kind: "card"; i: number; movie: "in" | "loop" | null; info: number }
  | { kind: "done" };

/** CardAnimationPlayer's state for the card on screen */
interface CardRun {
  i: number;
  /** timeline time, and where the markers were last read up to (a jump forward still fires what it crosses) */
  t: number;
  mark: number;
  /** the CardSequenceTrack's current state (ECardSequence) */
  state: number;
  group: string;
  ur: boolean;
  owned: boolean;
  muted: (g: string | null) => boolean;
  states: ReturnType<typeof sequenceStates>;
  /** markers already emitted (all are _emitOnce) */
  emitted: Set<object>;
  /** ECardURMovieState: the intro, then the loop */
  movie: "in" | "loop" | null;
  /** GachaCardInfo: on, its alpha, its timer (null: none, "disposed": dropped, else when it's due), the SE's key and
   * whether the card's info SE has played (_cardInfoSEActed) */
  info: { active: boolean; alpha: number; timer: null | "disposed" | number; se?: string; seActed: boolean };
  /** SkipVoiceAfter: when the start voice ends (clock time) */
  voiceSkipAt: number | null;
  timers: { at: number; fn: () => void }[];
  ended: boolean;
  /** its sprites are on (setupCard): the card plays from then */
  ready: boolean;
}

export function GachaAnimation({ bannerId, cards, index, ownedBefore, t: s, onDone, cardOnly = false }: {
  bannerId: number;
  /** the card's reveal alone, no pack (GetCardAnimationSceneController.PlayCardAnimation, 0x4BE16D8: the point
   * exchange's ExchangeDirection plays it for the card taken) */
  cardOnly?: boolean;
  cards: PulledCard[];
  index: GachaIndex;
  /** card series you had before this pull (the code's OwnedCardIds) */
  ownedBefore: Set<number>;
  t: Strings;
  onDone: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight });
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const skipRef = useRef(false);
  const [skipShown, setSkipShown] = useState(false);
  const tapRef = useRef(false);
  const movieEndedRef = useRef<() => void>(() => {});
  /** the pull's files arriving before it starts (0..1), null once it has */
  const [loading, setLoading] = useState<number | null>(0);
  /** a card, or a UR movie, still loading mid-pull */
  const [waiting, setWaiting] = useState(false);
  const [movieWaiting, setMovieWaiting] = useState(false);
  // the pull's files over a white screen (the game whites out while it loads: NodeWhiteOutLoading), then any card or
  // movie that isn't in yet (loading.tsx)
  useLoadingTask("pull", loading !== null, loading, NOW_LOADING);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const on = () => setSize({ w: innerWidth, h: innerHeight });
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  // A portrait column at the game's 1080 × 1920 holds the scene and the overlays (Skip, the card info, the UR movie):
  // the whole screen on a phone (the camera keeps its vertical fov, so a taller phone sees a little less at the
  // sides; the animation canvas scales by width), the screen's height on a wider one. The scene's backgrounds are
  // portrait effects that end at the column's sides, so beyond it a blurred copy of each frame fills the screen.
  const colW = Math.min(size.w, (size.h * 1080) / 1920);
  const u = colW / 1080;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const sceneRef = useRef<GachaScene | null>(null);
  const ambientRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const wide = size.w > colW + 1;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let scene: GachaScene | null = null;
    let raf = 0;
    let last = performance.now();
    let cancelled = false;
    // InitializeGachaAnimation: the SEs and every pulled card's two voices are loaded (with the rest of the pull's files:
    // loadPull, in the gate below), then the start BGM plays: the banner's own when it sets one (GachaStartBgm, 6
    // banners: the graduations, BGP's LEGENDARY, 2025 PARTY!)
    const pullBgm = cardOnly ? startBgm(undefined) : startBgm(index.banners.find((b) => b.id === bannerId)?.startBgm);
    gachaSound.playBgm(pullBgm, startBgm(undefined));
    Promise.all([loadScene(), loadArtGeo(), loadSoundJson()]).then(
      ([data, artGeo, sound]) => {
        if (cancelled) return;
        scene = new GachaScene(canvas, data, [PACK, CARD]);
        sceneRef.current = scene;
        // dev builds: the scene for inspection from the console
        if (import.meta.env.DEV) (window as unknown as { __gachaScene?: GachaScene }).__gachaScene = scene;
        scene.resize(Math.min(sizeRef.current.w, (sizeRef.current.h * 1080) / 1920), sizeRef.current.h);
        const pack = data.timelines.PackTimelineOneGradeUp as Timeline;
        const cardTl = data.timelines.CardTimeline as Timeline;
        // systems the code plays, and those a GameParticleSystemTrack plays (the pack's background)
        scene.playedByCode([
          ...Object.values(EFFECT_BG),
          ...[pack, cardTl].flatMap((tl) => tl.tracks.filter((tr) => tr.type === "GameParticleSystemTrack" && tr.binding !== null).map((tr) => tr.binding!)),
        ]);
        const multi = cards.length > 1;
        const packGroup = multi ? "Multi" : "Single";
        const packMuted = (g: string | null) => g !== null && g !== packGroup;
        const packStates = sequenceStates(pack, "PackSequenceTrack", packMuted);
        const stateAt = (states: typeof packStates, t: number) => states.find((x) => t >= x.start && t < x.end) ?? states[states.length - 1];

        // what the pull waits for before it starts, as the game's InitializeGachaAnimation preloads it all first:
        // the particles, the pack, the card backs and the first card (each later card waits for its own: startCard)
        const gate: Promise<unknown>[] = [];
        gate.push(loadParticles().then((pj) => pj && !cancelled && scene?.setParticles(pj)));
        // SetPackSprites: the banner's pack, at its sprites' sizes and pivots (pack/<id>/pack.json)
        if (!cardOnly) gate.push(
          loadPackGeo(bannerId).then((geo) => {
            if (!geo || cancelled || !scene) return;
            const art = (k: string) => {
              const [w, h, px, py, ppu] = geo[k];
              return { url: `/assets/gacha/pack/${bannerId}/${k}.webp`, w, h, pivot: [px, py] as [number, number], ppu };
            };
            const sprites: Promise<void>[] = [];
            if (geo.full) sprites.push(scene.setSprite(PACK_FULL, art("full")));
            if (geo["01"]) sprites.push(scene.setSprite(PACK_01, art("01")));
            PACK_SPLIT.forEach((id, i) => geo[`turn_${String(i).padStart(2, "0")}`] && sprites.push(scene!.setSprite(id, art(`turn_${String(i).padStart(2, "0")}`))));
            return Promise.all(sprites);
          }),
        );
        // SetCardBackgrounds
        const back = (r: string) => {
          const g = animGroup(r);
          const name = g === "LR" ? "lr" : g === "UR" ? "ur" : g === "SR" ? "sr" : "r";
          const sp = data.sprites[`card_set_back_sprite_${name}`];
          return { url: `/assets/gacha/anim/${sp.file}`, w: sp.w, h: sp.h, pivot: sp.pivot, ppu: sp.ppu };
        };
        if (!cardOnly) CARD_SET_BACK.forEach((id, i) => gate.push(scene!.setSprite(id, back(i < cards.length ? index.cards[cards[i].series].r : "R"))));

        // which cards play after a Skip: not ones you already had below UR (CardAnimationPlayer.PlayAsync)
        const plays = (i: number) => {
          const r = index.cards[cards[i].series].r;
          return !(skipRef.current && cards.length >= 2 && ownedBefore.has(cards[i].series) && !URISH.has(r));
        };
        const nextCard = (from: number) => {
          for (let i = from; i < cards.length; i++) if (plays(i)) return i;
          return -1;
        };
        // card_open_front's rotation when Apply measures the bounds: every clip that turns it ends where it's stored,
        // (0, 0, 5), the state the first card starts from; its ancestors are all at identity (scene.json, 5.1.0), so
        // that's its world rotation too
        const focusEuler = data.nodes.find((n) => n.id === CARD_FOCUS)?.euler ?? [0, 0, 0];
        // the last card whose face was set (an earlier one's art arriving late leaves the crop alone)
        let faceSet = 0;
        const art = (name: string) => {
          const [w, h, px, py, ppu] = artGeo[name] ?? [720, 990, 0.5, 0.5, 100];
          return { url: animArt(name), w, h, pivot: [px, py] as [number, number], ppu };
        };
        /** Its sprites on the card player (PlayInternalAsync awaits them before the director plays) */
        const setupCard = (i: number): Promise<unknown> => {
          const c = index.cards[cards[i].series];
          // PlayInternalAsync: the card back on the back, the full art on the front; SetMaskSprite(the card back) on
          // CardFullFocusView3d (its mask and black fill), then SetFocus(the coordinates) or SetFocusDefault
          const back = art("image_gacha_card_back");
          const mine = ++faceSet;
          // a card that plays its get movie (cardgetmoviesettings: `ebg`) never turns its face up (In → Out → the
          // movie), so its full art isn't loaded at all; the front gets the card back, so a movie that fails to load
          // leaves the back on screen rather than the last card's face (the back at the default focus, SetFocusDefault,
          // so it isn't framed by the last face's crop)
          const movie = c.ebg !== undefined;
          const f = movie ? cardFocus(back, back, undefined, focusEuler) : cardFocus(cardArtSize(c), back, c.fc, focusEuler);
          // the crop at the game's resolution, or the whole art (1280 wide, its own pivot) if the crop doesn't load:
          // the crop's size and pivot only fit its own pixels
          const crop = cardFace(c);
          const whole = cardFace({ c: c.c, fs: c.fs });
          const face = movie
            ? Promise.resolve(back)
            : crop.url === whole.url
              ? Promise.resolve(crop)
              : textureLoads(crop.url).then((ok) => (ok ? crop : whole));
          return Promise.all([
            scene!.setSprite(CARD_BACK, back),
            scene!.setMaskSprite(CARD_FOCUS, back),
            scene!.setSprite(CARD_FOCUS_BG, back),
            // the crop moves with the art it's for, once that's on
            face.then((s) => scene!.setSprite(CARD_FRONT, s)).then(() => mine === faceSet && scene!.setTransform(CARD_FRONT, f.pos, f.scale)),
            c.ebg ? scene!.setSprite(UR_CUT_IN, art(effectBgName(c.ebg))) : null,
            c.unit ? scene!.setSprite(UR_LOGO, art(`image_gacha_unit_logo_${c.unit}`)) : null,
          ]);
        };
        const first = nextCard(0);
        if (first >= 0) gate.push(setupCard(first));

        const pose = emptyPose();
        let frameDt = 0;
        const draw = (tl: Timeline, t: number, muted: (g: string | null) => boolean, root: "pack" | "card", group?: string) => {
          pose.props.clear();
          pose.active.clear();
          evaluate(data, tl, t, pose, muted);
          evaluateOneshots(data, tl, t, pose, muted);
          if (group) for (const [g, id] of Object.entries(EFFECT_BG)) pose.active.set(id, g === group);
          scene!.apply(pose);
          const packRoot = scene!.objects.get(PACK_ROOT);
          const cardRoot = scene!.objects.get(CARD_ROOT);
          if (packRoot) packRoot.visible = root === "pack";
          if (cardRoot) cardRoot.visible = root === "card";
          scene!.updateParticles(frameDt);
          scene!.render();
          // the ambient copy, read in the same task as the render (the drawing buffer isn't kept); of the UR movie
          // while one plays over the scene
          const amb = ambientRef.current;
          const video = videoRef.current;
          if (amb) amb.getContext("2d")?.drawImage(video && video.readyState >= 2 ? video : canvas, 0, 0, amb.width, amb.height);
        };

        // real time since the pull began: the code's timers (voices, the card info) run on it, not on timeline time
        let clock = 0;
        const voiceLength = (series: number, k: 0 | 1) => sound?.voice[String(series)]?.[k] ?? 0;
        // the markers the players receive: those on tracks bound to the player itself (GetCardMarkerTrack); one on
        // another object's track goes to that object, which has no receiver (the 1-pull pack's se_gacha_start_0002)
        const received = (tl: Timeline, player: number, from: number, to: number, muted: (g: string | null) => boolean) =>
          markersBetween(tl, from, to, muted).filter(({ track }) => track.binding === player);

        // CardAnimationPlayer: IsSelfSkip lives on the player, across cards
        let selfSkip = false;
        let skipShownOnce = false;
        const startCard = (i: number): CardRun => {
          // held at its start until its sprites are in (a "waiting" bar shows if that takes a moment)
          void setupCard(i).then(() => {
            run.ready = true;
          });
          gachaSound.stopVoice(); // PlayInternalAsync: SoundManager.Stop(Voice)
          // TemporaryHideSkipButton(false) for each new card: on unless Skip was used
          if (multi || skipShownOnce) setSkipShown(!skipRef.current);
          const card = index.cards[cards[i].series];
          const group = animGroup(card.r);
          const muted = (g: string | null) => g !== null && g !== group;
          const run: CardRun = {
            i,
            t: 0,
            mark: 0,
            state: 0,
            group,
            ur: group === "UR" || group === "LR",
            owned: ownedBefore.has(cards[i].series),
            muted,
            states: sequenceStates(cardTl, "CardSequenceTrack", muted),
            emitted: new Set(),
            movie: null,
            info: { active: false, alpha: 0, timer: null, seActed: false },
            voiceSkipAt: null,
            timers: [],
            ended: false,
            ready: false,
          };
          return run;
        };
        if (!multi) setSkipShown(false);
        let packT = 0;
        let packBroke = false;
        const packEmitted = new Set<object>();
        let run: CardRun | null = null;
        const frame = (now: number) => {
          // a frame's step, capped as Unity caps it (Time.maximumDeltaTime, 1/3 s by default)
          const dt = Math.min(1 / 3, (now - last) / 1000);
          frameDt = dt;
          last = now;
          clock += dt;
          const tap = tapRef.current;
          tapRef.current = false;
          if (!run) {
            // PackAnimationPlayer
            const from = packT;
            const was = stateAt(packStates, packT);
            let t = packT + dt;
            // a tap breaks the AwaitTapClip: it stops looping and sets the time to its end (Break: SetTime(end))
            if (tap && was.state === 2 && !packBroke) {
              packBroke = true;
              t = Math.max(t, was.end);
            }
            // EntryLoop: the AwaitTapClip loops until a tap breaks it (the state it was in: past its end, the time's
            // own state is already Open)
            if (was.state === 2 && !packBroke && t >= was.end - 1e-6) t = was.start + ((t - was.start) % (was.end - was.start));
            const st = stateAt(packStates, t);
            // Upgrade: jumped over to OpenIn (PackSequenceTrack.OnStateChange, no upgrade card)
            if (st.state === 5) t = packStates.find((x) => x.state === 6)?.start ?? t;
            for (const { marker } of received(pack, PACK_ROOT, from, t, packMuted)) {
              if (packEmitted.has(marker)) continue;
              packEmitted.add(marker);
              if (marker.type === "PlaySeMaker") gachaSound.playSe(String(marker.fields?._key ?? ""));
            }
            // the skip button shows at Open for a 1-pull (StanbySetActiveSkipButtonObject)
            if (st.state >= 3 && !multi && !skipRef.current && !skipShownOnce) {
              skipShownOnce = true;
              setSkipShown(true);
            }
            packT = t;
            if (st.state === 7 || skipRef.current) {
              const i = nextCard(0);
              if (i < 0) return finish();
              run = startCard(i);
            } else draw(pack, t, packMuted, "pack");
          } else if (!run.ready) {
            // the card's sprites are still loading: hold on the last frame
            setWaiting(true);
          } else {
            setWaiting(false);
            const r = run;
            const at = (state: number) => r.states.find((x) => x.state === state);
            const next = (state: number) => NEXT_STATE[r.ur ? "ur" : "r"][state] ?? null;
            // CalcCardInfoSkipFadeByState (R / SR): Out drops the info timer; Loop shows the info if it was dropped
            const infoFade = (state: number) => {
              if (state === 2) r.info.timer = "disposed";
              else if (state === 4 && r.info.timer === "disposed") r.info.alpha = 1;
            };
            // ForcePlayerURLoopMovie: the loop movie, the info at once, its SE once per card
            const forceLoop = () => {
              r.movie = "loop";
              r.info.timer = "disposed";
              r.info.alpha = 1;
              if (!r.info.seActed) {
                r.info.seActed = true;
                gachaSound.playSe("se_gacha_urget_0001");
              }
            };
            let jumped = false;
            // CardSequenceTrack.ChangeState → OnStateChange (GoTo the state's clip)
            const changeState = (state: number) => {
              r.state = state;
              const clip = at(state);
              if (clip && (state === 2 || state === 3 || state === 4) && r.t !== clip.start) {
                jumped ||= r.t < clip.start;
                r.t = clip.start;
              }
              if (state === 2 && r.ur) setSkipShown(false); // TemporaryHideSkipButton(true)
              if (state === 4 && !r.ur) infoFade(4);
            };
            const goToNext = () => {
              const n = next(r.state);
              if (n === null) return false;
              changeState(n);
              return true;
            };
            // OnPlayerNext (the full-screen button, while IsSelfSkip)
            if (tap && selfSkip) {
              if (r.ur && r.state === 2 && !r.owned) {
                // a new UR's cut-in can't be tapped through
              } else if (goToNext()) {
                if (r.ur && r.state === 3) {
                  goToNext();
                  forceLoop();
                } else if (r.ur && r.state === 4) forceLoop();
                else if (!r.ur) infoFade(r.state);
              } else if (r.state === 4) {
                // the AwaitTapClip breaks: the voice and SEs stop, and the card ends
                gachaSound.stopVoice();
                gachaSound.stopSe();
                r.ended = true;
              }
            }
            if (!r.ended) {
              if (!jumped) r.t += dt;
              // PlayMovieClip: while the intro plays, leaving the clip sends the timeline back to its start
              const movieClip = at(3);
              if (r.ur && r.state === 3 && r.movie === "in" && movieClip && r.t >= movieClip.end - 1e-6) r.t = movieClip.start;
              // Loop: the AwaitTapClip loops until a tap
              const loop = at(4);
              if (r.state === 4 && loop && r.t >= loop.end - 1e-6) r.t = loop.start + ((r.t - loop.start) % (loop.end - loop.start));
              // a state clip the timeline plays into (CardStateClip.OnBehaviourPlay)
              const st = stateAt(r.states, r.t);
              if (st && st.state !== r.state) {
                changeState(st.state);
                // PlayMovieClip.OnBehaviourPlay: the intro starts with the Start clip
                if (st.state === 3 && r.ur && !r.movie) r.movie = "in";
              }
              if (r.state === 5) r.ended = true;
              const card = cards[r.i];
              for (const { marker } of received(cardTl, CARD_ROOT, r.mark, r.t, r.muted)) {
                if (r.emitted.has(marker)) continue;
                r.emitted.add(marker);
                const f = marker.fields ?? {};
                if (marker.type === "PlaySeMaker") gachaSound.playSe(String(f._key ?? ""));
                else if (marker.type === "SelfSkipActiveMaker") {
                  // CallSelfSkipActiveMaker: None always; UrCardAcquired / UrCardUnacquired by whether you had the card
                  const type = Number(f._selfSkipType ?? 0);
                  if (type === 0 || (type === 1 && r.owned) || (type === 2 && !r.owned)) selfSkip = !!f._setIsSelfSkip;
                } else if (marker.type === "OpenCardInfoMaker") {
                  // ShowCardInfo: on, and a timer if there's none yet (the card's movie setting, else 1 s)
                  r.info.active = true;
                  if (r.info.timer === null && r.info.alpha === 0) {
                    r.info.timer = clock + (index.cards[card.series].info ?? 1000) / 1000;
                    r.info.se = String(f._playInfoOpenSeKey ?? "");
                  }
                } else if (marker.type === "PlayVoiceMarker") {
                  const type = Number(f._voiceType ?? 0);
                  if (type === 0 || type === 2) {
                    // StartCardGet / StartToEnd: the start voice; StartToEnd then the get voice 1.5 s after it ends
                    gachaSound.playVoice(card.series, 1);
                    const ends = clock + voiceLength(card.series, 0);
                    if (type === 2) r.timers.push({ at: ends + 1.5, fn: () => gachaSound.playVoice(card.series, 2) });
                    if (f._isStateSkipVoiceAfter) r.voiceSkipAt = ends;
                  } else if (type === 1) gachaSound.playVoice(card.series, 2); // EndCardGet
                }
              }
              // read on from here; a jump after this (SkipVoiceAfter) is read across next frame
              r.mark = r.t;
              // SkipVoiceAfter: once the voice (and a UR intro movie) has ended, on to the next state
              if (r.voiceSkipAt !== null && clock >= r.voiceSkipAt && r.movie !== "in") {
                r.voiceSkipAt = null;
                goToNext();
                if (r.state === 3 && r.ur && !r.movie) r.movie = "in";
              }
              r.timers = r.timers.filter((x) => (clock >= x.at ? (x.fn(), false) : true));
              // the info timer: from its due time, alpha + 0.2 every 50 ms; its first tick plays the marker's SE
              if (typeof r.info.timer === "number" && clock >= r.info.timer) {
                if (r.info.alpha === 0 && r.info.se && !r.info.seActed) {
                  r.info.seActed = true;
                  gachaSound.playSe(r.info.se);
                }
                r.info.alpha = Math.min(1, 0.2 * (1 + Math.floor((clock - r.info.timer) / 0.05)));
              }
            }
            if (r.ended || skipRef.current) {
              const i = nextCard(r.i + 1);
              if (i < 0) return finish();
              run = startCard(i);
            } else draw(cardTl, r.t, r.muted, "card", r.group === "DR" ? "R" : r.group);
            const cur = run;
            const view = { i: cur.i, movie: cur.movie, info: cur.info.active ? cur.info.alpha : 0 };
            const prev = phaseRef.current;
            if (prev.kind !== "card" || prev.i !== view.i || prev.movie !== view.movie || prev.info !== view.info) {
              phaseRef.current = { kind: "card", ...view };
              setPhase(phaseRef.current);
            }
          }
          raf = requestAnimationFrame(frame);
        };
        // the intro movie has ended: the loop plays (PlayUrMovieInternal), the timeline runs on
        movieEndedRef.current = () => {
          if (run?.movie === "in") run.movie = "loop";
        };
        const finish = () => {
          phaseRef.current = { kind: "done" };
          setPhase(phaseRef.current);
          gachaSound.stopVoice();
          gachaSound.stopSe();
          onDone();
        };
        // the gate: everything the pull plays, before it starts (Link! Like! downloads the result's files right after the
        // purchase, before the animation): the scene's parts above, and every card's art, movies and sounds (loadPull,
        // weighted as PULL_WEIGHT of the scene's parts, being most of the bytes); a bar with what has arrived
        const audio = gachaSound.on
          ? [bgmPath(pullBgm), bgmPath("bgm_gacha_result_0001"), ...SES.map(sePath), ...[...new Set(cards.map((c) => c.series))].flatMap((sr) => [voicePath(sr, 1), voicePath(sr, 2)])]
          : [];
        let done = 0;
        let pullShare = 0;
        const update = () => !cancelled && setLoading((done + pullShare * PULL_WEIGHT) / (gate.length + PULL_WEIGHT));
        setLoading(0);
        for (const g of gate) void g.finally(() => (done++, update()));
        const pull = loadPull(cards, index, (f) => ((pullShare = f), update()), audio);
        void Promise.all([...gate, pull].map((g) => g.catch(() => {}))).then(() => {
          if (cancelled) return;
          setLoading(null);
          if (cardOnly) {
            // PlayCardAnimation: straight to the card's own timeline
            const i = nextCard(0);
            if (i < 0) return finish();
            run = startCard(i);
          } else setPhase({ kind: "pack" });
          last = performance.now();
          raf = requestAnimationFrame(frame);
        });
      },
      (e) => setError(String(e)),
    );
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      releasePull();
      scene?.dispose();
    };
    // the pull is fixed for the component's life
  }, []);

  useEffect(() => {
    sceneRef.current?.resize(colW, size.h);
  }, [colW, size.h]);

  const card = phase.kind === "card" ? cards[phase.i] : null;
  const info = card ? index.cards[card.series] : null;
  const [movieFailed, setMovieFailed] = useState<string | null>(null);
  const movieUrl = card && phase.kind === "card" && phase.movie ? movieSrc(urMovie(card.series, phase.movie)) : null;
  const showMovie = movieUrl && movieUrl !== movieFailed;
  useLoadingTask("card", loading === null && (waiting || (!!showMovie && movieWaiting)), null, NOW_LOADING);
  // a UR movie the card moved on from before it could play: cut off
  const moviePlaying = useRef(false);
  useEffect(() => {
    moviePlaying.current = false;
    if (!showMovie || !movieUrl) return;
    const url = movieUrl;
    return () => {
      if (!moviePlaying.current) loadAborted(url);
    };
  }, [showMovie, movieUrl]);

  return (
    <div
      className="absolute inset-0 z-30 overflow-hidden bg-black"
      onPointerDown={() => {
        tapRef.current = true;
        gachaSound.unlock();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={s.resultTitle}
    >
      {wide && <canvas ref={ambientRef} width={36} height={64} aria-hidden className="absolute inset-0 h-full w-full scale-110 opacity-70 blur-2xl" />}
      <canvas ref={canvasRef} className="absolute inset-y-0 h-full" style={{ left: `calc(50% - ${colW / 2}px)`, width: colW }} />
      {loading !== null && <div className="absolute inset-0 bg-white" />}
      {showMovie && info?.ebg ? (
        // behind the movie, beyond its column: the card's cut-in background
        <img src={assetUrl(animArt(effectBgName(info.ebg)))} alt="" className="absolute inset-0 h-full w-full object-cover" />
      ) : showMovie && !wide ? (
        <div className="absolute inset-0 bg-black" />
      ) : null}
      <div className="pointer-events-none absolute inset-y-0" style={{ left: `calc(50% - ${colW / 2}px)`, width: colW }}>
        {showMovie && (
          // UrVideoSet: the intro, then the loop, the column's width (720 × 1280, 9:16)
          <video
            ref={videoRef}
            key={movieUrl}
            src={movieUrl}
            muted
            autoPlay
            playsInline
            loop={phase.kind === "card" && phase.movie === "loop"}
            onEnded={() => movieEndedRef.current()}
            onWaiting={() => setMovieWaiting(true)}
            onPlaying={() => {
              moviePlaying.current = true;
              setMovieWaiting(false);
            }}
            onLoadStart={() => setMovieWaiting(true)}
            onError={() => {
              loadFailed(movieUrl!);
              // a movie that won't load: an intro counts as ended, a loop leaves the scene showing
              if (phase.kind === "card" && phase.movie === "in") movieEndedRef.current();
              else setMovieFailed(movieUrl);
            }}
            className="absolute inset-x-0 top-1/2 w-full -translate-y-1/2"
            style={{ height: (colW * 1920) / 1080 }}
          />
        )}
        {/* GachaCardInfo: bottom left (72, 110), the plate image_gacha_cardinfo_<chara>_<rarity> and the card's name */}
        {phase.kind === "card" && phase.info > 0 && info && (
          <div className="absolute" style={{ left: 72 * u, bottom: `calc(env(safe-area-inset-bottom) + ${110 * u}px)`, opacity: phase.info }}>
            <img src={assetUrl(animArt(cardInfoName(info.ch, info.f)))} alt="" style={{ width: 544 * u, height: 128 * u }} onError={(e) => (e.currentTarget.style.display = "none")} />
            {/* CardName: "[name]" in the character's colour (GachaCardInfo.SetInfo), FOT-RodinPro B 42 (Noto Sans JP here)
                with its GachaInfoText material's white outline (_OutlineColor white, _OutlineWidth 0.4, _FaceDilate 0.3) */}
            <div
              className="whitespace-nowrap font-jp font-bold"
              style={{ fontSize: 42 * u, marginTop: 8 * u, color: info.col ?? "#000", letterSpacing: `${-0.045}em`, WebkitTextStroke: `${9 * u}px #fff`, paintOrder: "stroke fill" }}
            >
              [{info.name}]
            </div>
          </div>
        )}
        {error && <p className="absolute inset-x-0 top-1/3 text-center font-jp text-sm text-white">{error}</p>}
        {/* the sound on / off, out of the way of a UR / BR / LR movie */}
        {!showMovie && <MuteButton t={s} />}
        {skipShown && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              skipRef.current = true;
              setSkipShown(false);
            }}
            aria-label="Skip"
            title="Skip"
            className="pointer-events-auto absolute focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            style={{ right: 40 * u, top: `calc(env(safe-area-inset-top) + ${40 * u}px)`, width: 152 * u, height: 152 * u }}
          >
            <img src={assetUrl("/assets/gacha/ui/ui_gacha_btn_skip.webp")} alt="" className="h-full w-full" />
          </button>
        )}
      </div>
    </div>
  );
}
