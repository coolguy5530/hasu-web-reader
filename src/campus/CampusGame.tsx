import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { CampusStage, type Npc } from "./campusStage";
import { startPlaceOf } from "./walkState";
import { Joystick } from "./Joystick";
import { Dialogue } from "./Dialogue";
import { Minimap } from "./Minimap";
import { CampusHud, type HudPrompt } from "./hud/CampusHud";
import { SIGN_REACH } from "./hud/doorNames";
import type { SignSource } from "./hud/SignNames";
import type { KeyHandler } from "./walkState";
import { campusCostume, loadCampusData, nextTalk, type CampusData, type CampusTalk, type TalkOffer } from "./npcs";
import { isTouch } from "../live/touch";
import { playsFullCampus } from "./device";
import { characterOf } from "../live/wardrobe";
import MinigameOverlay from "./minigames/MinigameOverlay";
import { CampusList, type ListItem } from "./lists/CampusList";
import { KeyCap } from "./hud/KeyCap";
import { wardrobeItems } from "./lists/wardrobe";
import { clockItems, seasonItems } from "./lists/pickers";
import { loadCostumeCatalog, outfitOf, type CostumeCatalog } from "../live/wardrobe";
import { BookOpen, Shirt } from "lucide-react";
import { CampusShows, type ShowPickerState } from "./shows";
import { ConcertBar, ShowPicker } from "./hud/ConcertBar";
import { useQuest } from "./quests/useQuest";
import { applyQuestEnvironment, questEnvironmentTarget, questPartListItems, questStepListItems } from "./quests/questUi";
import { QuestTracker } from "./quests/QuestTracker";
import { QuestScene2D } from "./quests/QuestScene2D";

/** Who you walk as when the link doesn't say: Kaho in her winter uniform with loafers (制服(冬)_ローファー). */
const DEFAULT_PLAYER = "3d_costume_1006103101";
/** Where you start: on the road in from the main gate, beside its hedge (its floor at y −1.22), facing the school (−z). */
const START = { x: 4, y: -1.22, z: 30, yaw: Math.PI };

/**
 * The campus walk (docs/campus.md): the game's campus through the school day (K: daylight.ts), to walk round as a member, from behind,
 * meeting the members who performed it and hearing what the story has them say there, as the story plays it. A joystick on touch
 * screens (WASD or the arrow keys elsewhere, Shift to walk), a drag turns the view, a pinch or the wheel zooms; the
 * prompt's button (or E) does what can be done where she is (walkState.ts: talk when someone's near); Characters (or C)
 * walks as someone else (hud/CampusHud.tsx). `?place=<id>` starts at a place.
 */
