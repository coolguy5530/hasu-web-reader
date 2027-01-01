import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { CAMPUS_PLACE, CampusStage, npcWhere, unbuildable, type Npc } from "./campusStage";
import { startPlaceOf } from "./walkState";
import { Joystick } from "./Joystick";
import { Dialogue } from "./Dialogue";
import { Minimap } from "./Minimap";
import { CampusHud, type HudPrompt } from "./hud/CampusHud";
import { SIGN_REACH } from "./hud/doorNames";
import type { SignSource } from "./hud/SignNames";
import type { KeyHandler, KeyLike } from "./walkState";
import { campusCostume, loadCampusData, type CampusData, type CampusTalk, type TalkOffer } from "./npcs";
import { isTouch } from "../live/touch";
import { runsUnityCampus } from "./device";
import { characterOf } from "../live/wardrobe";
import MinigameOverlay from "./minigames/MinigameOverlay";
import { CampusList, type ListItem } from "./lists/CampusList";
import { KeyCap } from "./hud/KeyCap";
import { wardrobeItems } from "./lists/wardrobe";
import { clockItems, seasonItems } from "./lists/pickers";
import { PlacesMap } from "./places/PlacesMap";
import { campusSheets, type FloorData } from "./places/campusSheet";
import { floorPlanUrl, floorPlans, roomManifest } from "./referenceRoom";
import { CAMPUS_AREA, CAMPUS_PX_PER_M } from "./places/atlas";
import { infoOf } from "./season";
import { assetUrl } from "../remoteAssets";
import { loadCostumeCatalog, outfitOf, type CostumeCatalog } from "../live/wardrobe";
import { BookOpen, Shirt } from "lucide-react";
import { CampusShows, type ShowPickerState } from "./shows";
import { ConcertBar } from "./hud/ConcertBar";
import { ShowPicker } from "./hud/ShowPicker";
import { useCampusDebug } from "./debug/CampusDebug";
import { useQuest } from "./quests/useQuest";
import { applyQuestEnvironment, questEnvironmentTarget, questPartListItems, questStepListItems } from "./quests/questUi";
import { QuestTracker } from "./quests/QuestTracker";
import { QuestSceneWindow } from "./quests/QuestSceneWindow";
import { sceneTalk } from "./quests/sceneLines";
import { AudioMixer } from "../AudioMixerSingleton";
import { voicePart } from "./voiceData";
import { voiceUrl } from "./chatVoice";
import { sceneFrame } from "./quests/sceneFrame";
import { showsAnyone } from "./quests/scenePlace";
import { isOffScreenPosition } from "./quests/model";
import { useQuestWaypoint } from "./quests/useQuestWaypoint";

/** Who you walk as when the link doesn't say: Kaho in her winter uniform with loafers (制服(冬)_ローファー). */
const DEFAULT_PLAYER = "3d_costume_1006103101";
/** Where you start: on the road in from the main gate, beside its hedge (its floor at y −1.22), facing the school (−z). */
const START = { x: 4, y: -1.22, z: 30, yaw: Math.PI };

/**
 * The campus walk (docs/campus.md): the game's campus through the school day (K: daylight.ts), to walk round as a member, from behind,
 * meeting the members who performed it and hearing what the story has them say there, as the story plays it. A joystick on touch
 * screens (WASD or the arrow keys elsewhere, Shift to walk), a drag turns the view, a pinch or the wheel zooms; the
 * prompt's button (or E) does what can be done where she is (walkState.ts: talk when someone's near); Characters (or C)
 * walks as someone else (hud/CampusHud.tsx). `?place=<id>` starts at a place. ` (or `?debug=1`) is the debug mode, G the
 * diagnostics panel (debug/CampusDebug.tsx).
 */
