import { useEffect, useRef, useState } from "react";
import { assetUrl } from "../../remoteAssets";
import type { GachaIndex } from "../catalog";
import type { PulledCard } from "../state";
import type { Strings } from "../strings";
import { animGroup } from "../rng";
import { GachaScene, type ParticlesJson } from "./scene";
import { emptyPose, evaluate, evaluateOneshots, markersBetween, sequenceStates, type SceneJson, type Timeline } from "./timeline";

/**
 * The pull animation (#156, docs/gacha.md): the game's GetCardAnimationSceneController, its pack then its cards, played
 * from the exported scene (gacha/anim/scene.json) with the state machines of the 5.1.0 code
 * (.inspect-tmp/gacha156/phase0/notes_animation.md):
 *  - the pack (PackAnimationPlayer, PackTimelineOneGradeUp, group Single or Multi by the card count): Entry, then
 *    EntryLoop waiting for a tap (AwaitTapClip), Open, LineUp; Upgrade is always jumped over (no card is shown lower
 *    than it is in 5.1.0), then OpenIn and End
 *  - each card in result order (CardAnimationPlayer, CardTimeline, its rarity's group): R / SR In → Out → Loop, a tap in
 *    In turns the card, a tap in Loop ends it; UR / LR In → Out (the 20 s cut-in; a card you already had can be tapped
 *    through after 1.5 s) → Start (the get movie's intro, the timeline held on it) → Loop (the movie's loop) → a tap
 *  - Skip (once): ends the pack or the card on screen; after it, cards you already had below UR aren't shown.
 * The particle systems play when their objects come on (scene.ts); the sound isn't played yet.
 */

let particlesPromise: Promise<ParticlesJson | null> | null = null;
function loadParticles(): Promise<ParticlesJson | null> {
  particlesPromise ??= fetch(assetUrl("/assets/gacha/anim/particles.json")).then((r) => (r.ok ? r.json() : null), () => null);
  return particlesPromise;
}

/** the run-time sprites' sizes, pivots and pixels per unit (export_gacha_art.py: anim-art/anim-art.json) */
let artGeoPromise: Promise<Record<string, [number, number, number, number, number]>> | null = null;
function loadArtGeo() {
  artGeoPromise ??= fetch(assetUrl("/assets/gacha/anim-art/anim-art.json")).then((r) => (r.ok ? r.json() : {}), () => ({}));
  return artGeoPromise;
}

let scenePromise: Promise<SceneJson> | null = null;
function loadScene(): Promise<SceneJson> {
  if (!scenePromise) {
    scenePromise = fetch(assetUrl("/assets/gacha/anim/scene.json")).then((r) => {
      if (!r.ok) throw new Error(`scene.json: HTTP ${r.status}`);
      return r.json();
    });
    scenePromise.catch(() => (scenePromise = null));
  }
  return scenePromise;
}

const PACK = "AnimationRoot/PackPlayable";
const CARD = "AnimationRoot/CardPlayable";
/** PackAnimationPlayer's renderers (its serialized fields in scene.json) */
const PACK_FULL = 411;
const PACK_01 = 412;
const PACK_SPLIT = Array.from({ length: 19 }, (_, i) => 414 + i);
const CARD_SET_BACK = [458, 480, 502, 524, 546, 568, 590, 612, 634, 656];
/** CardAnimationPlayer's renderers */
const CARD_BACK = 99;
const CARD_FRONT = 102;
const UR_CUT_IN = 8;
const UR_LOGO = 9;

const URISH = new Set(["UR", "BR", "mUR", "mBR", "LR"]);
/** CardAnimationPlayer._assets' EffectBackground systems (effect_bg_particle_r / sr / ur / lr): PlayInternalAsync turns
 * on the one for the card's rarity and off the others; the timeline doesn't */
const EFFECT_BG: Record<string, number> = { R: 109, SR: 119, UR: 137, LR: 156 };