export default function CampusGame() {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<CampusStage | null>(null);
  /** The shows watched where they stand (shows.ts): the performance session and its picker. */
  const shows = useRef<CampusShows | null>(null);
  const [picker, setPicker] = useState<ShowPickerState | null>(null);
  /** The school day's clock chip (schedule.ts): its words, each tick, so it moves on while nothing else redraws. */
  const [clockText, setClockText] = useState("");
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
  const quest = useQuest();
  const [catalog, setCatalog] = useState<CostumeCatalog | null>(null);
  const touch = isTouch();
  const full = playsFullCampus();
  const walk = stage.current?.walk;
  const status = walk?.status ?? "loading";
  const loading = walk?.loading ?? true;
  // a minigame's place (minigames/frame.ts): its own HUD instead of the walk's
  const game = stage.current?.minigames.game ?? null;
  // a show playing (shows.ts): its concert bar instead of the walk's HUD and map; the joystick while she walks in its crowd
  const session = shows.current?.session ?? null;
  const performing = !!session?.active;
  // the phones' and touch screens' campus (src/campus/device.ts): say once what they're missing, for a few seconds past
  // the load (it's quick, so the note would otherwise flash by)
  const [fallbackNote, setFallbackNote] = useState(!full);
  useEffect(() => {
    if (status !== "ready" || !fallbackNote) return;
    const t = setTimeout(() => setFallbackNote(false), 6000);
    return () => clearTimeout(t);
  }, [status, fallbackNote]);

  useEffect(() => {
    const s = new CampusStage(host.current!);
    stage.current = s;
    const sh = new CampusShows(s);
    shows.current = sh;
    sh.onPicker = setPicker;
    const stopShows = sh.session.subscribe(redraw);
    let mapped = false;
    s.walk.onChange = () => {
      if (s.walk.status === "ready" && !mapped) {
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
    };
  }, []);

  const endTalk = useCallback(() => {
    stage.current?.setTalking(null);
    setTalk(null);
  }, []);
  const startTalk = useCallback((n: Npc): boolean => {
    const t = nextTalk(n.data, data?.as);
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
  // (door names: the places to come fill stage.signs; the campus has none yet)
  const signs = useMemo<SignSource | null>(() => {
    const s = stage.current;
    return s && status === "ready"
      ? { camera: s.camera, from: () => s.playerPosition, signs: () => s.signs, reach: () => SIGN_REACH.campus }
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
      if (e.code === "KeyF" && !e.repeat && !stage.current?.walk.taken) {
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
      return false;
    };
  }, [showWardrobe]);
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

  // E's first act: talking to the member near her (walkState.ts ACTS)
  useEffect(() => {
    const s = stage.current;
    if (!s) return;
    s.walk.setAct("talk", {
      prompt: () => {
        // (only someone with something to say: otherwise E goes on to the next act here)
        const n = s.nearestNpc();
        return n?.data.talks.length ? `Talk to ${n.data.name}` : null;
      },
      run: () => {
        const n = s.nearestNpc();
        return n ? startTalk(n) : false;
      },
    });
    return () => s.walk.setAct("talk", null);
  }, [startTalk]);

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-ink text-fg">
      <div ref={host} className="absolute inset-0" />
      {fallbackNote && !game && (
        <div className="pointer-events-none absolute inset-x-0 bottom-1/3 flex justify-center p-6 text-center">
          <p className="max-w-xs rounded-2xl bg-black/60 px-4 py-2 text-xs text-fg/90">The full campus needs a computer. This is a lighter walk round it.</p>
        </div>
      )}
      {!game && !performing && status === "ready" && map && stage.current && <Minimap stage={stage.current} map={map} />}
      {touch && status === "ready" && (walk?.top === "walk" || (walk?.top === "show" && session?.walking)) && (
        <Joystick onChange={(x, y) => {
          if (stage.current) stage.current.stick = { x, y };
        }} />
      )}
      {game && stage.current && (
        <MinigameOverlay game={game} place={stage.current.minigames} onBack={() => stage.current?.leaveMinigame()} />
      )}
      {session && <ConcertBar session={session} touch={touch} />}
      {picker && <ShowPicker title={picker.title} items={picker.items} close={() => shows.current?.cancelPicker()} />}
      {walk && !game && !performing && (
        <CampusHud
          status={status}
          walk={walk}
          busy={walk.busy}
          loading={loading}
          touch={touch}
          note={note}
          // (a side list open counts: the HUD's own menu, on the same layer, closes and can't open over it)
          talking={(walk.top !== "walk" && walk.top !== "menu") || list !== null}
          prompt={hudPrompt}
          clock={stage.current?.clock && clockText ? { text: clockText, open: () => setList("clock") } : null}
          crowd={status === "ready" && stage.current ? { on: stage.current.crowdOn, toggle: toggleCrowd } : null}
          overheard={null}
          signs={signs}
          members={data?.npcs ?? []}
          playing={playing}
          walkAs={(cid) => void walkAs(cid)}
          setWalkKeys={setWalkKeys}
          corner={
            <>
              {status === "ready" && !walk.taken && (
                <>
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
                  <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={showWardrobe} aria-label="Wardrobe" className="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full bg-black/60 px-3 text-sm text-white shadow">
                    {/* (an icon alone on touch screens, as Characters is: the row beside the minimap is full at 390 px) */}
                    {touch ? <Shirt size={18} aria-hidden /> : <><KeyCap k="F" height={22} />Wardrobe</>}
                  </button>
                </>
              )}
              {/* the Unity version (docs/campus.md, "The full campus"): on a computer kept here with ?walk=three */}
              {full && (
                <a href="./campus-full.html" className="flex min-h-11 items-center rounded-full bg-black/60 px-3 text-sm text-white shadow">
                  Open the full campus (desktop, about 300 MB)
                </a>
              )}
              <a href="./" aria-label="Home" className="flex min-h-11 items-center rounded-full bg-white px-3 text-sm text-ink shadow">
                Home
              </a>
            </>
          }
        />
      )}
      {status === "ready" && walk && !game && !performing && !talk && !scene2d && list === null && walk.top === "walk" && (
        <QuestTracker
          part={quest.activePart}
          step={quest.currentStep}
          loading={quest.loading}
          error={quest.error}
          touch={touch}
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
      {sideList && walk && (
        <CampusList
          id={list === "quests" ? `quests-${questListView}` : list!}
          heading={sideList.heading}
          items={sideList.items}
          walk={walk}
          onClose={() => setList(null)}
        />
      )}
      {scene2d && walk && quest.activePart && quest.activeScenario && quest.currentStep?.mode === "2d" && (
        <QuestScene2D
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
    </div>
  );
}