export default function CampusGame() {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<CampusStage | null>(null);
  /** The same stage, as state: the debug mode starts on it once it's made. */
  const [madeStage, setMadeStage] = useState<CampusStage | null>(null);
  /** The shows watched where they stand (shows.ts): the performance session and its picker. */
  const shows = useRef<CampusShows | null>(null);
  const bindPickerKeys = useCallback((keys: (e: KeyLike) => boolean) => shows.current?.bindPickerKeys(keys) ?? (() => {}), []);
  const [picker, setPicker] = useState<ShowPickerState | null>(null);
  /** The school day's clock chip (schedule.ts): its words, each tick, so it moves on while nothing else redraws. */
  const [clockText, setClockText] = useState("");
  /** The nearest members' chat's line (living.ts), for the overheard chip. */
  const [overheard, setOverheard] = useState<{ speakerJa: string; ja: string; en: string | null; watch: "Watch" | "Stop watching" | null } | null>(null);
  // (the walk's state lives in the stage, walkState.ts: drawn again when it changes)
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [data, setData] = useState<CampusData | null>(null);
  const [map, setMap] = useState<ReturnType<CampusStage["renderMap"]>>(null);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [talk, setTalk] = useState<{ npc: Npc; talk: CampusTalk; offer: TalkOffer | null } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** The side list open (lists/CampusList.tsx), and the costume catalog the wardrobe is drawn from. */
  const [list, setList] = useState<"wardrobe" | "seasons" | "clock" | "quests" | null>(null);
  const [questListView, setQuestListView] = useState<"parts" | "steps">("parts");
  const [scene2d, setScene2d] = useState(false);
  /** A 3D step's scene playing in the walk (quests/sceneStage.ts): whether its cast is in yet. */
  const [scene3d, setScene3d] = useState<{ ready: boolean; picture: boolean } | null>(null);
  const quest = useQuest();
  const [catalog, setCatalog] = useState<CostumeCatalog | null>(null);
  /** Places (M, the minimap), and the campus's picture for it (drawn the first time it opens). */
  const [places, setPlaces] = useState(false);
  const [atlasPicture, setAtlasPicture] = useState<ReturnType<CampusStage["renderArea"]>>(null);
  /** The buildings' floor plans for Places, fetched the first time it opens (null until then, or without them). */
  const [floors, setFloors] = useState<FloorData | null>(null);
  const touch = isTouch();
  const unity = runsUnityCampus();
  const debug = useCampusDebug(madeStage, touch);
  const walk = stage.current?.walk;
  const status = walk?.status ?? "loading";
  const loading = walk?.loading ?? true;
  // a minigame's place (minigames/frame.ts): its own HUD instead of the walk's
  const game = stage.current?.minigames.game ?? null;
  // a show playing (shows.ts): its concert bar instead of the walk's HUD and map; the joystick while she walks in its crowd
  const session = shows.current?.session ?? null;
  const performing = !!session?.active;
  // (the minimap and the crowd are the campus's: `CampusHud.OnCampus`)
  const onCampus = stage.current?.place === CAMPUS_PLACE;
  // the story quest's way to its step's place (quests/route.ts): the marker in the world, the minimap's pin, the tracker's
  // next door; while she walks (not in a talk, a list, Places, a minigame or a show, nor with the debug mode's HUD hidden)
  const way = useQuestWaypoint(
    madeStage,
    quest.currentStep,
    !debug.hideHud && status === "ready" && !game && !performing && !talk && !scene2d && !scene3d && !places && list === null && walk?.top === "walk",
  );
  // a 3D step's scene plays where it happens once she's there: on the story's set where the place is it
  // (quests/sceneFrame.ts), placed where she stands where the story has a 2D picture behind its cast (scenePlace.ts), or
  // the story's picture alone where it shows no one
  const step = quest.currentStep, scenario = quest.activeScenario;
  const frame = useMemo(
    () => (step && scenario ? sceneFrame(scenario.turns[step.startTurn], step.propSet, step.placeId) : null),
    [step, scenario],
  );
  // (its lines as the staging plays them, once a step; whom each shows decides placed or picture, as the stage reads them)
  const stepTalk = useMemo(() => (step?.mode === "3d" && scenario ? sceneTalk(scenario.turns, step) : null), [step, scenario]);
  const lineShows = useMemo(
    () => stepTalk?.lines.map((l) => Object.values(l[6]?.p ?? {}).some((p) => !isOffScreenPosition(p))) ?? [],
    [stepTalk],
  );
  const sceneKind = !stepTalk ? null : frame ? "set" : showsAnyone(stepTalk) ? "placed" : "picture";
  const canStartScene = !!sceneKind && way?.kind === "here" && !scene3d && !scene2d;
  const startScene = useCallback((): boolean => {
    const s = stage.current;
    if (!s || !sceneKind || !step || !scenario || !stepTalk || s.walk.taken) return false;
    if (sceneKind === "picture") {
      setScene2d(true);
      return true;
    }
    // (each of the cast the step shows, in her costume there; one only heard isn't built)
    const costumes = new Map(Object.entries(step.costumesByCharacter).map(([cid, keys]) => [Number(cid), keys[0]] as const));
    const talk = stepTalk;
    // (its first voice started in this tap and held: the cast loads after it, and a phone plays a voice only from a
    // gesture; the staging's playVoice of the same part goes on from the hold)
    const first = voicePart(talk.lines[0]);
    if (first) {
      AudioMixer.playVoice(voiceUrl(first[0]), { startSec: first[1], endSec: first[2] });
      AudioMixer.holdVoice();
    }
    const picture = sceneKind === "placed";
    setScene3d({ ready: false, picture });
    void s.playQuestScene(talk, frame, costumes, quest.chapter.playerCid).then((r) => {
      if (stage.current !== s) return;
      if (r === "started") setScene3d((was) => (was ? { ready: true, picture } : was));
      // (no one to place after all: its picture, as the story shows it)
      else if (r === "nobody") {
        setScene3d(null);
        setScene2d(true);
      } else {
        setScene3d(null);
        // (closed while it loaded, or let go: no note)
        if (r === "failed") {
          AudioMixer.stopVoice();
          setNote("Couldn't load the scene.");
        }
      }
    });
    return true;
  }, [sceneKind, frame, step, scenario, stepTalk, quest.chapter.playerCid]);
  const sceneAct = useRef({ can: false, start: startScene });
  sceneAct.current = { can: canStartScene, start: startScene };
  // E there starts it (walkState.ts ACTS: after a talk, giving way to a door as a talk does)
  useEffect(() => {
    const s = madeStage;
    if (!s) return;
    s.walk.setAct("scene", {
      prompt: () => (sceneAct.current.can ? "Start scene" : null),
      run: () => sceneAct.current.can && sceneAct.current.start(),
      yields: ["door", "exit"],
    });
    return () => s.walk.setAct("scene", null);
  }, [madeStage]);
  const endScene = useCallback(() => {
    stage.current?.endQuestScene();
    setScene3d(null);
  }, []);
  // (the stage let the scene go itself, its place going: its window closes)
  useEffect(() => {
    if (!madeStage) return;
    madeStage.onSceneDropped = () => setScene3d(null);
    return () => void (madeStage.onSceneDropped = undefined);
  }, [madeStage]);

  useEffect(() => {
    const s = new CampusStage(host.current!);
    stage.current = s;
    setMadeStage(s);
    const sh = new CampusShows(s);
    shows.current = sh;
    sh.onPicker = setPicker;
    const stopShows = sh.session.subscribe(redraw);
    let mapped = false;
    s.walk.onChange = () => {
      // (drawn the first time she's on the campus: a link to a room starts there)
      if (s.walk.status === "ready" && !mapped && s.place === CAMPUS_PLACE) {
        mapped = true;
        setMap(s.renderMap());
      }
      redraw();
    };
    redraw();
    s.calendar.onChange(redraw);
    let last = 0;
    s.onTick = () => {
      const now = performance.now();
      if (now - last < 150) return;
      last = now;
      setPrompt(s.walk.here()?.prompt ?? null);
      setClockText(s.schedule.chipText);
      // (the same line keeps its object, so the chip only draws again when it changes)
      const o = s.overheardLine();
      setOverheard((was) => (was?.ja === o?.ja && was?.speakerJa === o?.speakerJa && was?.watch === o?.watch ? was : o));
    };
    const params = new URLSearchParams(location.search);
    const playerKey = params.get("as") ?? DEFAULT_PLAYER;
    void loadCampusData(characterOf(playerKey)).then((d) => {
      setData(d);
      return s.start(playerKey, START, d, startPlaceOf(location.search));
    }, (e) => {
      console.warn("[campus]", e);
      s.walk.setStatus("failed");
    });
    return () => {
      stopShows();
      sh.dispose();
      shows.current = null;
      s.dispose();
      stage.current = null;
      setMadeStage(null);
    };
  }, []);

  const endTalk = useCallback(() => {
    stage.current?.setTalking(null);
    setTalk(null);
  }, []);
  const startTalk = useCallback((n: Npc): boolean => {
    const t = stage.current?.talkOf(n, data?.as) ?? null;
    if (!t || !stage.current) return false;
    const s = stage.current;
    s.setTalking(n, t);
    // (her Start ends the talk, then does what she offered)
    const o = s.offerFor?.(n) ?? null;
    const offer = o && { label: o.label, accept: () => (endTalk(), o.accept()) };
    setTalk({ npc: n, talk: t, offer });
    setPrompt(null);
    return true;
  }, [data?.as, endTalk]);

  /** Walk as her (Characters): her talks, then her model where you stood; the link says who you are now. */
  const walkAs = useCallback(async (cid: number) => {
    const s = stage.current;
    if (!s || s.walk.busy) return;
    endTalk();
    const failed = `Couldn't load ${data?.npcs.find((n) => n.cid === cid)?.name ?? "that member"}.`;
    try {
      const key = campusCostume(cid);
      const d = await loadCampusData(cid);
      const ok = await s.walkAs(key, d);
      if (stage.current !== s) return;
      // (whom she stood by may be who she is now: asked again on the next tick)
      setPrompt(null);
      if (!ok) {
        setNote(failed);
        return;
      }
      setData(d);
      const url = new URL(location.href);
      url.searchParams.set("as", key);
      history.replaceState(history.state, "", url);
    } catch (e) {
      console.warn("[campus] walk as", cid, e);
      if (stage.current === s) setNote(failed);
    }
  }, [endTalk, data]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(t);
  }, [note]);

  /** Places (M, P, the minimap): the campus drawn from above the first time, in more detail than the minimap's. */
  const showPlaces = useCallback(() => {
    const s = stage.current;
    if (!s || s.walk.taken) return;
    setPlaces(true);
  }, []);
  // (its picture drawn once it's on screen, not in the tap that opens it: a phone's tap would wait on the GPU; drawn each
  // time it opens, as the campus is then: the clock's hour and the month dress it, item 29)
  useEffect(() => {
    if (!places) {
      setAtlasPicture(null);
      return;
    }
    if (atlasPicture) return;
    const r = requestAnimationFrame(() => setAtlasPicture(stage.current?.renderArea(CAMPUS_AREA, CAMPUS_PX_PER_M) ?? null));
    return () => cancelAnimationFrame(r);
  }, [places, atlasPicture]);
  useEffect(() => {
    if (!places || floors) return;
    let live = true;
    Promise.all([roomManifest(), floorPlans()]).then(([manifest, plans]) => {
      if (live) setFloors({ manifest, plans, url: floorPlanUrl });
    }, (e) => console.warn("[campus] floor plans", e));
    return () => void (live = false);
  }, [places, floors]);
  /** Her wardrobe (F, or the button): the costume catalog first, once; opened only if the walk's still free by then. */
  const showWardrobe = useCallback(() => {
    if (stage.current?.walk.taken) return;
    void loadCostumeCatalog().then((c) => {
      setCatalog(c);
      if (!stage.current?.walk.taken) setList((l) => l ?? "wardrobe");
    }, (e) => {
      console.warn("[campus] costume catalog", e);
      setNote("Couldn't load the wardrobe.");
    });
  }, []);
  // E by her wardrobe in her own room opens it too (`CampusBootstrap.Act.Wardrobe`, walkState.ts ACTS)
  useEffect(() => {
    const s = stage.current;
    if (!s) return;
    s.walk.setAct("wardrobe", {
      prompt: () => (s.atWardrobe() ? "Open the wardrobe" : null),
      run: () => {
        if (!s.atWardrobe()) return false;
        showWardrobe();
        return true;
      },
    });
    return () => s.walk.setAct("wardrobe", null);
  }, [showWardrobe]);
  /** Put an outfit of hers on her where she stands (CampusBootstrap.Wear): her talks stay hers; the link says what she wears. */
  const wear = useCallback(async (id: string) => {
    const s = stage.current;
    // (her outfit, whatever head she has on: the one ticked)
    if (!s || s.walk.busy || !s.playerKey || id === outfitOf(s.playerKey)) return;
    const ok = await s.wear(id);
    if (stage.current !== s) return;
    if (!ok) {
      setNote("Couldn't put that on.");
      return;
    }
    redraw();
    const url = new URL(location.href);
    url.searchParams.set("as", id);
    history.replaceState(history.state, "", url);
  }, []);
  // who she is: the talks' player, or the link's (npcs.json, for anyone outside The Buds, names none)
  const playing = data?.as ?? characterOf(new URLSearchParams(location.search).get("as") ?? DEFAULT_PLAYER);
  const hudPrompt = useMemo<HudPrompt | null>(
    () => (prompt && !talk ? { label: prompt, press: () => void stage.current?.walk.interact() } : null),
    [prompt, talk],
  );
  // (door names: the doors where she is, stage.signs; nearer in a room, as the Unity walk's)
  const signs = useMemo<SignSource | null>(() => {
    const s = stage.current;
    return s && status === "ready"
      ? { camera: s.camera, from: () => s.playerPosition, signs: () => s.signs, reach: () => (s.place === CAMPUS_PLACE ? SIGN_REACH.campus : SIGN_REACH.room) }
      : null;
  }, [status]);
  // the crowd on the road in from the gate (B, the pill): off by default
  const toggleCrowd = useCallback(() => {
    const s = stage.current;
    if (!s) return;
    s.setCrowd(!s.crowdOn);
    redraw();
  }, []);
  // the HUD's keys, then the lists': F her wardrobe (only while the walk has the keys)
  const setWalkKeys = useCallback((keys: KeyHandler | null) => {
    if (!stage.current) return;
    stage.current.hudKeys = (e) => {
      if (keys?.(e)) return true;
      // (in her own room: CampusBootstrap's `mine`)
      if (e.code === "KeyF" && !e.repeat && !stage.current?.walk.taken && stage.current?.inOwnRoom) {
        showWardrobe();
        return true;
      }
      // T the month (the season / date list)
      if (e.code === "KeyT" && !e.repeat && !stage.current?.walk.taken) {
        setList("seasons");
        return true;
      }
      // J story quests (M8)
      if (e.code === "KeyJ" && !e.repeat && !stage.current?.walk.taken) {
        setQuestListView("parts");
        setList("quests");
        return true;
      }
      // M (or P) Places
      if ((e.code === "KeyM" || e.code === "KeyP") && !e.repeat && !stage.current?.walk.taken) {
        showPlaces();
        return true;
      }
      return false;
    };
  }, [showWardrobe, showPlaces]);
  const setTalkKeys = useCallback((keys: KeyHandler | null) => {
    if (stage.current) stage.current.talkKeys = keys;
  }, []);

  // the side list open (lists/): its heading and items, as the walk has them now
  const sideList = ((): { heading: string; items: ListItem[] } | null => {
    const s = stage.current;
    if (!s || !list) return null;
    if (list === "wardrobe") {
      if (!catalog || !s.playerKey) return null;
      const items = wardrobeItems(catalog, characterOf(s.playerKey), s.playerKey, (id) => void wear(id));
      return { heading: `Wardrobe  ·  ${items.length}`, items };
    }
    if (list === "seasons") return { heading: "Season / Date", items: seasonItems(s.calendar, () => s.walk.busy) };
    if (list === "quests") {
      if (questListView === "steps" && quest.activePart) {
        return {
          heading: `${quest.activePart.partTitleJp || quest.activePart.partTitleEn}  ·  Steps`,
          items: questStepListItems(quest.activePart, quest.progress, {
            onSelectStep: (idx) => {
              quest.jump(idx);
              setList(null);
            },
            onBackToParts: () => setQuestListView("parts"),
            onAbandon: () => {
              setScene2d(false);
              quest.abandon();
              setQuestListView("parts");
              setList(null);
            },
          }),
        };
      }
      const chTitle = quest.chapterIndex?.titleEn || quest.chapterIndex?.title || `${quest.chapter.term} ${quest.chapter.month}`;
      return {
        heading: `Quests  ·  ${chTitle}`,
        items: questPartListItems(quest.chapter, quest.progress, {
          chapterIndex: quest.chapterIndex,
          loadedParts: quest.loadedParts,
          onSelectPart: (slug) => {
            setScene2d(false);
            applyQuestEnvironment(questEnvironmentTarget(quest.chapter), {
              busy: s.walk.busy,
              playingCid: playing,
              setSeason: (season) => s.calendar.setSeason(season),
              setPinnedSlot: s.clock
                ? (slot) => {
                    s.clock?.setPinned(slot);
                    setClockText(s.schedule.chipText);
                  }
                : undefined,
              walkAs: (cid) => void walkAs(cid),
            });
            void quest.startQuest(slug);
            setList(null);
          },
          onViewActiveSteps: quest.activePart ? () => setQuestListView("steps") : undefined,
          onAbandon: () => {
            setScene2d(false);
            quest.abandon();
            setList(null);
          },
        }),
      };
    }
    return s.clock ? clockItems(s.clock, () => setList(null)) : null;
  })();

  // E's first act: talking to the member near her (walkState.ts ACTS), but a door in its reach wins (hasu-campus #196)
  useEffect(() => {
    const s = stage.current;
    if (!s) return;
    s.walk.setAct("talk", {
      prompt: () => {
        // (only someone with something to say: otherwise E goes on to the next act here)
        const n = s.nearestNpc();
        return n ? s.talkPrompt(n) : null;
      },
      run: () => {
        const n = s.nearestNpc();
        return n ? startTalk(n) : false;
      },
      yields: ["door", "exit"],
    });
    return () => s.walk.setAct("talk", null);
  }, [startTalk]);

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-ink text-fg">
      <div ref={host} className="absolute inset-0" />
      {debug.layer}
      {/* (the debug mode's Hide HUD: the 3D view alone) */}
      {!debug.hideHud && <>
      {!game && !performing && !scene3d && !scene2d && onCampus && status === "ready" && map && stage.current && <Minimap stage={stage.current} map={map} onOpen={showPlaces} waypoint={way?.kind === "door" || way?.kind === "spot" ? way.at : null} />}
      {touch && status === "ready" && (walk?.top === "walk" || (walk?.top === "show" && session?.walking)) && (
        <Joystick onChange={(x, y) => {
          if (stage.current) stage.current.stick = { x, y };
        }} />
      )}
      {game && stage.current && (
        <MinigameOverlay game={game} place={stage.current.minigames} onBack={() => stage.current?.leaveMinigame()} />
      )}
      {session && <ConcertBar session={session} touch={touch} />}
      {picker && (
        <ShowPicker
          title={picker.title}
          sub={picker.sub}
          items={picker.items}
          close={() => shows.current?.cancelPicker()}
          bindKeys={bindPickerKeys}
        />
      )}
      {walk && !game && !performing && (
        <CampusHud
          status={status}
          walk={walk}
          busy={walk.busy}
          loading={loading}
          touch={touch}
          note={note}
          // (a side list open counts: the HUD's own menu, on the same layer, closes and can't open over it)
          talking={(walk.top !== "walk" && walk.top !== "menu") || list !== null || places}
          prompt={hudPrompt}
          clock={onCampus && stage.current?.clock && clockText ? { text: clockText, open: () => setList("clock") } : null}
          crowd={status === "ready" && onCampus && stage.current ? { on: stage.current.crowdOn, toggle: toggleCrowd } : null}
          overheard={overheard ? { ...overheard, toggleWatch: () => void stage.current?.toggleWatch() } : null}
          signs={signs}
          members={data?.npcs ?? []}
          playing={playing}
          walkAs={(cid) => void walkAs(cid)}
          setWalkKeys={setWalkKeys}
          corner={
            <>
              {status === "ready" && !walk.taken && (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    setQuestListView("parts");
                    setList("quests");
                  }}
                  aria-label="Quests"
                  className="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full bg-black/60 px-3 text-sm text-white shadow"
                >
                  {touch ? <BookOpen size={18} aria-hidden /> : <><KeyCap k="J" height={22} />Quests</>}
                </button>
              )}
              {status === "ready" && !walk.taken && stage.current?.inOwnRoom && (
                <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={showWardrobe} aria-label="Wardrobe" className="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full bg-black/60 px-3 text-sm text-white shadow">
                  {/* (an icon alone on touch screens, as Characters is: the row beside the minimap is full at 390 px) */}
                  {touch ? <Shirt size={18} aria-hidden /> : <><KeyCap k="F" height={22} />Wardrobe</>}
                </button>
              )}
              {/* the Unity version (docs/campus.md, "The Unity version"), kept on computers for a while to compare (the user,
                  2026-12-31); from md up, where the row (unwrapped from sm) still clears the minimap */}
              {unity && (
                <a href="./campus-full.html" onPointerDown={(e) => e.stopPropagation()} className="hidden min-h-11 items-center rounded-full bg-black/40 px-3 text-xs text-white/80 shadow md:flex">
                  Unity version
                </a>
              )}
              <a href="./" aria-label="Home" className="flex min-h-11 items-center rounded-full bg-white px-3 text-sm text-ink shadow">
                Home
              </a>
            </>
          }
        />
      )}
      {status === "ready" && walk && !game && !performing && !talk && !scene2d && !scene3d && !places && list === null && walk.top === "walk" && (
        <QuestTracker
          part={quest.activePart}
          step={quest.currentStep}
          loading={quest.loading}
          error={quest.error}
          touch={touch}
          onCampus={onCampus}
          way={way}
          onGo={() => {
            const id = quest.currentStep?.placeId;
            if (id) stage.current?.jump(id);
          }}
          onStartScene={canStartScene ? () => void startScene() : undefined}
          onPlay2D={() => {
            if (quest.currentStep?.mode === "2d" && quest.activeScenario) setScene2d(true);
          }}
          onAdvance={quest.advance}
          onOpenList={() => {
            setQuestListView(quest.activePart ? "steps" : "parts");
            setList("quests");
          }}
        />
      )}
      {places && walk && stage.current && (() => {
        const s = stage.current;
        const sheets = campusSheets({
          place: s.place,
          playerPlace: () => s.playerPlace,
          // (as the minimap has them: each where she is, built or not; none whose costume didn't load)
          members: () => s.npcs.flatMap((n) => {
            const at = npcWhere(n);
            return at && !unbuildable(n) ? [{ cid: n.data.cid, x: at.x, z: at.z }] : [];
          }),
          canGoTo: (id) => s.canGoTo(id),
          roomThumb: (id) => assetUrl(`/assets/3d/room_thumbs/${id}.webp`),
        }, atlasPicture, floors);
        return (
          <PlacesMap
            sheets={sheets}
            walk={walk}
            seasonWords={`Season / Date: ${infoOf(s.calendar.season).shortLabel}`}
            // (the month's list takes the map's place, as Unity's)
            onSeason={() => {
              setPlaces(false);
              setList("seasons");
            }}
            onTravel={(id) => {
              setPlaces(false);
              s.jump(id);
            }}
            onClose={() => setPlaces(false)}
          />
        );
      })()}
      {sideList && walk && (
        <CampusList
          id={list === "quests" ? `quests-${questListView}` : list!}
          heading={sideList.heading}
          items={sideList.items}
          walk={walk}
          onClose={() => setList(null)}
        />
      )}
      {scene2d && walk && quest.activePart && quest.activeScenario && quest.currentStep && (
        <QuestSceneWindow
          part={quest.activePart}
          scenario={quest.activeScenario}
          step={quest.currentStep}
          walk={walk}
          touch={touch}
          onComplete={() => {
            setScene2d(false);
            quest.advance();
          }}
          onClose={() => setScene2d(false)}
        />
      )}
      {scene3d && walk && quest.activePart && quest.activeScenario && quest.currentStep && (
        <QuestSceneWindow
          part={quest.activePart}
          scenario={quest.activeScenario}
          step={quest.currentStep}
          walk={walk}
          touch={touch}
          scene3d={{ ready: scene3d.ready, picture: scene3d.picture, shows: lineShows, onLine: (i) => stage.current?.questSceneLine(i) }}
          onComplete={() => {
            endScene();
            quest.advance();
          }}
          onClose={endScene}
        />
      )}
      {talk && data && (
        <Dialogue
          data={data}
          npc={talk.npc.data}
          talk={talk.talk}
          offer={talk.offer}
          touch={touch}
          onLine={(i) => stage.current?.talkLine(i)}
          onClose={endTalk}
          setKeys={setTalkKeys}
        />
      )}
      </>}
    </div>
  );
}