type Phase =
  | { kind: "loading" }
  | { kind: "pack"; t: number; broke: boolean }
  | { kind: "card"; i: number; t: number; broke: boolean; movie: "in" | "loop" | null; info: boolean }
  | { kind: "done" };

export function GachaAnimation({ bannerId, cards, index, ownedBefore, t: s, onDone }: {
  bannerId: number;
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
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const on = () => setSize({ w: innerWidth, h: innerHeight });
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  // the frame: the game's 1080 × 1920, fitted to the screen
  const u = Math.min(size.h / 1920, size.w / 1080);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let scene: GachaScene | null = null;
    let raf = 0;
    let last = performance.now();
    let cancelled = false;
    Promise.all([loadScene(), loadArtGeo()]).then(
      ([data, artGeo]) => {
        if (cancelled) return;
        scene = new GachaScene(canvas, data, [PACK, CARD]);
        void loadParticles().then((pj) => pj && !cancelled && scene?.setParticles(pj));
        // dev builds: the scene for inspection from the console
        if (import.meta.env.DEV) (window as unknown as { __gachaScene?: GachaScene }).__gachaScene = scene;
        scene.resize(1080 * u, 1920 * u);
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

        // SetPackSprites: the banner's pack, at its sprites' sizes and pivots (pack/<id>/pack.json)
        void fetch(assetUrl(`/assets/gacha/pack/${bannerId}/pack.json`))
          .then((r) => (r.ok ? r.json() : null))
          .then((geo: Record<string, [number, number, number, number, number]> | null) => {
            if (!geo || cancelled || !scene) return;
            const art = (k: string) => {
              const [w, h, px, py, ppu] = geo[k];
              return { url: `/assets/gacha/pack/${bannerId}/${k}.webp`, w, h, pivot: [px, py] as [number, number], ppu };
            };
            if (geo.full) scene.setSprite(PACK_FULL, art("full"));
            if (geo["01"]) scene.setSprite(PACK_01, art("01"));
            PACK_SPLIT.forEach((id, i) => geo[`turn_${String(i).padStart(2, "0")}`] && scene!.setSprite(id, art(`turn_${String(i).padStart(2, "0")}`)));
          });
        // SetCardBackgrounds
        const back = (r: string) => {
          const g = animGroup(r);
          const name = g === "LR" ? "lr" : g === "UR" ? "ur" : g === "SR" ? "sr" : "r";
          const sp = data.sprites[`card_set_back_sprite_${name}`];
          return { url: `/assets/gacha/anim/${sp.file}`, w: sp.w, h: sp.h, pivot: sp.pivot, ppu: sp.ppu };
        };
        CARD_SET_BACK.forEach((id, i) => scene!.setSprite(id, back(i < cards.length ? index.cards[cards[i].series].r : "R")));

        // which cards play after a Skip: not ones you already had below UR (CardAnimationPlayer.PlayAsync)
        const plays = (i: number) => {
          const r = index.cards[cards[i].series].r;
          return !(skipRef.current && cards.length >= 2 && ownedBefore.has(cards[i].series) && !URISH.has(r));
        };
        const nextCard = (from: number) => {
          for (let i = from; i < cards.length; i++) if (plays(i)) return i;
          return -1;
        };
        const art = (name: string) => {
          const [w, h, px, py, ppu] = artGeo[name] ?? [720, 990, 0.5, 0.5, 100];
          return { url: `/assets/gacha/anim-art/${name}.webp`, w, h, pivot: [px, py] as [number, number], ppu };
        };
        const setupCard = (i: number) => {
          const c = index.cards[cards[i].series];
          scene!.setSprite(CARD_BACK, art("image_gacha_card_back"));
          // the card's face (the game crops its full art through a card-shaped mask: CardFullFocusView3d; here its
          // middle-vertical art, the game's own portrait crop at the same aspect)
          scene!.setSprite(CARD_FRONT, { url: `/assets/gacha/card/${cards[i].series}.webp`, w: 720, h: 990 });
          if (c.ebg) scene!.setSprite(UR_CUT_IN, art(`image_gacha_effect_bg_${String(c.ebg).padStart(5, "0")}`));
          if (c.unit) scene!.setSprite(UR_LOGO, art(`image_gacha_unit_logo_${c.unit}`));
        };

        const pose = emptyPose();
        let frameDt = 0;
        const draw = (tl: Timeline, t: number, muted: (g: string | null) => boolean, root: "pack" | "card", group?: string) => {
          pose.props.clear();
          pose.active.clear();
          evaluate(data, tl, t, pose, muted);
          evaluateOneshots(data, tl, t, pose, muted);
          if (group) for (const [g, id] of Object.entries(EFFECT_BG)) pose.active.set(id, g === group);
          scene!.apply(pose);
          const packRoot = scene!.objects.get(403);
          const cardRoot = scene!.objects.get(4);
          if (packRoot) packRoot.visible = root === "pack";
          if (cardRoot) cardRoot.visible = root === "card";
          scene!.updateParticles(frameDt);
          scene!.render();
        };

        setPhase({ kind: "pack", t: 0, broke: false });
        if (!multi) setSkipShown(false);
        const frame = (now: number) => {
          // a frame's step, capped as Unity caps it (Time.maximumDeltaTime, 1/3 s by default)
          const dt = Math.min(1 / 3, (now - last) / 1000);
          frameDt = dt;
          last = now;
          const p = phaseRef.current;
          const tap = tapRef.current;
          tapRef.current = false;
          if (p.kind === "pack") {
            let t = p.t + dt;
            let broke = p.broke || (tap && stateAt(packStates, p.t).state === 2);
            const st = stateAt(packStates, t);
            // EntryLoop: the AwaitTapClip loops until a tap breaks it
            if (st.state === 2 && !broke && t >= st.end - 1e-6) t = st.start + ((t - st.start) % (st.end - st.start));
            // Upgrade: jumped over to OpenIn (PackSequenceTrack.OnStateChange, no upgrade card)
            if (st.state === 5) t = packStates.find((x) => x.state === 6)?.start ?? t;
            // the skip button shows at Open for a 1-pull (StanbySetActiveSkipButtonObject)
            if (st.state >= 3 && !multi && !skipRef.current) setSkipShown(true);
            if (st.state === 7 || skipRef.current) {
              const i = nextCard(0);
              if (i < 0) return finish();
              setupCard(i);
              if (multi && !skipRef.current) setSkipShown(true);
              phaseRef.current = { kind: "card", i, t: 0, broke: false, movie: null, info: false };
              setPhase(phaseRef.current);
            } else {
              phaseRef.current = { kind: "pack", t, broke };
              draw(pack, t, packMuted, "pack");
            }
          } else if (p.kind === "card") {
            const card = index.cards[cards[p.i].series];
            const group = animGroup(card.r);
            const muted = (g: string | null) => g !== null && g !== group;
            const states = sequenceStates(cardTl, "CardSequenceTrack", muted);
            const ur = group === "UR" || group === "LR";
            const owned = ownedBefore.has(cards[p.i].series);
            let { t, broke, movie, info } = p;
            const st = stateAt(states, t);
            const at = (state: number) => states.find((x) => x.state === state);
            let end = false;
            if (tap) {
              if (st.state === 1 && !ur) t = at(2)?.start ?? t; // turn the card
              else if (st.state === 2 && ur && owned && t >= 1.5) {
                t = at(4)?.start ?? t; // skip the cut-in to the loop
                movie = card.r === "DR" ? null : "loop";
              } else if (st.state === 3 && ur) {
                t = at(4)?.start ?? t;
                movie = "loop";
              } else if (st.state === 4) end = true;
            }
            if (!end) {
              if (st.state === 3 && ur && movie !== "loop") {
                // PlayMovieClip: the timeline holds on the clip's start while the intro plays
                t = st.start;
                if (!movie) movie = "in";
              } else if (st.state === 3 && ur) {
                // the intro has ended: on to Loop with the loop movie (PlayUrMovieInternal)
                t = at(4)?.start ?? t;
              } else t += dt;
              const now2 = stateAt(states, t);
              // Loop: the AwaitTapClip loops until a tap
              if (now2.state === 4 && !broke && t >= now2.end - 1e-6) t = now2.start + ((t - now2.start) % (now2.end - now2.start));
              for (const { marker } of markersBetween(cardTl, p.t, t, muted)) if (marker.type === "OpenCardInfoMaker") info = true;
              if (now2.state === 5) end = true;
            }
            if (end || skipRef.current) {
              const i = nextCard(p.i + 1);
              if (i < 0) return finish();
              setupCard(i);
              phaseRef.current = { kind: "card", i, t: 0, broke: false, movie: null, info: false };
              setPhase(phaseRef.current);
            } else {
              phaseRef.current = { kind: "card", i: p.i, t, broke, movie, info };
              if (movie !== p.movie || info !== p.info) setPhase(phaseRef.current);
              draw(cardTl, t, muted, "card", group === "DR" ? "R" : group);
            }
          }
          raf = requestAnimationFrame(frame);
        };
        const finish = () => {
          phaseRef.current = { kind: "done" };
          setPhase(phaseRef.current);
          onDone();
        };
        raf = requestAnimationFrame(frame);
      },
      (e) => setError(String(e)),
    );
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      scene?.dispose();
    };
    // the pull is fixed for the component's life
  }, []);

  useEffect(() => {
    // the canvas follows the frame
    const c = canvasRef.current;
    if (c) c.style.width = `${1080 * u}px`;
  }, [u]);

  const card = phase.kind === "card" ? cards[phase.i] : null;
  const info = card ? index.cards[card.series] : null;
  const movieUrl = card && phase.kind === "card" && phase.movie ? assetUrl(`/assets/gacha/ur-get/${card.series}_${phase.movie}.mp4`) : null;

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-black"
      onPointerDown={() => (tapRef.current = true)}
      role="dialog"
      aria-modal="true"
      aria-label={s.resultTitle}
    >
      <div className="relative overflow-hidden" style={{ width: 1080 * u, height: 1920 * u }}>
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
        {movieUrl && (
          // UrVideoSet: the intro, then the loop, over the scene
          <video
            key={movieUrl}
            src={movieUrl}
            muted
            autoPlay
            playsInline
            loop={phase.kind === "card" && phase.movie === "loop"}
            onEnded={() => {
              const p = phaseRef.current;
              if (p.kind === "card" && p.movie === "in") {
                phaseRef.current = { ...p, movie: "loop" };
                setPhase(phaseRef.current);
              }
            }}
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
        {/* GachaCardInfo: bottom left (72, 110), the plate image_gacha_cardinfo_<chara>_<rarity> and the card's name */}
        {phase.kind === "card" && phase.info && info && (
          <div className="pointer-events-none absolute motion-safe:animate-[gachaCellIn_300ms_ease-out_both]" style={{ left: 72 * u, bottom: 110 * u }}>
            <img src={assetUrl(`/assets/gacha/anim-art/image_gacha_cardinfo_${info.ch}_${info.f.slice(0, 2)}.webp`)} alt="" style={{ width: 544 * u, height: 128 * u }} onError={(e) => (e.currentTarget.style.display = "none")} />
            <div className="font-jp font-bold text-white drop-shadow" style={{ fontSize: 40 * u, marginTop: 8 * u }}>
              {info.name}
            </div>
          </div>
        )}
        {error && <p className="absolute inset-x-0 top-1/3 text-center font-jp text-sm text-white">{error}</p>}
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
            className="absolute focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            style={{ right: 40 * u, top: 40 * u, width: 152 * u, height: 152 * u }}
          >
            <img src={assetUrl("/assets/gacha/ui/ui_gacha_btn_skip.webp")} alt="" className="h-full w-full" />
          </button>
        )}
      </div>
    </div>
  );
}
