import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { CostumeKit } from "../live/costumeKit";
import { useLiveLighting } from "../live/memberToon";
import { setToonTime } from "../engine/gameToonMaterial";
import { TEXTURE_CAP_PX } from "../live/textureCap";
import { isTouch } from "../live/touch";
import { assetUrl } from "../remoteAssets";
import { LiveSetting } from "../characters/liveSetting";
import { disposeRoom, loadStorySet } from "../characters/room";
import { STORY_SETS } from "../characters/storySets";
import { DEFAULT_LIGHT, applyLight } from "../characters/lightPresets";
import { LiveVenue, type VenueHost, type VenueParts } from "../live/liveVenue";
import type { CastHost, LiveCast } from "../live/liveCast";
import type { LiveIndex } from "../live/motion";
import { warmUp } from "../engine/gpuWarmup";
import { Ground, SKIP, STEP_UP, clearanceOf } from "./ground";
import { loadEmotionData } from "../live/storyBlink";
import { CampusMember, lodLevel, nearLod } from "./member";
import { campusCostume, nextTalk, type CampusData, type CampusNpc, type CampusTalk, type TalkOffer } from "./npcs";
import { HostVisits, hostFor, hostMember, hostPrompt, hostSpot, hostTalk, hostsIn, type Cast, type Host } from "./hosts";
import { TalkStaging } from "./talkStaging";
import { StoryDof } from "../engine/storyDof";
import { InspixBloom, depthStencilTexture } from "../live/bloom";
import { type Occluder, Occluders, seeThrough } from "./occluders";
import { AudioMixer } from "../AudioMixerSingleton";
import { QuestScene, lineLifts, linePoses, type SceneActor } from "./quests/sceneStage";
import type { SceneFrame } from "./quests/sceneFrame";
import { placeScene, showsAnyone } from "./quests/scenePlace";
import { TalkCamera, canWatch, segmentHitsBody, cameraFromThree, cameraToThree, toUnity, yawFromUnity, yawToUnity, type Actor, type CameraPose, type TalkCameraHost } from "./talkCamera";
import { CampusSchedule } from "./schedule";
import { cafeteriaFront } from "./scheduleAnchors";
import { CampusPaths } from "./paths";
import { CampusLiving, newAgent, type Agent, type Chat, type ChatStager, type LivingHost, type Resident } from "./living";
import { voiceSeconds, wantTalkVoices } from "./chatVoice";
import { PairTalks } from "./pairTalks";
import { FAR, NEAR, buildDone, buildFailed, toBuild, toFree, unbuildable as offMap, type Kept, type Placing } from "./keepMembers";
import { loadStandingRule, standing } from "./standing";
import { WalkState, cantGo, type CampusStatus, type KeyHandler, type KeyLike } from "./walkState";
import type { CampusSign } from "./hud/doorNames";
import { MinigamePlace, isMinigame } from "./minigames/frame";
import { tooDeep } from "./minigames/lake/lakeParts";
import { CampusCalendar, dressingOf } from "./season";
import type { ClockModel } from "./lists/pickers";
import "./minigames/games";
import { CAMPUS, WARDROBE_REACH, keptOff, placeOf, sceneOf, type Place } from "./places";
import { EYE, campusDoors, doorAt, doorPrompt, facing, gameRoomDoors, roomDoorsIn, roomEntry, type Door } from "./doors";
import { DORM_ROOM_DOOR, OUTDOOR_PORTALS, makeOutdoorPortalTransform, roomDoors, type RoomDoor } from "./suiteLayout";
import { councilPlaque, loadCouncilRoom, type CouncilSeat } from "./councilRoom";
import { SuiteStream, dressSuiteRoom, type Switch } from "./suiteStream";
import { OutdoorDoors } from "./outdoorDoors";
import { CampusExits } from "./campusExits";
import { RECEIVE } from "./referenceShade";
import { toWalk } from "./referenceSpace";
import { disposeReferenceRoom, loadReferenceRoom, roomManifest, sizeRoomTextures, type LoadedRoom, type RoomManifest } from "./referenceRoom";
import { CampusDaylight, keepApartByDay } from "./daylight";
import { CampusStoryGround, notAborted } from "./storyGround";
import { moodOf } from "./daylightLook";
import { FramePhases, phaseWords } from "./debug/framePhases";
import { campusLog } from "./debug/campusLog";
import { objectMaterials, materialTextures, texturesBytes } from "../engine/perfInfo";
import { ReferenceOutdoor } from "./referenceOutdoor";
import { fadeFrom } from "./lookFade";
import { FieldStage, onFieldStageBox, type FieldSet } from "./fieldStage";

export type { CampusStatus };

/**
 * The campus walk's 3D stage (docs/campus.md): the game's own campus, stage 38 (学校前2512, the school building, gate,
 * courtyard and grounds that The Buds was performed in front of), drawn as the choreo viewer draws a venue (LiveVenue,
 * with LiveSetting's bloom) under the lighting The Buds' own timeline gave it before the show (CAMPUS_LIGHT); the
 * member you walk, from behind; the members you meet.
 *
 * Space: the live's stage space, the stage's middle at the origin; +z is towards the gate.
 */

/** The campus venue: livelocations 38, 学校前2512. */
export const CAMPUS_STAGE = "38";
/**
 * Its light: The Buds (fes-20251228, the one show on stage 38) at a moment of its first timeline, kyakuden_2512
 * (客電, the house lights, −364 to 645 s), before the show. The venue's materials alone leave it black wherever only
 * the show's lamps light it (RS_LightBake_Add's light channels, `_A_Lightmap_*`, are all 0 in the scene); this is the
 * only light the game ever gives the campus outside a song (docs/data-not-from-the-dump.md).
 */
const CAMPUS_LIGHT = { live: "fes-20251228", at: 0 };
/** What of the show comes along: its lighting tracks and the venue's own particles (snow, sky); no show. */
const CAMPUS_PARTS: VenueParts = {
  lighting: true, dmx: false, screens: false, effects: false, timelineProps: false, venueFx: true, crowd: false, timed: false, props: false,
};
/** The camera behind her: distance (m), its height over her head's, and the limits of a drag's pitch (rad). */
const FOLLOW = { distance: 3.4, minDistance: 0.8, pitch: 0.18, minPitch: -0.35, maxPitch: 1.1 };
/**
 * A room's door as the cameras meet it, in the door's own frame (t along it, y up from its floor, n out through it): the
 * Unity walk's box across a room's door (`CampusColliders.Load`: at `CampusBootstrap.RoomDoor` + (0.05, 1.3, 0), 0.1 m
 * thick, 2.6 m high, 1.1 m across its 0.95 m door), here across a room's doors out onto the campus and a member's
 * room's own door, each its width and 0.15 m.
 * The room's walls let a camera through from behind (sightline), so without it a camera behind her at a door leaves the
 * room: past a member's room's door the narrow entrance passage's one-sided end wall shows the void, past the club
 * building's glass front the porch's frame stands against the lens.
 */
/** A point in a door's frame (t = (cos out, −sin out), n = (sin out, cos out), up from its floor; distances kept). */
function toDoorFrame(d: RoomDoor & { cos: number; sin: number }, p: THREE.Vector3, v: THREE.Vector3): THREE.Vector3 {
  const x = p.x - d.at[0], z = p.z - d.at[1];
  return v.set(x * d.cos - z * d.sin, p.y - d.y, x * d.sin + z * d.cos);
}

const doorBox = (w: number) => new THREE.Box3(new THREE.Vector3(-(w + 0.15) / 2, 0, 0), new THREE.Vector3((w + 0.15) / 2, 2.6, 0.1));

/**
 * Where a camera is stopped only by what's drawn towards it (the Unity walk's `forCamera` places, `CampusPlaces`: its
 * rooms, the club room and studio, the story sets): the reference's rooms but the music halls, the studio (24) and the
 * story sets (Kozue's and Megumi's rooms among them). Elsewhere (the campus, the music halls, 31, the off-campus venues) every
 * surface stops it.
 */
function camerasSideOnly(p: Place | null): boolean {
  if (!p) return false;
  if (p.kind === "room") return !p.id.startsWith("music_hall");
  return p.kind === "storySet" || p.id === "24";
}

/**
 * What a reference room gets, loaded as the place or beside it (seamless): the walls and shut doors its model lacks (the
 * reference's, dressSuiteRoom), and of the walk's own the 2F hallway the council room's plaque by its door.
 */
function dressRoom(room: LoadedRoom) {
  dressSuiteRoom(room);
  if (room.meta.id === "hallway_2f") room.group.add(councilPlaque());
}

/** Where the segment from `from` to `to` first enters `box` (m from `from`), or null; none from inside it (Unity's casts). */
function entersBox(box: THREE.Box3, from: THREE.Vector3, to: THREE.Vector3, ray = new THREE.Ray(), at = new THREE.Vector3()): number | null {
  if (box.containsPoint(from)) return null;
  ray.origin.copy(from);
  ray.direction.subVectors(to, from);
  const far = ray.direction.length();
  if (!(far > 0)) return null;
  ray.direction.divideScalar(far);
  if (!ray.intersectBox(box, at)) return null;
  const d = at.distanceTo(from);
  return d <= far ? d : null;
}
/** The follow camera's pitch on arriving through a door or in a room (rad: the Unity walk's 6°, `CampusBootstrap.Go`). */
const ROOM_PITCH = (6 * Math.PI) / 180;
/**
 * The crowd on the walk plays The Buds' first timeline, kyakuden_2512 (the house lights, −364 to 645 s), from the walk's
 * time (0 s) on, looped over this many seconds (up to 600 s, inside it).
 */
const CROWD_LOOP_S = 600;
/** A story ground that didn't load is tried again after this long (ms). */
const STORY_RETRY_MS = 60_000;
/**
 * How long the loading screen waits past her being in for the campus's settled look (the story ground and the
 * reference's campus, keepFirstLook), ms: the user, 2026-12-31 (#1014), over holding for them whatever it takes (a phone
 * at 16 Mbit/s: 18.6 s to the walk, about 34 s with them).
 */
const FIRST_LOOK_HOLD_MS = 5000;
/** The walk's camera's vertical field of view (degrees). */
const WALK_FOV = 45;
/** A pinch on a show's camera: this many pixels of the fingers' distance are a step of its zoom (a wheel notch). */
const PINCH_STEP = 40;
/** How far a drag across the whole canvas turns the camera (rad). */
const DRAG_TURN = Math.PI * 1.4;
/** A joystick pushed this far (0-1) walks at full walking speed; beyond, she runs. */
const WALK_PUSH = 0.6;

/**
 * The map's square (m, the stage's space): the walkable campus from the gate (z 57) to the outdoor stage (z 136), the
 * track (x −200) to the 2nd music hall (x 200), seen from above the tallest roof (52 m).
 */
const MAP = { x: 0, z: 40, size: 420, height: 120 };
/** Where the members' paths are built (paths.ts): the minimap's square. */
const PATHS_AREA = { minX: MAP.x - MAP.size / 2, maxX: MAP.x + MAP.size / 2, minZ: MAP.z - MAP.size / 2, maxZ: MAP.z + MAP.size / 2 };
/** The follow camera's rays round her head's line to it against the leaves (m), its nearest for them, and how fast it goes back out (m/s). */
const LEAF_RAYS_R = 0.15;
const LEAF_MIN_DISTANCE = 0.25;
const LEAF_OUT_M_PER_S = 6;
/**
 * The paths built again over the reference's streamed floor this long after its last piece came or went (ms), but no
 * later than PATHS_EVERY_MS after the first, and no sooner than that after the last build: a build takes a few seconds
 * in its worker, and everyone walking plans her way again after it.
 */
const PATHS_SETTLE_MS = 4000, PATHS_EVERY_MS = 30000;
/** A member's body for the talk camera's pull-in (the Unity walk's CharacterController: 1.5 m tall from 0.02 m, 0.25 m round). */
const BODY = { height: 1.52, radius: 0.25 };
/** The camera while talking: turned off the line between you (rad), its pitch (rad) and distance (m). */
const TALK_VIEW = { turn: 0.45, pitch: 0.08, distance: 2.4 };
/** She can talk to someone this close (m). */
export const TALK_DISTANCE = 2.4;
/** The campus as a place (`CampusBootstrap.Campus`; places.ts has every place). */
export const CAMPUS_PLACE = CAMPUS;
/**
 * Whether she can go to place `id` (places.ts has every place): the campus, the reference's rooms (by a room's id or one
 * of its light versions'), the game's stage scenes and story sets, and the minigames registered so far.
 */
const canGo = (id: string) => {
  const kind = placeOf(id)?.kind;
  return id === CAMPUS_PLACE || isMinigame(id) || kind === "room" || kind === "stage" || kind === "storySet" || kind === "council";
};
/**
 * How far below a reference door's height (m) the campus's own floor is looked for: its outdoor ground stands 1.5-2.6 m
 * over stage 38's at its doors (measured 2026-12-30: O1 1.88, O2a 2.11, O3_5 1.54, O7 2.64, O8 1.48).
 */
const CAMPUS_FLOOR_DROP = 4;
/** The campus's background while it loads and behind it. */
const CAMPUS_BACKGROUND = "#10131b";

/** Where she arrives in a place, and facing which way (a door's own spot: the port's item 21). */
export interface Arrival {
  at: THREE.Vector3;
  yaw: number;
  /** Out of a reference door onto the campus: at the reference's height, its floor found under it (campusFloor). */
  door?: boolean;
}
/** The keys that move her (walkState.ts: only while the walk has the keys). */
const MOVE_KEYS = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ShiftLeft", "ShiftRight"]);
/** The keys a minigame reads (its layer takes these; the browser's shortcuts and the rest go on). */
/** The free camera's up and down (debug mode: E or Space up, Q down), held as the walk's movement keys are. */
const FLY_KEYS = new Set(["KeyE", "Space", "KeyQ"]);
/** The free camera's speed (m/s): keys fly fast, Shift slow (as keys run and Shift walks); the joystick between. */
const FLY = { fast: 14, slow: 3 };

const MINIGAME_KEYS = new Set(["Space", "Enter", "Escape", "KeyA", "KeyD", "KeyW", "KeyS", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

/** The walk as a show found it (CampusStage.saveWalk), to put back when it's left. */
export interface WalkSnapshot {
  at: THREE.Vector3 | null;
  yaw: number;
  camYaw: number;
  camPitch: number;
  camDistance: number;
  camera: { position: THREE.Vector3; quaternion: THREE.Quaternion; fov: number };
}

/**
 * A member to meet: her data, where she is when she isn't built (her spot, the open floor nearest the data's, found at
 * load), her model once it's built, and its build's state (keepMembers.ts).
 */
export interface Npc extends Kept {
  data: CampusNpc;
  spot: THREE.Vector3 | null;
  /** Her facing while not built (rad; the living campus turns it as it moves her). */
  yaw: number;
  member: CampusMember | null;
  /** Where the school day sends her and her path there (living.ts). */
  agent: Agent;
}

/**
 * A minigame's host standing in the place she's in (hosts.ts; CampusBootstrap.HostSlot): the host, who hosts for you, and
 * where you come back out of her minigame (in front of her, facing her). A member of her own, never one of `npcs`, so the
 * living campus and the minimap leave her be.
 */
/**
 * The campus kept while she's in a room she walked into from it, on computers (the user's choice, 2026-12-31: phones free
 * it as a door does; port plan item 26, part 4): its pieces as the stage holds them on the campus, hidden and not stepped
 * (the stage's own fields empty meanwhile, so every path of it treats the place as the room it is), so it comes back at
 * once: walking out (campusExits.ts), or by a door out. Going anywhere else frees it as it would have been.
 */
interface CampusShelf {
  venue: LiveVenue;
  room: THREE.Group;
  daylight: CampusDaylight | null;
  outdoor: ReferenceOutdoor | null;
  outdoorWorld: THREE.Object3D | null;
  outdoorDoors: OutdoorDoors | null;
  story: CampusStoryGround | null;
  field: FieldStage | null;
  stage38Ground: Ground | null;
  stage38Occluders: Occluders | null;
  stage38Under: Ground | null;
  campusGround: Ground | null;
  paths: CampusPaths | null;
  /** Its roots, hidden, and whether each was shown; the reference's shadows' reach on receivers (none meanwhile). */
  shown: [THREE.Object3D, boolean][];
  reachN: unknown;
}

interface HostSlot extends Npc {
  host: Host;
  cast: Cast;
  front: Arrival;
}

/** Where a member is now (built: her body; else her spot), for keeping her (keepMembers.ts) and the minimap. */
const PLACING: Placing<Npc> = {
  where: (n) => n.member?.position ?? n.spot,
  built: (n) => n.member !== null,
};
export const npcWhere = PLACING.where;
/** Whether she's off the map: her costume didn't load and she isn't built (keepMembers.ts). */
export const unbuildable = (n: Npc) => offMap(n, PLACING);

/** A member's own talks file (npcs-<cid>.json), for the pairs she's in (null: none; a failed fetch throws, to be tried again). */
async function perPlayerFile(cid: number): Promise<CampusData | null> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/campus/npcs-${cid}.json`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`npcs-${cid}.json: ${res.status}`);
  const d = (await res.json()) as CampusData;
  return d.as === cid && Array.isArray(d.npcs) ? d : null;
}

export class CampusStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(WALK_FOV, 1, 0.05, 900);
  private scene = new THREE.Scene();
  /** What's drawn while the walk first loads: the campus's background alone (tick). */
  private loadingScene = new THREE.Scene();
  private ground = new THREE.Group();
  private loader = new GLTFLoader();
  private ktx2 = new KTX2Loader();
  private kit: CostumeKit;
  private setting: LiveSetting;
  private venue: LiveVenue | null = null;
  private room: THREE.Group | null = null;
  /** The walk's ground: stage 38's own, or with the story ground laid (storyGround.ts) while it shows. */
  private walkable: Ground | null = null;
  /** The members' paths round the campus (paths.ts), once the campus is in. */
  paths: CampusPaths | null = null;
  /** Stage 38's own ground (the walk's from the start, and while a show steps the story ground aside). */
  private stage38Ground: Ground | null = null;
  /** Stage 38's drawn things its ground leaves out (occluders.ts), for the story's cameras. */
  private stage38Occluders: Occluders | null = null;
  /** The story's courtyard and gate laid on the campus (port plan item 27), and the versions being laid now. */
  private story: CampusStoryGround | null = null;
  private storyLaying: string | null = null;
  private storyFailed: { key: string; until: number } | null = null;
  private player: CampusMember | null = null;
  private members: CampusMember[] = [];
  /** The members to meet, and the one being talked to (she faces you; you stand still). */
  readonly npcs: Npc[] = [];
  talking: Npc | null = null;
  /** The minigames' hosts in the place she's in (makeHosts), and the ones talked to in this walk (her next talk is her invitation). */
  readonly hosts: HostSlot[] = [];
  private hostsMet = new HostVisits();
  /** The host whose minigame she's in (she comes back out in front of her), and how many lines the talk has. */
  private fromHost: HostSlot | null = null;
  private talkLength = 0;
  /** Where she comes in on the campus (start's pose): its hosts face it. */
  private campusSpawn: { x: number; y: number; z: number } | null = null;
  /** The names shown over doors and signs where she is (hud/doorNames.ts); the places to come fill it. */
  readonly signs: CampusSign[] = [];
  /** The HUD's keys while the walk has them (C, K, B, Q: hud/CampusHud.tsx), after moving and E. */
  hudKeys: KeyHandler | null = null;
  /** The message window's keys while a talk is up (its next line, a host's Start, Esc: Dialogue.tsx). */
  talkKeys: KeyHandler | null = null;
  /** What a member offers on her talk's last line (a minigame's host: the port's item 31 sets it), or none. */
  offerFor: ((n: Npc) => TalkOffer | null) | null = null;
  /** Loading, ready or failed; busy; what E does; who has the keys (walkState.ts). */
  readonly walk = new WalkState();
  /** Where she is (a place's id), and the scene of it that's loaded (a reference room's light version; else null). */
  place = CAMPUS;
  roomScene: string | null = null;
  /** The reference room she's in, as loaded (null on the campus). */
  private indoor: LoadedRoom | null = null;
  /** Where she arrives in it from the Places list or a link, where not at its spawn (loadPlace, doors.ts roomEntry). */
  private roomEntry: Arrival | null = null;
  /** The game place she's in (a stage scene or a story set, port plan item 22), and a stage's venue drawn still. */
  private gameRoom: THREE.Group | null = null;
  private still: LiveVenue | null = null;
  /** Where she arrives in it from the Places list or a link (loadGamePlace). */
  private gameSpawn: Arrival | null = null;
  /** Sachi at the council table, while she's in the council room (seatSachi). */
  private sachi: CampusMember | null = null;
  /** A concert's own stage in the place's stead (enterConcertStage), and the place to put back after it. */
  private concertRoom: THREE.Group | null = null;
  private concertBack: { place: Place; scene: string | null; shift: number } | null = null;
  /** The doors where she is (doors.ts): on the campus its outdoor doors, in a room its portals. */
  private doors: Door[] = [];
  /** Counts the places freed, so a door search for one that's gone is dropped (findDoors). */
  private placeLoads = 0;
  /** The wardrobe of the room she's in, where it has one (findWardrobe): its footprint and how near she opens it. */
  private wardrobe: { box: THREE.Box3; reach: number } | null = null;
  /** Where she left the campus, to come back to there by Places or a link (`CampusBootstrap.returnAt`). */
  private returnAt: Arrival | null = null;
  /** The link's place to start at (`?place=`), until the walk is first free (then tried once). */
  private startAt: string | null = null;
  /** Closes the talk's layer over the walk's keys. */
  private closeTalk: (() => void) | null = null;
  /** The month and the Bloom Garden Party switch (season.ts): the places and the day listen to it. */
  readonly calendar = new CampusCalendar();
  /** The school day's clock and who goes where in it (schedule.ts): the living campus runs it, on the campus. */
  readonly schedule = new CampusSchedule();
  /** The members going where the school day sends them (living.ts), on the campus. */
  private living = new CampusLiving(this.livingHost(), this.schedule);
  /** The school day's clock for the time-of-day list (the schedule, once the walk is ready; null: no clock, no list). */
  clock: ClockModel | null = null;
  /** The minigames' place (minigames/frame.ts): while one runs it's stepped and drawn instead of the walk. */
  readonly minigames: MinigamePlace;
  /** Closes the minigame's layer over the walk's keys; where she was before it. */
  private closeMinigame: (() => void) | null = null;
  private placeBefore = CAMPUS_PLACE;
  /** The talk's lines played as the story plays them (motions, faces, voices). */
  private staging = new TalkStaging<Chat>();
  /** Talks with you through the story's own cameras (talkCamera.ts), where their lines have shots. */
  private talkCam = new TalkCamera(this.talkCameraHost());
  /** Builds of members under way (counted here: one goes on for someone no longer met, after a switch of who you walk as). */
  private builds = 0;
  private npcCheck = 0;
  private raf = 0;
  private last = performance.now();
  private disposed = false;
  private resizeObserver: ResizeObserver;
  private lowMemory = isTouch();
  /**
   * Seamless doors between a building's rooms (port plan item 26, suiteStream.ts): the rooms beside the one she's in
   * stream in, and their doors open to walk through. The default since 2026-12-31 (the user's go); `?seamless=0` gives
   * teleport doors, the reference's own default.
   */
  private seamless = !["0", "false", "off", "no"].includes(new URLSearchParams(location.search).get("seamless") ?? "");
  /** The building she's in, streamed (seamless doors), or null. */
  private stream: SuiteStream | null = null;
  /** On the campus, its doors into the buildings, seamless (outdoorDoors.ts), or null. */
  private outdoorDoors: OutdoorDoors | null = null;
  /** The campus's own floor (useGround's), without the rooms behind its open doors. */
  private campusGround: Ground | null = null;
  /** The campus kept while she's in a room she walked into from it (computers), or null. */
  private shelf: CampusShelf | null = null;
  /** That room's ways out onto the kept campus (campusExits.ts), or null. */
  private exits: CampusExits | null = null;
  /** The reference room she's in's own floor (its building's, with the stream), before its ways out are added. */
  private roomGround: Ground | null = null;

  /** The way the camera looks (rad about y, as her facing: 0 looks along +z; set to hers at the start) and its pitch. */
  private camYaw = 0;
  private camPitch = FOLLOW.pitch;
  private camDistance = FOLLOW.distance;
  /** The camera's pitch and distance before a talk took it over. */
  private beforeTalk: [number, number] | null = null;
  private drag: { id: number; x: number; y: number } | null = null;
  private pinch: Map<number, { x: number; y: number }> = new Map();
  private pinchFrom: number | null = null;
  /** The fingers' distance at the last move of a pinch on a show's camera (px). */
  private pinchLast: number | null = null;
  /** Movement asked for: the joystick's push (x right, y forward, length 0-1), and the keys held. */
  stick = { x: 0, y: 0 };
  private keys = new Set<string>();
  onTick?: () => void;
  /** Who goes where changed (the time-of-day picker ran the day again or held a slot): the living campus plans again. */
  onScheduleChange?: () => void;
  /**
   * A show's hold on the walk (shows.ts, the performance session's host): whether the follow camera has the view, whether
   * she's held in place (no steps, even while a show lets her walk in its crowd), and whose walking copies are hidden.
   */
  followEnabled = true;
  held = false;
  private hiddenCids = new Set<number>();
  /** Each frame after the walk has moved, before the venue and the drawing (a show: shows.ts). */
  onFrame?: (dt: number) => void;
  /** A drag (degrees: yaw, pitch) or the wheel (notches) while the follow camera doesn't have the view (a show's camera). */
  onViewInput?: (yaw: number, pitch: number, zoom: number) => void;
  /** The live whose light the campus is drawn under (CAMPUS_LIGHT), its index as loaded (a show of it uses it again). */
  liveIndex: { id: string; index: LiveIndex } | null = null;
  /** A show's performers on the campus while it plays (liveShow.ts), and the venue's clock then (its live's time). */
  performers: LiveCast | null = null;
  showTime: number | null = null;
  /** The crowd's toggle (setCrowd). */
  private crowdToggle = false;
  /** Who's met as she walks now (meet), for putting her back in her clothes (wear). */
  private metWith: CampusData | null = null;
  /** What two members say when they meet (pairTalks.ts): the player's own file, others' fetched as they're wanted. */
  private pairTalks = new PairTalks(perPlayerFile);
  /** Stage 38 lit and dressed for the hour and month (daylight.ts), once it's in. */
  private daylight: CampusDaylight | null = null;
  /** Where each frame's time goes (debug/framePhases.ts): the diagnostics panel's and the debug overlay's. */
  readonly perf = new FramePhases();
  /** The debug mode's views (its collision and paths views: debug/debugViews.ts), in the scene. */
  readonly debugLayer = new THREE.Group();
  /** The story quest's marker (quests/waypointMarker.ts), in the scene; left out of the map's pictures. */
  readonly questLayer = new THREE.Group();
  /** The debug mode's keys (debug/CampusDebug.tsx), before anything else's; null outside it. */
  debugKeys: KeyHandler | null = null;
  /** The debug mode's drawing (its collision and paths views), each frame before the draw. */
  debugFrame?: (dt: number) => void;
  /** The debug mode's free camera (null: the follow camera): where it looks (rad, as camYaw; pitch down positive). */
  private freeCam: { yaw: number; pitch: number } | null = null;
  private lastSlot: string | null = null;
  /**
   * The reference's campus on stage 38's ground (referenceOutdoor.ts), once in; stage 38's own ground without the pieces
   * it stands in for (built when first walked on with it); the load under way, and when to try again after one failed.
   */
  private outdoor: ReferenceOutdoor | null = null;
  private stage38Under: Ground | null = null;
  /** The load under way, and whether it's with the Bloom Garden Party (the switch turned since: dropped, loaded again). */
  private outdoorLoading: { stop: AbortController; done: Promise<void>; festival: boolean } | null = null;
  private outdoorRetryAt = 0;
  /**
   * Whether the campus's settled look has first shown (keepFirstLook): till then the story ground and the reference's
   * campus are kept back once in, to show at once; the loading screen held for them (FIRST_LOOK_HOLD_MS), and ending it.
   */
  private lookSettled = false;
  private lookHold = false;
  private onLookSettled: (() => void) | null = null;
  /** The switch as keepOutdoor last saw it. */
  private outdoorFestival: boolean | null = null;
  /**
   * The Bloom Garden Party field stage's two sets the reference leaves out (fieldStage.ts), on the campus while the switch
   * is on: once in, the load under way, and when to try again after one failed. The set up is kept while she's elsewhere
   * (`FieldStage.Load`'s savedSet).
   */
  private field: FieldStage | null = null;
  private fieldLoading: { stop: AbortController; done: Promise<void> } | null = null;
  private fieldRetryAt = 0;
  private fieldSet: FieldSet = "Opening";
  /**
   * The members' paths built again over the floor once its streamed pieces have settled (PATHS_SETTLE_MS after the last
   * came or went, within PATHS_EVERY_MS of the first and no sooner than that after the last build): when (0: not due),
   * and when they were last built.
   */
  private pathsDue = 0;
  private pathsBuiltAt = 0;
  /** When the floor first changed since the paths were last built (0: it hasn't). */
  private pathsStale = 0;

  constructor(private container: HTMLElement) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2", {
      alpha: false, depth: true, antialias: true, stencil: true,
      preserveDrawingBuffer: false, powerPreference: "default", failIfMajorPerformanceCaveat: false,
    });
    if (!context) throw new Error("Error creating WebGL context.");
    this.renderer = new THREE.WebGLRenderer({ canvas, context });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // (the frame's draws counted together, the bloom's passes too, for the diagnostics: reset at each frame's start)
    this.renderer.info.autoReset = false;
    useLiveLighting();
    applyLight(DEFAULT_LIGHT);
    this.loader.setKTX2Loader(this.ktx2.detectSupport(this.renderer));
    this.kit = new CostumeKit(this.renderer, this.loader, assetUrl("/assets/live"), {
      textureCap: this.lowMemory ? TEXTURE_CAP_PX : 0,
      stillUsed: () => ({ roots: [this.scene], looks: [] }),
      worn: () => new Set(this.everyone().flatMap((m) => this.kit.scenesOf(m.model))),
    });
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.touchAction = "none";
    container.appendChild(canvas);
    this.scene.add(this.ground);
    this.scene.add(this.camera);
    this.scene.add(this.staging.tears.fx);
    this.scene.add(this.debugLayer);
    this.scene.add(this.questLayer);
    this.scene.background = new THREE.Color(CAMPUS_BACKGROUND);
    this.loadingScene.background = new THREE.Color(CAMPUS_BACKGROUND);
    this.setting = new LiveSetting({
      renderer: this.renderer, scene: this.scene, ground: this.ground, loader: this.loader, camera: this.camera,
      invalidate: () => {},
      dancers: () => [],
    });
    canvas.addEventListener("pointerdown", this.down);
    window.addEventListener("pointermove", this.move);
    window.addEventListener("pointerup", this.up);
    window.addEventListener("pointercancel", this.up);
    canvas.addEventListener("wheel", this.wheel, { passive: false });
    window.addEventListener("keydown", this.keyDown);
    window.addEventListener("keyup", this.keyUp);
    window.addEventListener("blur", this.blur);
    this.walk.walkKeys = this.walkKey;
    const self = this;
    this.minigames = new MinigamePlace({
      renderer: this.renderer, loader: this.loader, kit: this.kit,
      get player() {
        return self.player!;
      },
      member: (cid) => {
        const d = self.npcs.find((n) => n.data.cid === cid)?.data;
        return d ? { en: d.name, ja: d.ja } : null;
      },
      get coarse() {
        return self.lowMemory;
      },
      // (a list or the map opened over the game has the keys)
      menuOpen: () => self.walk.top !== "minigame",
      leave: () => self.leaveMinigame(),
    });
    // a minigame's host offers it on her talk's last line (hosts.ts)
    this.offerFor = (n) => {
      const h = this.hostOf(n);
      return h ? { label: h.host.offer, accept: () => this.playFromHost(h) } : null;
    };
    // E at a door: into the place behind it, or back out onto the campus (walkState.ts ACTS: door, exit)
    for (const act of ["door", "exit"] as const) {
      const mine = (d: Door | null) => (d && (d.to === CAMPUS_PLACE) === (act === "exit") ? d : null);
      this.walk.setAct(act, {
        prompt: () => {
          const d = mine(this.doorHere());
          return d ? doorPrompt(d) : null;
        },
        run: () => {
          const d = mine(this.doorHere());
          return d ? this.useDoor(d) : false;
        },
      });
    }
    // E by the field stage: its next set (walkState.ts ACTS: curtain; FieldStage.Cycle), her floor with it
    this.walk.setAct("curtain", {
      prompt: () => (this.field && this.player && this.place === CAMPUS_PLACE && this.field.inReach(this.player.position) ? this.field.prompt : null),
      run: () => {
        if (!this.field) return false;
        this.field.cycle();
        this.outdoor?.setFieldSet(this.field.current === "Open"); // (the open set is the reference's)
        // (the Unity walk's NavMesh kept the set it was built with; her colliders follow the set: the same here; whoever
        // stood on the set that went is put on the floor under them)
        this.useGround({ paths: "none", regrounding: true });
        return true;
      },
    });
    // (a talk, a list or a show opening over the walk: she stops, and doesn't walk on when it closes)
    this.walk.onLeaveWalk = () => {
      this.keys.clear();
      this.stick = { x: 0, y: 0 };
    };
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.perf.onHitch = (ms, phases) => campusLog(`hitch: a ${Math.round(ms)} ms frame (${phaseWords(phases)} ms of it on the page) at ${this.place}`, "warn");
    this.raf = requestAnimationFrame(this.tick);
    (window as unknown as { __campusStage?: CampusStage }).__campusStage = this; // for debugging in devtools
  }

  private everyone(): CampusMember[] {
    return [...(this.player ? [this.player] : []), ...this.members, ...this.sceneCast];
  }

  /**
   * The campus as The Buds' venue lit it before the show (CAMPUS_LIGHT): its model, its lighting tracks and the
   * venue's own snow and sky, without the show's moving lights, screens, effects, crowd or props. In the live's stage
   * space, its middle at the origin (where the recordings spawn the members).
   */
  private async loadCampus(): Promise<LiveVenue> {
    const base = assetUrl(`/assets/live/${CAMPUS_LIGHT.live}`);
    const res = await fetch(`${base}/index.json`);
    if (!res.ok) throw new Error(`${CAMPUS_LIGHT.live}/index.json: ${res.status}`);
    const index = (await res.json()) as LiveIndex;
    this.liveIndex = { id: CAMPUS_LIGHT.live, index };
    if (index.stage !== `3d_stage_${CAMPUS_STAGE}`) throw new Error(`${CAMPUS_LIGHT.live} isn't on stage ${CAMPUS_STAGE}`);
    this.room = new THREE.Group();
    this.room.name = `campus_${CAMPUS_STAGE}`;
    this.ground.add(this.room);
    const r = this.renderer;
    const venue = this.makeVenue(index, base, CAMPUS_PARTS, this.room, {
      loaded: (scene) => {
        this.walkable = this.stage38Ground = new Ground(scene);
        // (what it leaves out that's drawn: the light strings, glows, for the story's cameras; now, before the venue batches it)
        const path = (o: THREE.Object3D | null): string => (o ? `${path(o.parent)}/${o.name}` : "");
        this.stage38Occluders = Occluders.fromMeshes([scene], (m) => seeThrough(m) && !SKIP.test(path(m)));
        // the schedule's Lunch anchor on this campus (the cafeteria's front; Night's is the dorm door's step as it is)
        const t0 = performance.now();
        this.schedule.cafeteria = cafeteriaFront(scene, this.walkable) ?? this.schedule.cafeteria;
        console.info(`[campus] the cafeteria's front at ${this.schedule.cafeteria.map((v) => v.toFixed(1)).join(", ")} (${Math.round(performance.now() - t0)} ms)`);
        // the members' paths (paths.ts): built in a worker from the same floor over the minimap's square; straight
        // lines until it's in, then everyone's route planned again (none for a stage already gone)
        if (!this.disposed) this.buildPaths(this.walkable);
      },
      // (the outfield's renderers each take a colour of their own by day)
      keepApart: keepApartByDay,
    });
    venue.show(true);
    if (!(await venue.whenSettled)) {
      venue.release();
      throw new Error(`3d_stage_${CAMPUS_STAGE} didn't load`);
    }
    // the hour's light and the month's dressing from the first frame, their programs compiled while it loads
    if (!this.disposed) {
      try {
        this.daylight = new CampusDaylight(r, venue);
        this.applyDaylight();
      } catch (e) {
        // (the day is the walk's extra: without it the campus is the game's night, as before)
        console.warn("[campus] daylight:", e);
        this.daylight?.dispose();
        this.daylight = null;
      }
      await warmUp(r, venue.object!, this.camera, this.scene);
      // (the day's sky comes in after: the walk doesn't wait for it)
      void this.daylight?.loadSky(this.loader, assetUrl("/assets/live/campus-day/sky.glb")).catch((e) => console.warn("[campus] the day's sky:", e));
      if (this.walkable) void this.daylight?.loadBlossom(this.loader, this.walkable, assetUrl("/assets/live"), () => {}).catch((e) => console.warn("[campus] the blossom:", e));
    }
    return venue;
  }

  /**
   * A live's venue (its stage, `parts` of what its timelines play) under `parent`, in the live's stage space, with what it
   * needs from the walk: a show's performers, while one plays (the timelines' avatar tracks, gobos and aimed lights on
   * them), and `hooks` (its floor as it loads).
   */
  private makeVenue(index: LiveIndex, liveBase: string, parts: VenueParts, parent: THREE.Object3D, hooks: Pick<VenueHost, "loaded" | "keepApart" | "crowdFromDumpOnly">): LiveVenue {
    const r = this.renderer;
    return new LiveVenue({
      ...hooks,
      renderer: r, parent, scene: this.scene, loader: this.loader, cameras: [this.camera],
      invalidate: () => {},
      warm: (root) => warmUp(r, root, this.camera, this.scene),
      applyAvatarTrack: (track, values) => this.performers?.applyAvatarTrack(track, values),
      memberMeshes: () => this.performers?.memberMeshes() ?? [],
      bone: (cid, bone, t) => this.performers?.boneWorldAt(cid, bone, t) ?? null,
    }, index, assetUrl("/assets/live"), liveBase, parts);
  }

  /**
   * Where every node of the game stage she's in whose name starts with `prefix` stands (three.js world positions): its
   * own audience figures, for the hall concerts' reach (hallConcerts.ts). None outside a stage.
   */
  figurePositions(prefix: string): { x: number; y: number; z: number }[] {
    const room = this.gameRoom;
    if (!room) return [];
    room.updateMatrixWorld(true);
    const out: { x: number; y: number; z: number }[] = [];
    const v = new THREE.Vector3();
    room.traverse((o) => {
      if (o.name.startsWith(prefix)) out.push(o.getWorldPosition(v).clone());
    });
    return out;
  }

  /** Whether a concert's own stage stands in the place's stead now (enterConcertStage). */
  get onConcertStage(): boolean {
    return this.concertBack !== null;
  }

  /**
   * A concert's own stage loaded in the place's stead (the hall concerts, port plan item 23: hallConcerts.ts; the Unity
   * walk's `BeginInVersion`), the walk held "moving" meanwhile: the place's model freed and the concert's venue (its
   * live's index, `parts` of it) loaded in the stage's space, she where she stood (`shift` m back along z: the place's
   * space less the stage's) on its floor, facing her way, the camera turned as it was. The place stays hers (`place`) and
   * comes back with leaveConcertStage. A stage that doesn't load puts the place back: resolves whether it's in.
   */
  async enterConcertStage(index: LiveIndex, liveBase: string, parts: VenueParts, shift: number): Promise<boolean> {
    const p = this.player, place = placeOf(this.place);
    if (!p || !place || place.kind === "campus" || this.walk.busy || this.walk.status !== "ready" || this.concertBack) return false;
    const done = this.walk.hold("moving");
    p.wantSpeed = 0;
    const back = { place, scene: this.roomScene, shift };
    const stood: Arrival = { at: p.position.clone(), yaw: p.yaw };
    const view = [this.camYaw, this.camPitch] as const;
    p.stand.visible = p.shadow.visible = false; // (nowhere to stand till the stage is in)
    try {
      this.unloadPlace();
      const group = new THREE.Group();
      group.name = `concert_${index.stage}`;
      this.ground.add(group);
      this.concertRoom = group;
      const floor: { ground: Ground | null } = { ground: null };
      // (its crowd only as the dump has it: the hall concerts' rows)
      const venue = this.makeVenue(index, liveBase, parts, group, { loaded: (scene) => (floor.ground = new Ground(scene)), crowdFromDumpOnly: true });
      venue.show(true);
      const ok = await venue.whenSettled;
      if (this.disposed || !ok || !floor.ground) {
        floor.ground?.dispose();
        venue.release();
        if (this.disposed) return false;
        throw new Error(`${index.stage} didn't load`);
      }
      this.venue = venue;
      this.walkable = floor.ground;
      this.concertBack = back;
      this.scene.background = new THREE.Color(CAMPUS_BACKGROUND);
      applyLight(DEFAULT_LIGHT); // (the members in the site's own light for rooms, as in the place it stands in for)
      this.applyCrowd();
      await warmUp(this.renderer, venue.object!, this.camera, this.scene);
      this.arrive({ at: stood.at.clone().setZ(stood.at.z - shift), yaw: stood.yaw });
      [this.camYaw, this.camPitch] = view;
      return true;
    } catch (e) {
      console.warn("[campus] the concert's stage:", e);
      // the place as it was, she where she stood (a place that doesn't load: the campus)
      try {
        await this.loadPlace(place, back.scene).catch(async (e2) => {
          console.warn(`[campus] ${place.id} didn't load again; back to the campus`, e2);
          await this.loadPlace(placeOf(CAMPUS_PLACE)!, null);
        });
        if (!this.disposed) this.arrive(this.place === place.id ? stood : undefined);
      } catch (e3) {
        console.warn("[campus]", e3);
        if (!this.disposed) this.walk.setStatus("failed");
      }
      return false;
    } finally {
      if (!this.disposed) p.stand.visible = p.shadow.visible = true;
      done();
    }
  }

  /**
   * The place back after a concert's stage (the Unity walk's `VersionBack`), she where she stands now (moved back by its
   * shift), facing her way, the camera turned as it is.
   */
  async leaveConcertStage() {
    const back = this.concertBack, p = this.player;
    if (!back || !p) return;
    const view = [this.camYaw, this.camPitch] as const;
    await this.changePlace(back.place, back.scene, { at: p.position.clone().setZ(p.position.z + back.shift), yaw: p.yaw });
    if (this.place === back.place.id) [this.camYaw, this.camPitch] = view;
  }

  /**
   * The story's courtyard and gate laid on the campus for the month and the hour (storyGround.ts), once the walk is up
   * (phones too: the user, 2026-12-30, after the walk starts): laid again when the clock or the month changes them (one
   * at a time; the old set goes once the new is in), and stepped aside while a show plays on stage 38 as it was.
   */
  private keepStoryGround() {
    const venue = this.venue;
    if (!venue?.object || this.place !== CAMPUS_PLACE || !this.campusUp) return;
    const want = CampusStoryGround.keyAt(this.calendar.season, this.schedule.slot);
    if (this.story?.key !== want && this.storyLaying === null && !(this.storyFailed?.key === want && performance.now() < this.storyFailed.until)) {
      this.storyLaying = want;
      const given = () => this.disposed || this.venue !== venue || CampusStoryGround.keyAt(this.calendar.season, this.schedule.slot) !== want;
      void CampusStoryGround.lay(this.loader, venue, this.calendar.season, this.schedule.slot, this.ground, given).then((laid) => {
        this.storyLaying = null;
        // (a set that didn't load: tried again a minute on, not every frame)
        if (!laid) return void (this.storyFailed = { key: want, until: performance.now() + STORY_RETRY_MS });
        // (gone meanwhile: the page, the campus for a room, or the hour or month moved on)
        if (this.disposed || this.venue !== venue || laid.key !== CampusStoryGround.keyAt(this.calendar.season, this.schedule.slot)) return laid.dispose();
        this.story?.dispose();
        this.story = laid;
        // (the first, kept back till the reference's campus is in too: keepFirstLook)
        if (this.lookSettled) this.showStoryGround(!this.walk.isHeld("performing"));
      });
    }
    const story = this.story;
    if (story && this.lookSettled && story.shown === this.walk.isHeld("performing")) this.showStoryGround(!story.shown);
  }

  /**
   * The members' paths over `g` (paths.ts), the last ones freed; once it's in, everyone's route planned again over it
   * (`gently`: the floor's streamed pieces changed, so only those walking plan their way again, to the same goals).
   */
  private buildPaths(g: Ground, gently = false) {
    this.paths?.dispose();
    const paths = new CampusPaths(g, PATHS_AREA);
    this.paths = paths;
    this.pathsDue = this.pathsStale = 0;
    this.pathsBuiltAt = performance.now();
    void paths.ready.then((ok) => ok && this.paths === paths && this.place === CAMPUS_PLACE && (gently ? this.living.reroute() : this.living.replanAll()));
  }

  /** The story ground up or stepped aside: the walk's ground follows (useGround, with `ground`), the day's sky and trees told. */
  private showStoryGround(on: boolean, ground: Parameters<CampusStage["useGround"]>[0] = {}) {
    const story = this.story;
    if (!story) return;
    story.shown = on;
    this.useGround(ground);
    this.daylight?.storyGround(on && story.daySky, on ? story.cherries : []);
  }

  /**
   * The walk's ground now: the story ground's while it shows, else stage 38's (without the pieces the reference's campus
   * stands in for, while it stands), with the reference's streamed floors and the field stage on it once they're in
   * (Ground.join); the members' paths planned over it (`paths`: "later" once only the reference's streamed pieces changed
   * and they've settled, "none" for the field stage's set changing) and everyone put on its floor.
   */
  private useGround({ paths = "now", regrounding = false }: { paths?: "now" | "later" | "none"; regrounding?: boolean } = {}) {
    if (this.shelf) return; // (kept aside while she's in a room: a piece that came in meanwhile counts once she's back)
    const story = this.story, outdoor = this.outdoor, standing = outdoor?.standsOn ?? false, streamed = paths === "later";
    // (stage 38 without what the reference stands in for, built when it's walked on: not while the story ground's up,
    // whose hides it would take in)
    if (story?.shown && this.stage38Under) {
      this.stage38Under.dispose();
      this.stage38Under = null;
    }
    const under = () => (this.stage38Under ??= this.venue ? new Ground(this.venue.meshes) : null);
    const base = (story?.shown ? story.walkable : null) ?? (standing ? under() : this.stage38Ground);
    // (the reference's grass on the story ground while both are up: #1053)
    outdoor?.fitGround(story?.shown && standing ? story : null);
    // (the courtyard's far trees only without the reference's campus, which has its own trees there: #1059)
    story?.showFarTrees(!standing);
    // (the two sets only on the reference's stage: not while its campus is away, reloading or stepped aside for a show)
    const sets = this.field && outdoor?.festival && standing ? this.field : null;
    if (this.field) this.field.group.visible = !!sets;
    const extra = [...(outdoor?.floorGrounds() ?? []), ...(sets?.floors() ?? [])];
    // (not the reference's terrain under the ground drawn, nor stage 38's under its hills: #1057)
    const cover = extra.length ? outdoor?.groundCover(story?.shown ? story : null) ?? null : null;
    const campus = this.campusGround = base && extra.length ? Ground.join([base, ...extra], cover) : base;
    // (seamless: with the rooms behind the campus's open doors and the ways up to them, outdoorDoors.ts)
    const g = this.walkable = campus && this.outdoorDoors ? this.outdoorDoors.walkable(campus) : campus;
    if (!g || !campus) return;
    // the members' paths over the floor that's walked now (the Unity walk's NavMesh takes the laid sets' colliders, and
    // was built again when the field stage came or went), the campus's own
    if (paths === "now") this.buildPaths(campus);
    else if (streamed) {
      const now = performance.now();
      this.pathsStale ||= now;
      this.pathsDue = Math.max(this.pathsBuiltAt + PATHS_EVERY_MS, Math.min(now + PATHS_SETTLE_MS, this.pathsStale + PATHS_EVERY_MS));
    }
    // (the courtyard's ground lies up to 0.8 m from stage 38's, and a building may now stand where someone was: on the
    // floor under where each stands, or the nearest open floor; when only the reference's streamed pieces changed, only
    // onto the floor under her, none sought: a piece far from you streams out from under one and back)
    for (const m of this.everyone()) {
      const at = m.position;
      // (the field stage come or gone under them: CampusBootstrap.Reground, from 6 m above, over its open staircase and
      // under its trusses, down past it all to the field; only where the stage stands, or stood)
      const near = regrounding && onFieldStageBox(at);
      const y = near ? g.topUnder(at.x, at.z, at.y + 6, 13) : g.floorAt(at.x, at.z, at.y);
      if (y !== null) at.y = y;
      else if (!streamed) {
        const spot = g.openSpotNear(at.x, at.z, at.y);
        if (spot) at.copy(spot);
      }
    }
    if (streamed) return void this.refreshDoorHeights();
    for (const n of this.npcs) if (n.spot && !n.member) n.spot = g.openSpotNear(n.spot.x, n.spot.z, n.spot.y) ?? n.spot;
  }

  /**
   * The reference's campus (referenceOutdoor.ts), loaded once the walk is up on the campus (not with what it starts
   * with: phones too, as the story ground), then streamed round her, part of its floor, with the doors on its porches;
   * stepped aside while a show plays on stage 38 as it was. A load that fails is tried again a minute on.
   */
  private keepOutdoor() {
    // (the Bloom Garden Party switch turned: its field stage and festival are the reference's, so it's loaded again with or
    // without them, as the Unity walk reloads the campus for the switch)
    const festival = this.calendar.bloomGardenParty;
    if (festival !== this.outdoorFestival) {
      this.outdoorFestival = festival;
      this.outdoorRetryAt = 0; // (a failed load's wait was for the other switch)
    }
    if (this.outdoorLoading && this.outdoorLoading.festival !== festival) {
      this.outdoorLoading.stop.abort();
      this.outdoorLoading = null;
    }
    // (turned off with the sets up: their going, this frame, plans the paths)
    if (this.outdoor && this.outdoor.festival !== festival) this.dropOutdoor(!festival && this.field ? "none" : "now");
    if (this.campusUp && performance.now() >= this.outdoorRetryAt) void this.loadOutdoor();
    const out = this.outdoor, show = this.walk.isHeld("performing");
    if (out && this.lookSettled && out.standsOn === show) {
      out.standsOn = !show;
      this.daylight?.referenceCampus(out.standsOn);
      // (the story ground steps aside or back this frame too: its useGround then takes both)
      if (!(this.story && this.story.shown === show)) this.useGround();
    }
    if (this.pathsDue && performance.now() >= this.pathsDue && this.campusGround && this.place === CAMPUS_PLACE) this.buildPaths(this.campusGround, true);
  }

  /**
   * The reference's campus onto the campus that's in (keepOutdoor), round `at` (the walk's x, z; else where she is), or
   * the load under way; resolves once it's in or has failed (never rejects: it's the walk's extra). Once it's in, what's
   * round `at` (a door she comes out of) is waited for.
   */
  private loadOutdoor(at?: { x: number; z: number }): Promise<void> {
    const venue = this.venue;
    if (!venue?.object || this.place !== CAMPUS_PLACE) return Promise.resolve();
    if (this.outdoor) return at ? this.outdoor.ready(at).then(() => this.useGround()) : Promise.resolve();
    if (this.outdoorLoading) return this.outdoorLoading.done;
    const stop = new AbortController();
    const gone = () => this.disposed || this.venue !== venue || stop.signal.aborted;
    const from = at ?? this.player?.position ?? this.campusSpawn ?? { x: 0, z: 0 };
    const festival = this.calendar.bloomGardenParty;
    const done = (async () => {
      let out: ReferenceOutdoor | null = null;
      try {
        out = await ReferenceOutdoor.load(this.renderer, this.lowMemory, { x: from.x, z: from.z }, stop.signal, festival);
        if (gone()) return;
        out.setMood(this.mood());
        await Promise.all([out.warm(this.camera, this.scene, gone), out.castShadows(this.camera, gone)]);
        // (round where she is now: she may have walked on meanwhile; a door's spot stays hers)
        const here = at ?? this.player?.position ?? from;
        await out.ready({ x: here.x, z: here.z });
        if (gone()) return;
        this.ground.add(out.group);
        [this.outdoor, out] = [out, null]; // (the campus's now: unloadPlace frees it)
        const t0 = performance.now();
        // (the first, kept back till the story ground is in too: keepFirstLook)
        this.outdoor.standsOn = this.lookSettled && !this.walk.isHeld("performing");
        this.outdoor.coverStage38(venue);
        this.daylight?.referenceCampus(this.outdoor.standsOn);
        this.outdoor.onFloors = () => this.useGround({ paths: "later" });
        this.outdoor.setFieldSet((this.field?.current ?? this.fieldSet) === "Open");
        this.story?.forgetGround(); // (it took stage 38's pieces the reference now stands in for)
        // (with the field stage come: whoever stood where it is, on its floor; CampusBootstrap.Reground. Kept back, the
        // ground's as it was: keepFirstLook)
        if (this.lookSettled) this.useGround({ regrounding: festival });
        console.info(`[campus] the reference's campus on the walk's ground in ${Math.round(performance.now() - t0)} ms`);
        void this.findDoors();
      } catch (e) {
        if (stop.signal.aborted) return;
        console.warn("[campus] the reference's campus:", e);
        this.outdoorRetryAt = performance.now() + STORY_RETRY_MS;
      } finally {
        out?.dispose();
        if (this.outdoorLoading?.stop === stop) this.outdoorLoading = null;
      }
    })();
    this.outdoorLoading = { stop, done, festival };
    return done;
  }

  /**
   * The reference's campus taken away for the Bloom Garden Party switch (keepOutdoor loads it again): stage 38's pieces
   * back, whoever stood on the field stage that went put on the floor under them.
   */
  private dropOutdoor(paths: "now" | "none") {
    const out = this.outdoor;
    if (!out) return;
    out.dispose();
    this.outdoor = null;
    this.daylight?.referenceCampus(false);
    this.story?.forgetGround(); // (stage 38's pieces it stood in for are back)
    this.useGround({ regrounding: out.festival, paths });
    void this.findDoors(); // (its porches' doors gone with it)
  }

  /** Whether the campus's parts that come once she's in load: the walk up, or its loading screen held for them. */
  private get campusUp(): boolean {
    return this.walk.status === "ready" || this.lookHold;
  }

  /**
   * The campus's settled look, the first time it's in (#1014): the story ground and the reference's campus, each kept
   * back once in (or given up on for now: a failed load's retry waits a minute) till the other is, then shown together.
   * While the loading screen holds for them nothing's seen; once the walk is up, stage 38's picture fades into them.
   */
  private keepFirstLook(now: number) {
    if (this.lookSettled || this.place !== CAMPUS_PLACE || !this.campusUp) return;
    const storyIn = !!this.story || (this.storyLaying === null && !!this.storyFailed);
    const outdoorIn = !!this.outdoor || (!this.outdoorLoading && performance.now() < this.outdoorRetryAt);
    if (!storyIn || !outdoorIn) return;
    this.lookSettled = true;
    if (this.walk.status === "ready" && !document.hidden) {
      this.draw(now / 1000); // (the frame as it was, to fade from)
      fadeFrom(this.renderer.domElement);
    }
    const show = this.walk.isHeld("performing");
    if (this.outdoor) {
      this.outdoor.standsOn = !show;
      this.daylight?.referenceCampus(this.outdoor.standsOn);
    }
    // (the story ground's useGround takes the reference's floor too; with the field stage come, whoever stood where it is
    // on its floor, as loadOutdoor has it)
    const ground = { regrounding: !!this.outdoor?.festival };
    if (this.story) this.showStoryGround(!show, ground);
    else this.useGround(ground);
    console.info(`[campus] the campus's settled look in: ${[this.story && "the story ground", this.outdoor && "the reference's campus"].filter(Boolean).join(" and ") || "neither"}`);
    this.onLookSettled?.();
  }

  /** The loading screen held till the campus's settled look is in (keepFirstLook), at most FIRST_LOOK_HOLD_MS. */
  private holdForLook(): Promise<void> {
    this.lookHold = true;
    return new Promise<void>((done) => {
      const end = () => {
        clearTimeout(timer);
        this.lookHold = false;
        this.onLookSettled = null;
        done();
      };
      const timer = setTimeout(end, FIRST_LOOK_HOLD_MS);
      this.onLookSettled = end;
    });
  }

  /**
   * The field stage's two sets the reference leaves out (fieldStage.ts) with the Bloom Garden Party switch: loaded once the
   * walk is up on the campus with the switch on, taken away when it's turned off; a load that fails is tried again a
   * minute on. The stage itself, its open set and the festival come with the reference's campus (keepOutdoor loads it
   * again for the switch, as the Unity walk's `SetBloomGardenParty` reloads the campus); whoever stood where a set came or
   * went is put on the floor under them (`Reground`).
   */
  private keepFieldStage() {
    const want = this.calendar.bloomGardenParty && this.place === CAMPUS_PLACE && this.campusUp;
    if (!want && (this.field || this.fieldLoading)) {
      const had = !!this.field;
      this.dropFieldStage();
      // (a load stopped before it was in changed nothing)
      if (had) this.reground();
    } else if (want && !this.field && !this.fieldLoading && performance.now() >= this.fieldRetryAt) void this.loadFieldStage();
  }

  private loadFieldStage(): Promise<void> {
    const venue = this.venue;
    if (this.fieldLoading) return this.fieldLoading.done;
    const stop = new AbortController();
    const gone = () => this.disposed || this.venue !== venue || stop.signal.aborted;
    const done = (async () => {
      let out: FieldStage | null = null;
      try {
        out = await FieldStage.load(this.loader, this.renderer, this.fieldSet, this.lowMemory, stop.signal);
        if (gone()) return;
        await warmUp(this.renderer, out.group, this.camera, this.scene, { stop: gone });
        if (gone()) return;
        this.ground.add(out.group);
        [this.field, out] = [out, null]; // (the campus's now: unloadPlace frees it)
        this.outdoor?.setFieldSet(this.field.current === "Open");
        this.reground();
      } catch (e) {
        if (stop.signal.aborted) return;
        console.warn("[campus] the field stage:", e);
        this.fieldRetryAt = performance.now() + STORY_RETRY_MS;
      } finally {
        out?.dispose();
        if (this.fieldLoading?.stop === stop) this.fieldLoading = null;
      }
    })();
    this.fieldLoading = { stop, done };
    return done;
  }

  /** The field stage freed (the switch off, or the campus going), or its load stopped. */
  private dropFieldStage() {
    if (this.field) {
      this.fieldSet = this.field.current;
    }
    this.fieldLoading?.stop.abort();
    this.fieldLoading = null;
    this.field?.dispose();
    this.field = null;
  }

  /** The ground again with the field stage come or gone, everyone put on the floor under where they stood (useGround). */
  private reground() {
    this.useGround({ regrounding: true });
  }

  /** The campus's doors put on its floor as it is now (the reference's pieces streamed in or out under them). */
  private async refreshDoorHeights() {
    const load = this.placeLoads;
    const m = await roomManifest().catch(() => null);
    if (!m || this.disposed || this.placeLoads !== load || this.place !== CAMPUS_PLACE) return;
    const fresh = new Map(campusDoors(m).map((d) => [d.id, d]));
    for (const d of this.doors) {
      const f = fresh.get(d.id);
      if (f) d.at.y = this.campusFloor(f.at.x, f.at.z, f.at.y) ?? f.at.y;
    }
  }

  /** The hour the campus is lit for: the game's own night during a show, else the clock's. */
  private mood() {
    return this.walk.isHeld("performing") ? "Night" : moodOf(this.schedule.slot);
  }

  /** The look the campus wants: the game's own night during a show, else the clock's hour and the month's dressing. */
  private applyDaylight() {
    const show = this.walk.isHeld("performing");
    this.daylight?.update(this.mood(), show ? "Winter" : dressingOf(this.calendar.season));
    this.outdoor?.setMood(this.mood());
  }

  /**
   * Load the campus, then her (a worn key) at `at` (the floor's height there, `y`) facing `yaw`, and the members to meet
   * (all but her). A stage disposed meanwhile (the page gone, or React's StrictMode mounting it twice in dev) frees what
   * came in and stops. `startAt`: a place to go straight to once the walk is up (the link's `?place=`); a reference
   * room is loaded instead of the campus (a shared link on a phone loads only what it shows), with `at` as where she
   * comes out onto the campus, and a room that doesn't load gives the campus.
   */
  async start(playerKey: string, at: { x: number; y: number; z: number; yaw: number }, data: CampusData, startAt: string | null = null) {
    this.walk.setStatus("loading");
    this.campusSpawn = { x: at.x, y: at.y, z: at.z };
    // (a place to load in the campus's stead: a room, a stage, a story set; a minigame's starts from the campus)
    const first = startAt && canGo(startAt) ? placeOf(startAt) : null;
    const room = first && first.kind !== "campus" && first.kind !== "minigame" ? first : null;
    this.startAt = room ? null : startAt;
    if (room) this.returnAt = { at: new THREE.Vector3(at.x, at.y, at.z), yaw: at.yaw };
    const campus = placeOf(CAMPUS_PLACE)!;
    let player: CampusMember | null = null;
    try {
      try {
        await this.loadPlace(room ?? campus, room && startAt !== room.id ? startAt : null);
      } catch (e) {
        if (!room || this.disposed) throw e;
        console.warn(`[campus] ${startAt} didn't load; the campus instead`, e);
        await this.loadPlace(campus, null);
      }
      if (this.disposed) return;
      player = await CampusMember.build(this.kit, playerKey);
      if (!player) throw new Error(`${playerKey} didn't build`);
      const [standing] = await Promise.all([player.setIdle("mot_00_00010"), player.loadGaits()]);
      if (this.disposed) {
        player.dispose();
        return;
      }
      // without her standing motion she'd stay hidden, without a walk she couldn't move: the page says it failed
      if (!standing || player.walkSpeed <= 0) throw new Error(`${playerKey}: no standing motion or walk`);
      this.player = player;
      player = null;
      void loadEmotionData(this.player.cid); // (her story face in talks)
      this.ground.add(this.player.stand, this.player.shadow);
      if (this.place === CAMPUS_PLACE) {
        const start = this.walkable?.openSpotNear(at.x, at.z, at.y) ?? new THREE.Vector3(at.x, at.y, at.z);
        this.player.placeAt(start, at.yaw);
        this.camYaw = at.yaw;
      } else this.arrive();
      this.meet(data);
      this.refreshHosts(); // (a place's hosts made before she was: who hosts for her)
      // the time-of-day list holds the schedule; a slot held or the day run again plans the living campus again
      this.schedule.onReplan = () => {
        // (off the campus, on its first frame back: the room's floor isn't the campus's)
        if (this.place === CAMPUS_PLACE) this.living.replanAll();
        else this.living.forget();
        this.onScheduleChange?.();
      };
      this.clock = this.schedule;
      // (the campus's settled look waited for a while, so it's seen from the start: keepFirstLook)
      if (this.place === CAMPUS_PLACE) await this.holdForLook();
      if (this.disposed) return;
      this.walk.setStatus("ready");
      void loadStandingRule(); // (before the first talk: which motions she can play standing)
    } catch (e) {
      player?.dispose();
      console.warn("[campus]", e);
      if (!this.disposed) this.walk.setStatus("failed");
    }
  }

  /**
   * Straight to a place by its id (`CampusBootstrap.Jump`: the start-at link): false, and logged, when she can't go
   * (walkState.ts `cantGo`).
   */
  jump(id: string): boolean {
    const why = cantGo(this.walk, id, canGo, (x) => this.isHere(x));
    if (why) {
      console.warn(`[campus] can't go straight to ${id}: ${why}`);
      return false;
    }
    this.goTo(id);
    return true;
  }

  /** Whether she's in her own room (a member's room whose owner she is): F and the Wardrobe button open her wardrobe there. */
  get inOwnRoom(): boolean {
    return !!this.player && placeOf(this.place)?.owner === this.player.cid;
  }

  /** Whether she's in reach of her wardrobe in her own room (`CampusRooms.Reaches`: from its footprint, on the flat). */
  atWardrobe(): boolean {
    const p = this.player, w = this.wardrobe;
    if (!p || !w || !this.inOwnRoom) return false;
    const b = w.box, x = THREE.MathUtils.clamp(p.position.x, b.min.x, b.max.x), z = THREE.MathUtils.clamp(p.position.z, b.min.z, b.max.z);
    return Math.hypot(p.position.x - x, p.position.z - z) < w.reach;
  }

  /**
   * The wardrobe of the room just loaded (`CampusRooms.Wardrobe`): its named meshes' bounds (the outermost of each name),
   * or 0.4 m round its spot.
   */
  private findWardrobe(place: Place, root: THREE.Object3D) {
    const w = place.wardrobe;
    if (!w) return;
    const reach = w.reach ?? WARDROBE_REACH;
    if ("spot" in w) {
      const [x, z] = w.spot;
      this.wardrobe = { box: new THREE.Box3(new THREE.Vector3(x - 0.2, 0, z - 0.2), new THREE.Vector3(x + 0.2, 1.6, z + 0.2)), reach };
      return;
    }
    root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const taken = new Set<THREE.Object3D>();
    root.traverse((o) => {
      if (!w.named.includes(o.name) || [...taken].some((t) => isWithin(o, t))) return;
      taken.add(o);
      box.expandByObject(o);
    });
    if (!box.isEmpty()) this.wardrobe = { box, reach };
    else console.warn(`[campus] ${place.id}: no ${w.named.join(" or ")} for its wardrobe`);
  }

  /** The doors of the place she's in (none while they load, or in a minigame): the story quest's way on (quests/route.ts). */
  get doorsHere(): readonly Door[] {
    return this.minigames.active ? [] : this.doors;
  }

  /** The door she's at (doors.ts doorAt), or null (none, or in a minigame). */
  doorHere(): Door | null {
    const p = this.player;
    if (!p || this.minigames.active) return null;
    // (a seamless doorway that stands open is walked through, not used)
    const open = this.stream ?? this.outdoorDoors, exits = this.exits;
    const doors = open || exits ? this.doors.filter((d) => !open?.isOpen(d.id) && !exits?.isOpen(d.id)) : this.doors;
    return doorAt(doors, p.position.x, p.position.y, p.position.z);
  }

  /**
   * Seamless doors, each frame: the building's rooms streamed for where she is (and its doors opened), her floor theirs,
   * the cameras stopped at its open doorways; walked into another room, she's there (switchRoom).
   */
  /** Her head and a point a door's room asks whether she sees, each frame (seamless doors). */
  private doorHead = new THREE.Vector3();
  private doorSeen = new THREE.Vector3();
  private stepStream(p: CampusMember, dt: number) {
    const s = this.stream!, head = this.doorHead.copy(p.position), seen = this.doorSeen;
    head.y += 1.4;
    const sw = s.update(dt, { x: p.position.x, y: p.position.y, z: p.position.z, yaw: p.yaw },
      (x, y, z) => s.walkable.sightline(head, seen.set(x, y, z), false, false) === null);
    if (sw) this.switchRoom(sw);
    this.walkable = s.walkable;
  }

  /**
   * Seamless doors on the campus, each frame (outdoorDoors.ts): the rooms behind the doors she walks up to loaded and
   * their doors opened, her floor the campus's and theirs; while the reference's buildings stand (not while a show has
   * stage 38 as it was), made again if they've loaded again.
   */
  private stepOutdoorDoors(p: CampusMember, dt: number) {
    const out = this.outdoor, campus = this.campusGround;
    if (!this.seamless || !out || !out.standsOn || !campus || (this.outdoorDoors && this.outdoorWorld !== out.group)) {
      if (this.outdoorDoors) {
        this.outdoorDoors.dispose();
        this.outdoorDoors = null;
        if (campus) this.walkable = campus;
      }
      if (!this.seamless || !out || !out.standsOn || !campus) return;
    }
    if (!this.outdoorDoors) {
      const manifest = this.manifestNow;
      if (!manifest) {
        if (performance.now() < this.manifestRetryAt) return;
        this.manifestRetryAt = Infinity; // (one fetch at a time; a failed one tried again a while on)
        return void roomManifest().then((m) => (this.manifestNow = m), () => (this.manifestRetryAt = performance.now() + 10_000));
      }
      this.outdoorWorld = out.group;
      this.outdoorDoors = new OutdoorDoors(this.renderer, this.loader, manifest, this.lowMemory, out.group, () => out.meshesByName,
        (target) => this.sceneFor(placeOf(target) ?? ({ id: target } as Place), target) ?? target,
        () => (this.player ? [this.player.stand, this.player.shadow] : []), dressRoom);
    }
    const head = this.doorHead.copy(p.position), seen = this.doorSeen;
    head.y += 1.4;
    this.outdoorDoors.update(dt, { x: p.position.x, y: p.position.y, z: p.position.z, yaw: p.yaw },
      (x, y, z) => campus.sightline(head, seen.set(x, y, z)) === null);
    this.walkable = this.outdoorDoors.walkable(campus);
  }
  /** The outdoor group the campus's doors were made on, and the rooms' manifest once it's in. */
  private outdoorWorld: THREE.Object3D | null = null;
  private manifestNow: RoomManifest | null = null;
  private manifestRetryAt = 0;

  /**
   * She's walked in through a campus door and the camera's followed (outdoorDoors.ts entered): the room behind it, loaded
   * ahead, is her place now with no loading, the campus freed as a door would free it; she (and her cloth) and the
   * camera's yaw turned into the room's own space. Whether it went.
   */
  private walkIn(door: string): boolean {
    const p = this.player, od = this.outdoorDoors;
    const entry = od?.take(door);
    if (!p || !entry) return false;
    const place = placeOf(entry.room.meta.id);
    if (!place) {
      disposeReferenceRoom(entry.room.group);
      entry.ground.dispose();
      return false;
    }
    const out = OUTDOOR_PORTALS.find((x) => x.id === door)!, n = makeOutdoorPortalTransform(out).nO;
    // (back on the campus, if by a teleport door: just outside this one, facing out, as a door out of the room puts her)
    const back = toWalk(out.outdoor.at[0] + n[0] * 1.2, out.outdoor.y, out.outdoor.at[1] + n[1] * 1.2);
    this.returnAt = { at: new THREE.Vector3(back.x, back.y, back.z), yaw: out.outdoor.inYaw };
    this.setTalking(null);
    for (const npc of this.npcs) this.freeNpc(npc);
    // (on a computer the campus is kept, to walk out onto; a phone frees it, as a door does)
    if (this.lowMemory || !this.shelveCampus()) this.unloadPlace();
    this.placeRoom(place, entry.room, entry.ground, this.manifestNow);
    // (it came with small textures: as large as the room she's in has them, as a suite's (its stream sizes those))
    if (!this.stream) sizeRoomTextures(entry.room.group, this.lowMemory ? 512 : 1024);
    this.makeExits();
    const o = entry.toRoom(0, 0, 0, 0);
    p.rebase(o.yaw, new THREE.Vector3(o.x, o.y, o.z));
    this.camYaw += o.yaw;
    campusLog(`walked in through ${door} into ${entry.room.meta.id}`);
    return true;
  }

  /**
   * The campus kept as she walks into a room from it (CampusShelf; computers only): the place's own parts let go as
   * unloadPlace lets them go (a talk, a quest's scene, hosts), the campus's moved to the shelf, hidden, not stepped (its
   * day kept as it is: the members are lit as in rooms by placeRoom), no reference shadows on anyone meanwhile. Whether
   * there was a campus to keep.
   */
  private shelveCampus(): boolean {
    const venue = this.venue, room = this.room;
    if (!venue || !room || this.shelf) return false;
    this.talkCam.stop();
    this.dropQuestScene();
    this.watchedChat = null;
    this.placeLoads++;
    this.freeHosts();
    // (what's still loading for it is called off: it finds the campus gone, as when it's freed)
    this.outdoorLoading?.stop.abort();
    this.outdoorLoading = null;
    // (the rooms behind its other doors freed, its doors shut as captured: it's seen through the ways out only)
    this.outdoorDoors?.shutAll();
    const roots = [room, this.outdoor?.group, this.story?.group, this.field?.group].filter((o): o is THREE.Group => !!o);
    this.shelf = {
      venue, room, daylight: this.daylight, outdoor: this.outdoor, outdoorWorld: this.outdoorWorld, outdoorDoors: this.outdoorDoors,
      story: this.story, field: this.field, stage38Ground: this.stage38Ground, stage38Occluders: this.stage38Occluders,
      stage38Under: this.stage38Under, campusGround: this.campusGround, paths: this.paths,
      shown: roots.map((o) => [o, o.visible]), reachN: RECEIVE.uRefReachN.value,
    };
    for (const o of roots) o.visible = false;
    RECEIVE.uRefReachN.value = 0;
    this.venue = this.room = this.daylight = this.outdoor = this.outdoorWorld = this.outdoorDoors = this.story = this.field = null;
    this.stage38Ground = this.stage38Occluders = this.stage38Under = this.campusGround = this.paths = null;
    this.pathsDue = this.pathsStale = 0;
    this.walkable = null;
    this.roomScene = null;
    this.doors = [];
    this.signs.splice(0);
    this.wardrobe = null;
    campusLog("the campus kept while she's in");
    return true;
  }
  /** The kept campus's parts the stage's again (shown as they were), the shelf empty: to go back to it, or to free it. */
  private restoreShelf() {
    const s = this.shelf!;
    this.shelf = null;
    this.venue = s.venue;
    this.room = s.room;
    this.daylight = s.daylight;
    this.outdoor = s.outdoor;
    this.outdoorWorld = s.outdoorWorld;
    this.outdoorDoors = s.outdoorDoors;
    this.story = s.story;
    this.field = s.field;
    this.stage38Ground = s.stage38Ground;
    this.stage38Occluders = s.stage38Occluders;
    this.stage38Under = s.stage38Under;
    this.campusGround = s.campusGround;
    this.paths = s.paths;
    for (const [o, shown] of s.shown) o.visible = shown;
    RECEIVE.uRefReachN.value = s.reachN;
  }
  /** Back on the kept campus (as loadPlace leaves the campus loaded): its floor, its doors; the day comes back next frame. */
  private unshelveCampus() {
    this.restoreShelf();
    this.backOnCampus();
  }
  private backOnCampus() {
    this.scene.background = new THREE.Color(CAMPUS_BACKGROUND);
    this.place = CAMPUS_PLACE;
    this.applyCrowd();
    this.useGround({ paths: "none" });
    for (const n of this.npcs) if (!n.spot) n.spot = this.walkable?.openSpotNear(n.data.at[0], n.data.at[2], n.data.at[1]) ?? null;
    void this.findDoors();
    campusLog("back on the kept campus");
  }

  /** The ways out of the room she's in onto the kept campus (campusExits.ts), made again for each room she's in. */
  private makeExits() {
    this.exits?.dispose();
    this.exits = null;
    if (!this.shelf || !this.roomScene) return;
    const exits = new CampusExits(this.renderer, this.roomScene, this.indoor?.meta.lighting ?? "day", (cam, clip) => this.drawKeptCampus(cam, clip));
    if (!exits.any) return exits.dispose();
    this.exits = exits;
    this.ground.add(exits.group);
    this.exitFrame = this.player ? exits.frameNear(this.player.position) : null;
  }
  /**
   * The kept campus drawn into a way out's picture (campusExits.ts): it alone shown, the room and whoever's in it hidden,
   * she carried out onto the campus by the room's frame there (she may stand in the doorway), clipped at the door plane.
   */
  private drawKeptCampus(camera: THREE.PerspectiveCamera, clip: THREE.Plane) {
    const s = this.shelf, p = this.player, f = this.exitFrame;
    if (!s) return;
    const others = [...this.members, ...this.sceneCast].filter((m) => m !== p);
    const all: (THREE.Object3D | undefined)[] = [this.indoor?.group, this.stream?.host, this.exits?.group, ...others.flatMap((m) => [m.stand, m.shadow])];
    const hidden = all.filter((o): o is THREE.Object3D => !!o && o.visible);
    for (const o of hidden) o.visible = false;
    for (const [o, shown] of s.shown) o.visible = shown;
    const carry = p && f ? [p.stand, p.shadow] : [];
    const out = this.carrier;
    if (f) {
      out.position.set(f.x, f.y, f.z);
      out.rotation.set(0, f.yaw, 0);
      out.updateMatrixWorld(true);
      for (const o of carry) out.add(o);
    }
    // (the campus's own doors that are the room's ways out stand open onto it: shut, their leaves fill the picture)
    const ways = this.exits?.ids ?? [];
    s.outdoorDoors?.lookOpen(ways, true);
    const bg = this.scene.background, planes = this.renderer.clippingPlanes;
    this.scene.background = this.campusBackground;
    this.renderer.clippingPlanes = [clip];
    RECEIVE.uRefReachN.value = s.reachN; // (its shadows on its story sets, as on the campus)
    try {
      this.renderer.render(this.scene, camera);
    } finally {
      this.renderer.clippingPlanes = planes;
      this.scene.background = bg;
      RECEIVE.uRefReachN.value = 0;
      s.outdoorDoors?.lookOpen(ways, false);
      for (const o of carry) this.ground.add(o);
      for (const [o] of s.shown) o.visible = false;
      for (const o of hidden) o.visible = true;
    }
  }
  /** Where the room she's in stands on the campus (by the way out nearest her), for drawKeptCampus; null outside one. */
  private exitFrame: { x: number; y: number; z: number; yaw: number } | null = null;
  private carrier = (() => { const g = new THREE.Group(); g.name = "carried onto the kept campus"; this.scene.add(g); return g; })();
  private campusBackground = new THREE.Color(CAMPUS_BACKGROUND);

  /** Each frame in a room with ways out onto the kept campus: their leaves, her floor through them, and walking out. */
  private stepExits(p: CampusMember) {
    const exits = this.exits!, base = this.stream?.walkable ?? this.roomGround;
    exits.update(performance.now());
    if (base) this.walkable = exits.walkable(base);
    this.exitFrame = exits.frameNear(p.position);
    const door = exits.exited(p.position);
    if (door) this.walkOut(door);
  }
  /**
   * She's walked out by a way out onto the kept campus (campusExits.ts exited): the campus is her place again with no
   * loading, the room she left stands behind its door (outdoorDoors.ts adopt: the rest of its building freed), and she,
   * her cloth and the camera's yaw are carried into the campus's space by the room's frame there.
   */
  private walkOut(door: string) {
    const p = this.player, room = this.indoor, f = this.exits?.frameOf(door);
    if (!p || !room || !f || !this.shelf) return;
    const ground = this.stream ? this.stream.activeGround : this.roomGround;
    this.setTalking(null);
    if (this.stream) {
      this.stream.dispose({ keepHers: true });
      this.stream = null;
    }
    room.group.removeFromParent();
    this.indoor = null;
    this.walkable = this.roomGround = null;
    this.unloadPlace({ keepShelf: true });
    // (into the campus's space before it's back, and the room behind its door with its way up: the campus puts everyone
    // on its floor where they stand)
    p.rebase(f.yaw, new THREE.Vector3(f.x, f.y, f.z));
    this.camYaw += f.yaw;
    this.restoreShelf();
    if (!ground || !this.outdoorDoors?.adopt(door, room, ground)) {
      disposeReferenceRoom(room.group);
      ground?.dispose();
    }
    this.backOnCampus();
    if (this.campusGround) this.walkable = this.outdoorDoors ? this.outdoorDoors.walkable(this.campusGround) : this.campusGround;
    this.exitFrame = null;
    campusLog(`walked out through ${door}`);
  }

  /**
   * She's walked through a seamless doorway into another room of the building: it's her place now, with no loading
   * (changePlace's work but the load): her and the camera turned onto its space, its doors, hosts, wardrobe and light.
   */
  private switchRoom(sw: Switch) {
    const p = this.player!;
    this.placeLoads++; // (what was under way for the last room is dropped)
    this.setTalking(null);
    this.freeHosts();
    // (the new room's space is the old one's turned about the vertical and moved, where its origin goes: she and her cloth
    // go on in it, #938)
    const o = sw.toNew(0, 0, 0, 0);
    this.camYaw += o.yaw;
    p.rebase(o.yaw, new THREE.Vector3(o.x, o.y, o.z));
    this.indoor = sw.room;
    this.scene.background = sw.room.background;
    const place = placeOf(sw.room.meta.id)!;
    this.place = place.id;
    this.roomScene = sw.room.meta.id;
    this.wardrobe = null;
    this.findWardrobe(place, sw.room.group);
    void this.findDoors();
    if (this.shelf) this.makeExits();
    campusLog(`walked into ${sw.room.meta.id}`);
  }

  /** Through a door (`CampusBootstrap.Interact`'s IntoRoom and Exit): to its place, arriving where it says. */
  private useDoor(d: Door): boolean {
    const place = placeOf(d.to);
    if (!place || this.walk.busy) return false;
    // (seamless: a shut door between two rooms of the building loads the room behind it, then opens)
    if (this.stream?.openDoor(d.id) || this.outdoorDoors?.openDoor(d.id)) return true;
    const { x, y, z, yaw } = d.arrive;
    void this.changePlace(place, place.kind === "room" ? this.sceneFor(place, d.to) : null, { at: new THREE.Vector3(x, y, z), yaw, door: true });
    return true;
  }

  /**
   * The doors of the place she's in, and their names over them (the HUD's door names): from the reference's manifest
   * (none where it doesn't load).
   */
  private async findDoors() {
    this.doors = [];
    this.cameraDoors = [];
    this.signs.splice(0);
    const at = this.place, scene = this.roomScene, load = this.placeLoads;
    const m = await roomManifest().catch(() => null);
    // (the place it's for may have gone meanwhile)
    if (!m || this.disposed || this.placeLoads !== load) return;
    // (the campus's doors on its own floor, in the walk's space (doors.ts): on the reference's buildings' porches once
    // they're in, else stage 38's ground under them; one with no floor under it keeps its height and can't be walked to)
    this.doors = at === CAMPUS_PLACE
      ? campusDoors(m).map((d) => ({ ...d, at: { ...d.at, y: this.campusFloor(d.at.x, d.at.z, d.at.y) ?? d.at.y } }))
      : roomDoorsIn(m, scene ?? at);
    // (the cameras' stops: a room's doors out onto the campus, and a member's room's own door; not the doors along a
    // corridor or between rooms, which the camera's line sweeps across with the walls beside them seen through from behind)
    if (at !== CAMPUS_PLACE) {
      const outdoor = scene ? [...roomDoors(scene, m)].filter(([id]) => OUTDOOR_PORTALS.some((p) => p.id === id)).map(([, d]) => d) : [];
      const doors = placeOf(at)?.owner ? [...outdoor, DORM_ROOM_DOOR] : outdoor;
      this.cameraDoors = doors.map((d) => ({ ...d, box: doorBox(d.w), cos: Math.cos(d.out), sin: Math.sin(d.out), member: d === DORM_ROOM_DOOR }));
    }
    this.signs.push(...this.doors.map((d) => ({ at: d.at, name: d.sign })));
    this.makeHosts();
  }

  /**
   * The campus's floor under (x, z) for a door at height y: the floor within a step of it (a reference building's porch,
   * the school's roof), else the ground from a step over it down to CAMPUS_FLOOR_DROP below it (not a canopy), or null.
   */
  private campusFloor(x: number, z: number, y: number): number | null {
    const g = this.walkable;
    return g ? g.floorAt(x, z, y) ?? g.groundUnder(x, z, y + STEP_UP, CAMPUS_FLOOR_DROP + STEP_UP) : null;
  }

  /** Whether going to `id` would load what's loaded now (a reference room: the same scene of it). */
  private isHere(id: string): boolean {
    const p = placeOf(id);
    if (p?.kind !== "room") return (p?.id ?? id) === this.place;
    return this.sceneFor(p, id) === this.roomScene;
  }

  /** The scene a reference room loads when it's asked for by `id`: a light version named, else the one it shows now. */
  private sceneFor(place: Place, id: string): string | null {
    return id !== place.id && place.scenes?.includes(id) ? id : sceneOf(place);
  }

  /** Go to a place: a minigame's (enterMinigame), or another place loaded in place of this one (changePlace). */
  private goTo(id: string, arrive?: Arrival) {
    if (isMinigame(id)) {
      void this.enterMinigame(id);
      return;
    }
    const place = placeOf(id);
    if (place) void this.changePlace(place, place.kind === "room" ? this.sceneFor(place, id) : null, arrive);
  }

  /**
   * Into another place (`CampusBootstrap.Go`; port plan item 20), the walk held "moving" meanwhile: the talk ends, the
   * members go with the campus (built again near her when she's back), the place she's in is freed and the next one
   * loaded, with its own floor (Ground), and she arrives: at `arrive` (a door's spot), else where she left the campus,
   * else at the room's own spawn. A place that doesn't load takes her back to the campus; a campus that doesn't load
   * fails the walk. `scene`: a reference room's light version (else the one the room shows now: sceneOf).
   */
  private async changePlace(place: Place, scene: string | null, arrive?: Arrival) {
    const p = this.player;
    if (!p) return;
    const done = this.walk.hold("moving");
    const t0 = performance.now();
    campusLog(`going to ${place.id}${scene ? ` (${scene})` : ""} from ${this.place}`);
    this.setFreeCam(false);
    this.setTalking(null);
    p.wantSpeed = 0;
    if (this.place === CAMPUS_PLACE) {
      this.returnAt = { at: p.position.clone(), yaw: p.yaw };
      for (const n of this.npcs) this.freeNpc(n);
    }
    p.stand.visible = p.shadow.visible = false; // (nowhere to stand till the next place is in)
    try {
      try {
        await this.loadPlace(place, scene);
      } catch (e) {
        if (this.disposed || place.id === CAMPUS_PLACE) throw e;
        console.warn(`[campus] ${place.id} didn't load; back to the campus`, e);
        await this.loadPlace(placeOf(CAMPUS_PLACE)!, null);
        arrive = undefined;
      }
      if (this.disposed) return;
      // (out of a door onto the campus with no floor at its spot yet: a porch of the reference's buildings, which come
      // after the campus)
      if (arrive?.door && this.place === CAMPUS_PLACE && this.campusFloor(arrive.at.x, arrive.at.z, arrive.at.y) === null) await this.loadOutdoor(arrive.at);
      if (this.disposed) return;
      this.arrive(arrive);
      campusLog(`at ${this.place} (${Math.round(performance.now() - t0)} ms)`);
    } catch (e) {
      console.warn("[campus]", e);
      if (!this.disposed) this.walk.setStatus("failed");
    } finally {
      if (!this.disposed) p.stand.visible = p.shadow.visible = true;
      done();
    }
  }

  /** The place she's in freed, and `place` loaded instead (its scene `scene`, or the one it shows now). */
  private async loadPlace(place: Place, scene: string | null) {
    // (a room the manifest hasn't is known before the campus is freed for it)
    const id = place.kind === "room" ? scene ?? sceneOf(place) : null;
    if (place.kind === "room") {
      if (!id || !(await roomManifest()).scenes.some((s) => s.id === id)) throw new Error(`campus-mirror has no room ${id ?? place.id}`);
    }
    // (the campus kept while she was in a room: back at once, the room freed)
    if (place.kind === "campus" && this.shelf) {
      this.unloadPlace({ keepShelf: true });
      this.unshelveCampus();
      return;
    }
    this.unloadPlace();
    if (place.kind === "campus") {
      const venue = await this.loadCampus();
      if (this.disposed) {
        this.daylight?.dispose();
        this.daylight = null;
        venue.release();
        return;
      }
      this.venue = venue;
      this.scene.background = new THREE.Color(CAMPUS_BACKGROUND);
      this.place = CAMPUS_PLACE;
      this.applyCrowd();
      // (the spots of members met elsewhere: their floor is the campus's)
      for (const n of this.npcs) if (!n.spot) n.spot = this.walkable?.openSpotNear(n.data.at[0], n.data.at[2], n.data.at[1]) ?? null;
      void this.findDoors();
      return;
    }
    if (place.kind === "stage" || place.kind === "storySet" || place.kind === "council") return this.loadGamePlace(place);
    const room = await loadReferenceRoom(this.loader, id!);
    const all = await roomManifest();
    const manifest = this.seamless ? all : null;
    if (this.disposed) {
      disposeReferenceRoom(room.group);
      return;
    }
    dressRoom(room);
    this.placeRoom(place, room, Ground.ofRoom(room.group), manifest);
    // (where the camera stops only at what's drawn towards it, as the Unity walk's rooms: just inside a door, facing in;
    // the music halls, the Unity walk's stage places, at the reference's spawn)
    const entry = camerasSideOnly(place) ? roomEntry(all, id!) : null;
    this.roomEntry = entry && { at: new THREE.Vector3(entry.x, entry.y, entry.z), yaw: entry.yaw };
  }

  /**
   * A reference room as the place she's in, loaded here or walked into from the campus (outdoorDoors.ts: dressed already,
   * its floor built): its light, its doors and wardrobe, and with seamless doors (a manifest given) the building's other
   * rooms streamed in beside it, her floor theirs and hers, each on its own side of its doors.
   */
  private placeRoom(place: Place, room: LoadedRoom, ground: Ground, manifest: RoomManifest | null) {
    const id = room.meta.id;
    this.indoor = room;
    this.ground.add(room.group);
    this.walkable = this.roomGround = ground;
    this.scene.background = room.background;
    // (the members in the site's own light for rooms, the character viewer's; the campus's tracks set theirs again)
    applyLight(DEFAULT_LIGHT);
    this.place = place.id;
    this.roomScene = id;
    const ref = manifest ? SuiteStream.suiteOf(id) : null;
    if (ref) {
      this.stream = new SuiteStream(this.renderer, this.loader, manifest!, ref.suiteId, ref.slotId, room, this.walkable, this.lowMemory,
        () => (this.player ? [this.player.stand, this.player.shadow] : []), dressRoom);
      this.ground.add(this.stream.host);
      this.walkable = this.stream.walkable;
    }
    this.findWardrobe(place, room.group);
    void this.findDoors();
  }

  /**
   * A game place (port plan item 22): a stage scene (the studio, 31, an off-campus venue), drawn still as the
   * character viewer draws a room (LiveSetting.makeVenue without a live) but in the stage's own space, where its concerts
   * play (item 23; room.ts's loadVenueRoom moves a concert stage's floor to the origin for the viewer's framing); or a story
   * set as the character viewer shows it (loadStorySet), a member's room in its own frame (`ownSpace`).
   */
  private async loadGamePlace(place: Place) {
    let group: THREE.Group;
    let seat: CouncilSeat | null = null;
    if (place.kind === "stage") {
      group = new THREE.Group();
      group.name = `stage_${place.stage}`;
      const index = { stage: `3d_stage_${place.stage}`, timelines: [], members: [] } as unknown as LiveIndex;
      let ground: Ground | null = null;
      // (its floor and its wardrobe's meshes found as it comes in, before the venue batches its renderers)
      const venue = this.setting.makeVenue(index, null, group, {
        loaded: (scene) => {
          ground = new Ground(scene);
          this.findWardrobe(place, scene);
        },
      });
      group.userData.venue = venue;
      venue.show(true);
      if (!(await venue.whenSettled) || !ground) {
        (ground as Ground | null)?.dispose();
        venue.release();
        throw new Error(`3d_stage_${place.stage} didn't load`);
      }
      this.walkable = ground;
    } else if (place.kind === "council") {
      const room = await loadCouncilRoom(this.loader);
      if (!room) throw new Error("the council room didn't load");
      group = room.group;
      group.userData.__disposeCouncil = room.dispose;
      seat = room.sachi;
      // (its floor and walls the Unity walk's colliders: the boxes, never drawn)
      this.walkable = new Ground(room.solids, null);
    } else {
      const set = STORY_SETS.find((s) => s.id === place.set);
      if (!set) throw new Error(`no story set ${place.set}`);
      // (a member's room in its own space, as the reference's rooms: its door where theirs are; doors.ts gameRoomDoors)
      group = await loadStorySet(this.loader, set, { ownSpace: !!place.ownSpace });
      this.walkable = Ground.ofRoom(group);
      this.findWardrobe(place, group);
    }
    if (this.disposed) {
      this.walkable?.dispose();
      this.walkable = null;
      (group.userData.__disposeCouncil as (() => void) | undefined)?.();
      disposeRoom(group);
      return;
    }
    this.gameRoom = group;
    this.still = (group.userData.venue as LiveVenue | undefined) ?? null;
    this.ground.add(group);
    void (group.userData.__upgradeMip0 as (() => Promise<void>) | undefined)?.().catch(notAborted); // (a story set's top texture levels)
    this.scene.background = new THREE.Color(CAMPUS_BACKGROUND);
    applyLight(DEFAULT_LIGHT); // (the members in the site's own light for rooms, as the character viewer draws them)
    this.place = place.id;
    this.gameSpawn = await this.gameSpawnOf(place);
    void this.findDoors();
    // (seated before the room's in, as the Unity walk's Load yields to SeatSachi before it's ready)
    if (seat) await this.seatSachi(seat);
  }

  /**
   * Sachi at the council table (CouncilRoom.SeatSachi, the Unity walk's #58): in her costume and seated loop as
   * 103-ep12-part7 has her, at chair 01's seat facing the table, her hips moved over the seat's middle (the story places
   * the chair at its own shot's scale, the room's seats are fitted). Freed with the room.
   */
  private async seatSachi(seat: CouncilSeat) {
    const load = this.placeLoads;
    const m = await CampusMember.build(this.kit, seat.costume).catch((e) => (console.warn("[campus] Sachi's costume:", e), null));
    if (!m) console.warn("[campus] Sachi's costume didn't load");
    if (!m || this.disposed || this.placeLoads !== load) return void m?.dispose();
    if (!(await m.setIdle(seat.motion)) || this.disposed || this.placeLoads !== load) {
      console.warn("[campus] Sachi's seated loop didn't load");
      return void m.dispose();
    }
    m.placeAt(seat.at, seat.yaw);
    m.finish(0);
    const hips = m.humanBone("Hips")?.getWorldPosition(new THREE.Vector3());
    if (hips) m.placeAt(new THREE.Vector3(2 * seat.at.x - hips.x, seat.at.y, 2 * seat.at.z - hips.z), seat.yaw);
    this.ground.add(m.stand, m.shadow);
    this.members.push(m);
    this.sachi = m;
    campusLog("Sachi seated in the council room");
  }

  /**
   * Where she arrives in a game place without a door (`CampusBootstrap.Go`): a member's room just inside its door (as its
   * corridor door puts her there), a venue at its spot, a story set where its characters stand (loadStorySet puts her
   * there, facing +z: the set taken into her frame), another stage at its origin facing +z (where the game's members
   * stand, facing the stream's camera).
   */
  private async gameSpawnOf(place: Place): Promise<Arrival> {
    const v = (x: number, y: number, z: number, yaw: number): Arrival => ({ at: new THREE.Vector3(x, y, z), yaw });
    if (place.spawn) return v(place.spawn.x, place.spawn.y, place.spawn.z, place.spawn.yaw);
    const m = await roomManifest().catch(() => null);
    const d = m && gameRoomDoors(m, "dorm_corridor_day").find((x) => x.to === place.id);
    return d ? v(d.arrive.x, d.arrive.y, d.arrive.z, d.arrive.yaw) : v(0, 0, 0, 0);
  }

  /** The place she's in freed: the campus's venue (and its bloom's targets) or the room, and its floor. */
  private unloadPlace({ keepShelf = false }: { keepShelf?: boolean } = {}) {
    // (a kept campus goes too, as it would have, unless it's what she's going back to)
    // (a reference room's own floor, freed below: not the ways out's join, which frees nothing; with a stream, the stream's)
    const ownRoom = this.stream ? null : this.roomGround;
    this.exits?.dispose();
    this.exits = null;
    this.exitFrame = null;
    this.roomGround = null;
    if (this.shelf && !keepShelf) this.restoreShelf();
    this.talkCam.stop();
    // (a quest's scene goes with its place)
    this.dropQuestScene();
    this.watchedChat = null;
    this.placeLoads++;
    this.freeHosts();
    // (the day goes with the campus: the toon shaders' light is the page's again; the reference's buildings with it)
    this.daylight?.dispose();
    this.daylight = null;
    this.outdoorLoading?.stop.abort();
    this.outdoorLoading = null;
    this.outdoorDoors?.dispose();
    this.outdoorDoors = null;
    this.campusGround = null;
    this.outdoor?.dispose();
    this.outdoor = null;
    this.dropFieldStage();
    if (this.venue) {
      this.venue.release();
      this.venue = null;
      this.setting.releaseBloom();
    }
    if (this.room) {
      disposeRoom(this.room);
      this.room.removeFromParent();
      this.room = null;
    }
    // (the building's other rooms and every room's surfaces, hers too, with the stream; her room below)
    if (this.stream) {
      this.stream.dispose();
      this.stream = null;
      this.walkable = null;
    }
    if (this.indoor) {
      this.indoor.group.removeFromParent();
      disposeReferenceRoom(this.indoor.group);
      this.indoor = null;
    }
    this.roomEntry = null;
    if (this.sachi) {
      const sachi = this.sachi;
      this.members = this.members.filter((m) => m !== sachi);
      if (!this.disposed) sachi.dispose(); // (on the page's teardown, with everyone already)
      this.sachi = null;
    }
    if (this.gameRoom) {
      this.gameRoom.removeFromParent();
      (this.gameRoom.userData.__disposeCouncil as (() => void) | undefined)?.();
      disposeRoom(this.gameRoom); // (a stage's venue with it)
      if (this.still) this.setting.releaseBloom(); // (its bloom's targets, if it had a bloom volume)
      this.gameRoom = null;
      this.still = null;
      this.gameSpawn = null;
    }
    if (this.concertRoom) {
      disposeRoom(this.concertRoom); // (its venue released above)
      this.concertRoom.removeFromParent();
      this.concertRoom = null;
    }
    this.concertBack = null;
    this.paths?.dispose();
    this.paths = null;
    // (the story ground, stage 38's ground and the buildings' go with the campus; a room's ground with the room; the
    // campus's joined ground frees nothing of its own)
    const roomGround = ownRoom ?? (this.walkable !== this.stage38Ground && !this.story?.shown ? this.walkable : null);
    this.story?.dispose();
    this.story = null;
    this.stage38Ground?.dispose();
    this.stage38Ground = null;
    this.stage38Occluders?.dispose();
    this.stage38Occluders = null;
    this.stage38Under?.dispose();
    this.stage38Under = null;
    this.pathsDue = this.pathsStale = 0;
    roomGround?.dispose();
    this.walkable = null;
    this.roomScene = null;
    this.doors = [];
    this.signs.splice(0);
    this.wardrobe = null;
  }

  /**
   * She arrives where `at` says, else where she left the campus (on it), else at the room's entry (just inside a door),
   * else at its own spawn.
   */
  private arrive(at?: Arrival) {
    const p = this.player;
    if (!p) return;
    let to = at;
    if (!to && this.place === CAMPUS_PLACE) to = this.returnAt ?? undefined;
    if (!to && this.indoor) to = this.roomEntry ?? undefined;
    if (!to && this.indoor) {
      const { meta } = this.indoor;
      const [x, eye, z] = meta.spawn.pos;
      to = { at: new THREE.Vector3(x, eye - EYE, z), yaw: facing(meta.spawn.yaw) };
    }
    if (!to && this.gameRoom) to = this.gameSpawn ?? undefined;
    if (!to) return;
    const g = this.walkable;
    let y: number | null | undefined;
    if (to.door && this.place === CAMPUS_PLACE) {
      // out of a reference door: the campus's own ground under it; none (the dorm's door, the roof's): where she last
      // left the campus
      y = this.campusFloor(to.at.x, to.at.z, to.at.y);
      if (y == null && this.returnAt) {
        to = this.returnAt;
        y = g?.floorAt(to.at.x, to.at.z, to.at.y);
      }
    } else y = g?.floorAt(to.at.x, to.at.z, to.at.y);
    const spot = y != null ? new THREE.Vector3(to.at.x, y, to.at.z) : g?.openSpotNear(to.at.x, to.at.z, to.at.y) ?? to.at;
    p.placeAt(spot, to.yaw);
    this.camYaw = to.yaw;
    // (through a door, or into a room, the reference's or a member's: the Unity walk's 6° there, `CampusBootstrap.Go`;
    // elsewhere, the venues, the stages and the hall's and bath's story sets, the walk's own)
    const place = placeOf(this.place);
    this.camPitch = to.door || this.indoor || place?.owner ? ROOM_PITCH : FOLLOW.pitch;
  }

  /**
   * Into a minigame's place (`CampusBootstrap.EnterGame`): the walk held "moving" while it builds, then its layer has the
   * keys (each press to the game's keys; their release comes from keyup) and the stage steps and draws it.
   */
  private async enterMinigame(id: string) {
    if (!this.player || this.minigames.active) return;
    const done = this.walk.hold("moving");
    let ok = false;
    try {
      ok = await this.minigames.enter(id);
    } finally {
      done();
    }
    if (!ok) {
      if (!this.disposed) console.warn(`[campus] ${id} didn't build`);
      return;
    }
    if (this.disposed) return;
    campusLog(`minigame ${id}`);
    this.setFreeCam(false);
    this.placeBefore = this.place;
    this.place = id;
    this.drag = null;
    this.pinch.clear();
    this.pinchFrom = null;
    this.closeMinigame = this.walk.openLayer("minigame", (e) => {
      const k = e as KeyLike & { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean };
      if (!MINIGAME_KEYS.has(e.code) || k.ctrlKey || k.metaKey || k.altKey) return false;
      if (!e.repeat) this.minigames.keys.press(e.code);
      return true;
    });
  }

  /** Out of the minigame (Esc, its Back): she's back where she was on the walk. */
  leaveMinigame() {
    if (!this.minigames.active) return;
    campusLog(`left the minigame ${this.place}`);
    this.minigames.leave();
    this.place = this.placeBefore;
    this.closeMinigame?.();
    this.closeMinigame = null;
    // (offered by her host: back out in front of her, facing her, as the Unity walk came out at her threshold)
    const h = this.fromHost;
    this.fromHost = null;
    if (h && this.hosts.includes(h) && this.player) {
      this.player.placeAt(h.front.at, h.front.yaw);
      this.camYaw = h.front.yaw;
      this.camPitch = FOLLOW.pitch;
    }
  }

  /**
   * The members to meet: everyone in the data but her, on her talks. Those already met keep their spot and model, with
   * the new talks; someone no longer met (whom she now walks as) is freed.
   */
  private meet(data: CampusData) {
    this.metWith = data;
    this.pairTalks.know(data);
    const cid = this.player?.cid;
    const had = new Map(this.npcs.map((n) => [n.data.cid, n]));
    const next: Npc[] = [];
    for (const d of data.npcs) {
      if (d.cid === cid) continue;
      const n = had.get(d.cid);
      had.delete(d.cid);
      if (n) {
        n.data = d;
        next.push(n);
        continue;
      }
      // her spot: on open floor nearest the one the data gives, at its floor's height (not in a flower bed or a
      // hedge, nor on a roof over it)
      const [x, y, z] = d.at;
      // (met elsewhere: found when she's back on the campus, loadPlace)
      const spot = this.place === CAMPUS_PLACE ? this.walkable?.openSpotNear(x, z, y) ?? null : null;
      next.push({
        data: d, spot, yaw: THREE.MathUtils.degToRad(d.yaw), member: null, agent: newAgent(),
        building: false, tries: 0, retryAt: 0, failed: false,
      });
    }
    for (const n of had.values()) this.freeNpc(n);
    this.npcs.splice(0, this.npcs.length, ...next);
  }

  private freeNpc(n: Npc) {
    if (!n.member) return;
    campusLog(`${n.data.name} freed`);
    this.living.freed(n);
    this.members = this.members.filter((m) => m !== n.member);
    n.member.dispose();
    n.member = null;
  }

  /**
   * Walk as someone else (`playerKey`, a worn key; CampusBootstrap.SwitchTo), held "switching" meanwhile: the talk ends,
   * the new member is built and put where she stood, facing her way, and she's freed; `data` (the new member's talks)
   * says who's met. If the new one doesn't build she stays. Resolves whether it switched.
   */
  async walkAs(playerKey: string, data: CampusData): Promise<boolean> {
    if (!this.player || this.walk.isHeld("switching") || this.walk.isHeld("moving")) return false;
    const done = this.walk.hold("switching");
    this.setTalking(null);
    let next: CampusMember | null = null;
    try {
      next = await CampusMember.build(this.kit, playerKey);
      const ok = next && (await Promise.all([next.setIdle("mot_00_00010"), next.loadGaits()]))[0] && next.walkSpeed > 0;
      if (this.disposed || !next || !ok || !this.player) return false;
      const old = this.player;
      next.placeAt(old.position.clone(), old.yaw);
      this.player = next;
      next = null;
      old.dispose();
      void loadEmotionData(this.player.cid);
      this.ground.add(this.player.stand, this.player.shadow);
      this.meet(data);
      this.refreshHosts();
      campusLog(`walking as ${playerKey}`);
      return true;
    } catch (e) {
      console.warn("[campus] walk as", playerKey, e);
      return false;
    } finally {
      next?.dispose();
      done();
    }
  }

  /** What the living campus asks of the stage (living.ts): its members, the talk, where you are, the paths. */
  private livingHost(): LivingHost {
    return {
      residents: () => this.npcs,
      talking: () => this.talking,
      player: () => this.player?.position ?? null,
      findPath: (from, to) => this.paths?.findPath(from, to) ?? null,
      sampleFloor: (at, maxDist) => this.paths?.sampleFloor(at, maxDist) ?? null,
      openSpot: (at) => this.walkable?.openSpotNear(at.x, at.z, at.y) ?? { x: at.x, y: at.y, z: at.z },
      now: () => performance.now() / 1000,
      pairExchange: (a, b, place) => this.pairTalks.next(a, b, place),
      wantPair: (a, b) => this.pairTalks.want(a, b),
      placeAt: (at) => this.schedule.placeAt(at.x, at.z),
      overhearing: () => this.walk.top === "walk",
      storyCamerasHold: () => this.talkCam.holds,
      watched: () => (this.talkCam.watching ? this.watchedChat : null),
      stager: this.chatStager(),
      nearLod: () => nearLod(this.lowMemory),
      voiceSeconds,
      wantVoices: wantTalkVoices,
    };
  }

  /** What plays the members' chats near you (talkStaging.ts), for the living campus. */
  private chatStager(): ChatStager {
    const member = (r: Resident) => this.memberOf(r);
    return {
      staged: (c) => this.staging.staged(c),
      stagedChats: () => this.staging.stagedChats(),
      begin: (c) => {
        const a = member(c.a), b = member(c.b);
        if (a && b) this.staging.beginChat(c, a, b, c.talk, c.line, c.timer);
      },
      at: (c) => this.staging.chatAt(c, c.line, c.timer),
      holding: (c) => this.staging.chatHolding(c),
      hear: (c, volume) => this.staging.hearChat(c, volume),
      hold: () => this.staging.holdChats(),
      end: (c) => this.staging.endChat(c),
    };
  }

  /**
   * The line of the nearest members' chat within 10 m (living.ts), for the HUD's overheard chip, or null; and what Q does
   * with it: watch it through the story's cameras, stop watching, or nothing.
   */
  overheardLine(): { speakerJa: string; ja: string; en: string | null; watch: "Watch" | "Stop watching" | null } | null {
    const o = this.living.overheard;
    if (!o) return null;
    const d = o.chat.exchange.data;
    const speakerJa = d.npcs.find((n) => n.cid === o.speakerCid)?.ja ?? (d.as === o.speakerCid ? d.asJa : undefined) ?? "";
    const watch = this.talkCam.watching ? "Stop watching" : this.watchable(o.chat) ? "Watch" : null;
    return { speakerJa, ja: o.line[0], en: o.line[1], watch };
  }

  /** The chat watched through the story's cameras (#164), while it is. */
  private watchedChat: Chat | null = null;

  /**
   * Whether the overheard chat can be watched through the story's cameras (WatchableChat): on the campus, on the walk with
   * nothing else open or busy, no talk, its two built and closed to their story's gap, every line left with its shot.
   */
  private watchable(c: Chat): boolean {
    if (this.talkCam.holds || this.talking || this.walk.top !== "walk" || this.walk.busy || this.place !== CAMPUS_PLACE
      || this.minigames.active || !this.followEnabled || this.freeCam || !this.player) return false;
    return !!this.memberOf(c.a) && !!this.memberOf(c.b) && !c.closing && canWatch(c.talk, c.line, c.a.data.cid, c.b.data.cid);
  }

  /** Q or a tap on the chip (ToggleWatch, #164): the overheard chat through the story's cameras, or, watching, back to the follow camera. */
  toggleWatch(): boolean {
    if (this.talkCam.watching) return this.endWatch(true);
    const c = this.living.overheard?.chat;
    if (!c || !this.watchable(c) || !this.player) return false;
    const a = this.memberOf(c.a)!, b = this.memberOf(c.b)!;
    const view = { get talk() { return c.talk; }, get line() { return c.line; }, get timer() { return c.timer; }, get on() { return c.a.agent.chat === c && !!a.stand.parent && !!b.stand.parent; } };
    this.watchedChat = c;
    if (this.talkCam.watch(this.actor(a), c.a.data.cid, this.actor(b), c.b.data.cid, this.actor(this.player), view, this.cameraPose())) return true;
    this.watchedChat = null;
    return false;
  }

  /** Back from watching a chat: with `stepBack`, you back to where you stood; walking off, where you are. */
  private endWatch(stepBack: boolean): boolean {
    const yaw = this.talkCam.end(this.cameraPose(), stepBack);
    if (yaw === null) return false;
    this.camYaw = yawFromUnity(yaw);
    this.talkCam.followYaw = null;
    this.watchedChat = null;
    return true;
  }

  /**
   * Build the members near her (nearest first, three at a time) and free those far behind (CampusBootstrap.KeepMembers:
   * keepMembers.ts), from where each one is now.
   */
  private keepNpcs() {
    const p = this.player;
    // (not while you switch who you walk as: who's met is known after it; on the campus only, where their spots are)
    if (!p || this.walk.isHeld("switching") || this.walk.isHeld("moving") || this.place !== CAMPUS_PLACE) return;
    const near = this.lowMemory ? NEAR.phone : NEAR.desktop;
    const far = this.lowMemory ? FAR.phone : FAR.desktop;
    for (const n of toFree(this.npcs, PLACING, p.position, far, this.talking)) this.freeNpc(n);
    for (const n of toBuild(this.npcs, PLACING, p.position, near, performance.now() / 1000, this.builds)) void this.buildNpc(n);
  }

  /** Her, in her uniform and her standing motion, at her spot; a build that fails is tried again later (keepMembers.ts). */
  private async buildNpc(n: Npc) {
    n.building = true;
    this.builds++;
    const t0 = performance.now();
    let m: CampusMember | null = null;
    // (a costume that didn't load is tried again; one that loaded but can't stand isn't: CampusBootstrap.Build)
    let outcome: "built" | "retry" | "give up" | "gone" = "retry";
    // (the page is gone, she's who you walk as now, or you've left the campus, where her spot is)
    const gone = () => this.disposed || !this.npcs.includes(n) || this.place !== CAMPUS_PLACE || this.walk.isHeld("moving");
    try {
      m = await CampusMember.build(this.kit, campusCostume(n.data.cid));
      if (gone()) outcome = "gone";
      else if (m) {
        // (her standing motion, else the usual standing: without one she'd be hidden, yet offered a talk; and her walk,
        // no run: CampusBootstrap gives the members you meet none)
        const [own] = await Promise.all([m.setIdle(n.data.idle), m.loadGaits(false)]);
        const standing = own || (await m.setIdle("mot_00_00010"));
        if (gone()) outcome = "gone";
        else if (!standing) outcome = "give up";
        else if (m.walkSpeed <= 0) outcome = "retry"; // (her walk didn't come in: she'd stand frozen on her way)
        else {
          // (where she is now, on the floor there, facing her way: the living campus moved her spot)
          const at = n.spot!;
          m.placeAt(new THREE.Vector3(at.x, this.walkable?.floorAt(at.x, at.z, at.y) ?? at.y, at.z), n.yaw);
          m.stand.visible = m.shadow.visible = !this.hiddenCids.has(n.data.cid); // (a show's performer: hidden while it plays)
          this.ground.add(m.stand, m.shadow);
          void loadEmotionData(n.data.cid); // (her story face in talks)
          n.member = m;
          this.members.push(m);
          m = null;
          buildDone(n);
          outcome = "built";
          campusLog(`${n.data.name} built (${Math.round(performance.now() - t0)} ms)`);
        }
      }
    } catch (e) {
      console.warn(`[campus] ${n.data.name}:`, e);
    } finally {
      m?.dispose();
      n.building = false;
      this.builds--;
      if (outcome === "give up" || (outcome === "retry" && !gone())) {
        const again = outcome === "retry" && buildFailed(n, performance.now() / 1000);
        if (!again) n.failed = true;
        console.warn(`[campus] ${n.data.name} didn't ${outcome === "retry" ? "load" : "stand"}; ${again ? "tried again in 20 s" : "not tried again"}`);
      }
    }
  }

  /**
   * Talk to her (null: the talk's over): she turns to you, the camera looks at her over your shoulder, and the talk's
   * first line is played (talkStaging.ts; call it from the tap or key that starts the talk, so a phone lets its voice
   * play). The talk's over: everyone back to standing and their live faces.
   */
  setTalking(n: Npc | null, talk?: CampusTalk) {
    // (the one talked to before goes on to where she's headed)
    if (this.talking && this.talking !== n) this.living.endTalk(this.talking);
    if (n !== this.talking) campusLog(n ? `talking to ${n.data.name}${talk ? ` (story part ${talk.p}, line ${talk.l})` : ""}` : "talk over");
    // (watching a chat: back from it first, where you are)
    if (n && this.talkCam.watching) this.endWatch(false);
    // (out of her chat first: its end puts her back to standing and her live face, which the talk takes from there)
    if (n) this.living.startTalk(n);
    this.talking = n;
    this.stick = { x: 0, y: 0 };
    this.staging.end();
    // (the talk has the keys: its window's, Dialogue.tsx)
    this.closeTalk?.();
    this.closeTalk = n ? this.walk.openLayer("talk", (e) => this.talkKeys?.(e) ?? false) : null;
    this.talkLength = talk?.lines.length ?? 0;
    if (n && talk) {
      this.staging.begin(talk, n.data.cid, n.member, this.player);
      this.staging.line(0);
      this.meetHostAt(0);
    }
    if (!n) {
      // the follow camera as it was before the talk (the yaw stays: behind her, now facing where she looked; after the
      // story's cameras, behind you facing her, where they blend back to)
      if (this.beforeTalk) [this.camPitch, this.camDistance] = this.beforeTalk;
      this.beforeTalk = null;
      const yaw = this.talkCam.end(this.cameraPose());
      if (yaw !== null) this.camYaw = yawFromUnity(yaw);
      this.talkCam.followYaw = null;
      return;
    }
    const p = this.player, m = n.member;
    if (!p || !m) return;
    this.beforeTalk ??= [this.camPitch, this.camDistance];
    // the story's cameras where the talk's lines have them, else the walk's talk view
    if (talk && this.talkCam.begin(this.actor(m), n.data.cid, this.actor(p), p.cid, talk, this.cameraPose())) return;
    this.camYaw = Math.atan2(m.position.x - p.position.x, m.position.z - p.position.z) + TALK_VIEW.turn;
    this.camPitch = TALK_VIEW.pitch;
    this.camDistance = TALK_VIEW.distance;
  }

  // ------------------------------------------------------------------ a story quest's scene (quests/sceneStage.ts, M8)

  /** The quest's scene playing (until its blend back ends), its cast (built for it), and the loads asked for. */
  private questScene: QuestScene | null = null;
  private sceneCast: CampusMember[] = [];
  private sceneLoads = 0;

  /** Whether a quest's scene holds the walk's camera (from its start until it ends). */
  get playingScene(): boolean {
    return !!this.questScene?.holds;
  }

  /** Called when the stage lets a quest's scene go itself (its place going), for the page to close its window. */
  onSceneDropped?: () => void;

  /**
   * A quest step's scene where it happens (quests/sceneStage.ts): its cast built in their costumes (`costumes`: a worn
   * key by cid), the walk held while they load, you hidden while it plays; then its first line through the story's
   * camera, blended in. `frame`: the story's set where the place is it (sceneFrame.ts); null, a scene the story plays
   * on a 2D picture, placed where you stand (scenePlace.ts: Kaho's story feet on yours, `anchorCid`), its cast on the
   * floor. "failed" where it couldn't start (no one shown to place, a costume that didn't build or stand), "superseded"
   * where it was let go meanwhile (ended, another asked for, the place left, the page gone).
   */
  async playQuestScene(talk: CampusTalk, frame: SceneFrame | null, costumes: Map<number, string>, anchorCid = 0): Promise<"started" | "failed" | "superseded" | "nobody"> {
    this.endQuestScene();
    const onSet = !!frame;
    // (placed where she stands as it's asked for)
    const p = this.player;
    const from = p ? { at: toUnity(p.position), yaw: yawToUnity(p.yaw) } : null;
    if (!frame && (!from || !showsAnyone(talk))) return from ? "nobody" : "failed";
    const load = ++this.sceneLoads, at = this.placeLoads;
    const current = () => !this.disposed && load === this.sceneLoads && at === this.placeLoads;
    const done = this.walk.hold("switching");
    const t0 = performance.now();
    // (each on its own: one that throws doesn't leave the others to finish unfreed)
    const results = await Promise.allSettled([...costumes].map(async ([cid, key]) => {
      const m = await CampusMember.build(this.kit, key);
      if (!m) return null;
      // (standing first, so she's drawn: the scene's motions take over from it)
      if (await m.setIdle("mot_00_00010").catch(() => false)) return [cid, m] as const;
      m.dispose();
      return null;
    }));
    const built = new Map<number, CampusMember>();
    for (const r of results) {
      if (r.status === "fulfilled" && r.value) built.set(r.value[0], r.value[1]);
      else if (r.status === "rejected") console.warn("[campus] quest scene cast", r.reason);
    }
    // (placed on a picture, she stands: each seated motion's drop, the motions fetched together, then sampled on her one
    // after another before the scene's motions play)
    const drops = new Map<number, Map<string, number>>();
    if (!onSet && current() && built.size === costumes.size) {
      await loadStandingRule();
      const asked = [...built].flatMap(([cid, m]) => [...new Set(talk.lines.flatMap((l) => {
        const cue = l[4]?.[String(cid)];
        return [cue?.m, ...(cue?.ev ?? []).map((e) => (e[1] === "m" ? (e[2] as string) : undefined))];
      }).filter((id): id is string => !!id && !standing(id)))].map((id) => ({ cid, m, id })));
      await Promise.all(asked.map(({ m, id }) => m.talkMotion(id)));
      for (const { cid, m, id } of asked) {
        if (!drops.has(cid)) drops.set(cid, new Map());
        drops.get(cid)!.set(id, await m.hipsDrop(id).catch(() => 0));
      }
    }
    done();
    if (!current() || built.size < costumes.size) {
      for (const m of built.values()) m.dispose();
      if (!current()) return "superseded";
      campusLog(`quest scene: ${costumes.size - built.size} of its cast didn't build`, "warn");
      return "failed";
    }
    let lifts = lineLifts(talk, drops, standing);
    if (!frame) {
      const most = lifts.map((steps) => Math.max(...steps.map((x) => x.lift)));
      const placed = placeScene(talk, anchorCid, from!.at, from!.yaw, this.talkCameraHost(), most);
      if (!placed) {
        for (const m of built.values()) m.dispose();
        return "nobody";
      }
      frame = placed.frame;
      campusLog(`quest scene placed: turn ${placed.frame.turn.toFixed(0)}°${placed.turned ? " (turned)" : ""}, ${placed.clearLines} of ${talk.lines.length} lines see the cast clear${placed.placesOk ? "" : ", a place not floor"}`);
      // (and how far the walk's floor stands each of them over her story place: the shot follows the one it's on)
      const f = frame;
      lifts = lineLifts(talk, drops, standing, (cid, i) => {
        const pose = linePoses(talk.lines[i]?.[6], f).get(cid);
        if (!pose) return 0;
        const w = toUnity(pose.at);
        return (this.walkable?.floorAt(w.x, w.z, w.y) ?? w.y) - w.y;
      });
    }
    const sceneFrame = frame;
    const lifted = lifts.filter((steps) => steps.some((x) => Math.abs(x.lift) > 0.01)).length;
    campusLog(`quest scene: ${talk.lines.length} lines, ${built.size} of its cast built (${Math.round(performance.now() - t0)} ms)${lifted ? `, ${lifted} lines' shots lifted to her face` : ""}`);
    this.setTalking(null);
    for (const m of built.values()) {
      m.stand.visible = m.shadow.visible = false;
      this.ground.add(m.stand, m.shadow);
    }
    this.sceneCast = [...built.values()];
    if (this.player) this.player.stand.visible = this.player.shadow.visible = false;
    // (the members walking here and the minigames' hosts step out of it: the scene's own cast are who's here)
    this.hideMembers([...this.npcs.map((n) => n.data.cid), ...this.hosts.map((h) => h.cast.cid)]);
    this.standStill();
    const actors = new Map<number, SceneActor>([...built].map(([cid, m]) => [cid, {
      put: (p, yaw) => {
        const w = toUnity(p);
        // (placed on the walk, each on its floor there; on the story's set, where the story has her)
        if (!onSet) w.y = this.walkable?.floorAt(w.x, w.z, w.y) ?? w.y;
        m.standAt(w, yawFromUnity(yaw));
      },
      show: (on) => void (m.stand.visible = m.shadow.visible = on),
    }]));
    this.beforeTalk ??= [this.camPitch, this.camDistance];
    this.questScene = new QuestScene(talk, sceneFrame, actors, lifts);
    this.staging.beginScene(talk, built, onSet);
    this.staging.line(0);
    this.questScene.begin(this.cameraPose(), 0);
    return "started";
  }

  /** The scene's line `index` shown (from the tap or key that shows it, so a phone lets its voice play). */
  questSceneLine(index: number) {
    if (!this.questScene?.holds) return;
    this.staging.line(index);
    this.questScene.line(index);
  }

  /**
   * The scene's over (or its load let go): its voice stops, the camera blends back to behind you, who'll stand where the
   * story last had Kaho (you, as the scene played you) on the floor there, else where you were. Its cast stay through the
   * blend, and go when it's done (finishQuestScene). Once it's blending back, nothing more.
   */
  endQuestScene() {
    this.sceneLoads++;
    const q = this.questScene;
    if (!q?.holds) return;
    AudioMixer.stopVoice();
    const p = this.player;
    const mine = p ? q.poses.get(p.cid) : undefined;
    if (p && mine) {
      const want = toUnity(mine.at);
      const spot = this.walkable?.openSpotNear(want.x, want.z, want.y) ?? want;
      p.placeAt(spot, yawFromUnity(mine.yaw));
      this.camYaw = p.yaw;
    }
    if (this.beforeTalk) [this.camPitch, this.camDistance] = this.beforeTalk;
    this.beforeTalk = null;
    q.end(this.cameraPose());
  }

  /** The blend back done (or the scene let go at once): its staging ends, its cast go, you and the members are back. */
  private finishQuestScene() {
    if (!this.questScene) return;
    this.questScene.stop();
    this.questScene = null;
    this.staging.end();
    for (const m of this.sceneCast) m.dispose();
    this.sceneCast = [];
    if (this.player) this.player.stand.visible = this.player.shadow.visible = true;
    this.hideMembers([]);
  }

  /** The scene let go at once by the stage (its place going, the page going), the page told. */
  private dropQuestScene() {
    this.sceneLoads++;
    if (!this.questScene) return;
    if (this.beforeTalk) [this.camPitch, this.camDistance] = this.beforeTalk;
    this.beforeTalk = null;
    this.finishQuestScene();
    this.onSceneDropped?.();
  }

  /** The talk's line `index` is shown (from the tap or key that shows it); a host's last line meets her. */
  talkLine(index: number) {
    this.staging.line(index);
    this.talkCam.line(index);
    this.meetHostAt(index);
  }

  /** A host's last line shown: she's met (her next talk in this walk is her invitation). */
  private meetHostAt(index: number) {
    const h = this.hostOf(this.talking);
    if (h && index === this.talkLength - 1) this.hostsMet.meet(h.host, h.cast);
  }

  /** What the talk camera asks of the walk, in Unity's space (talkCamera.ts: the walk's is x negated). */
  private talkCameraHost(): TalkCameraHost {
    return {
      // (Unity's TalkCamera.Blocked: cast from a, the camera, to b against the camera's collider: in its rooms only what's
      // drawn towards b stops it, and the room's camera doors; sightline's camerasSide is what's drawn towards its eye)
      blocked: (a, b) => {
        const from = toUnity(a), to = toUnity(b);
        return this.walkable?.sightline(from, to, this.camerasSide) != null || this.roomDoor(from, to) !== null;
      },
      // (on the campus its own surfaces: not the rooms standing behind its open doors, seamless)
      crowded: (p, r) => !!(this.campusGround && this.place === CAMPUS_PLACE ? this.campusGround : this.walkable)?.near(toUnity(p), r) || this.occluders().some((o) => o.near(toUnity(p), r)),
      occluded: (face, eye, r) => {
        const f = toUnity(face), e = toUnity(eye);
        let first: number | null = null;
        for (const o of this.occluders()) {
          const d = o.before(f, e, r);
          if (d !== null && (first === null || d < first)) first = d;
        }
        return first;
      },
      floor: (at) => {
        const y = this.walkable?.floorsUnder(-at.x, at.z, at.y + 0.6, at.y - 0.6)[0];
        return y === undefined ? null : new THREE.Vector3(at.x, y, at.z);
      },
      aspect: () => this.camera.aspect,
      firstHit: (head, cam, pair) => {
        const h = toUnity(head), c = toUnity(cam);
        let first = this.walkable?.sightline(h, c, this.camerasSide) ?? null;
        const door = this.roomDoor(h, c);
        if (door !== null && (first === null || door < first)) first = door;
        // (another member in the way: her body, as Unity's CharacterController)
        const skip = new Set(pair.map((a) => this.actors.get(a)));
        for (const m of this.everyone()) {
          if (skip.has(m) || !m.stand.visible) continue;
          const d = segmentHitsBody(h, c, m.position, BODY.height, BODY.radius);
          if (d !== null && (first === null || d < first)) first = d;
        }
        return first;
      },
    };
  }

  /** A resident's CampusMember (the stage's own npc: living.ts knows her as a Walker), or null. */
  private memberOf(r: Resident): CampusMember | null {
    return this.npcs.find((n) => n === r)?.member ?? null;
  }

  /** The talk camera's actors, by the member each one moves. */
  private actors = new WeakMap<Actor, CampusMember>();

  /**
   * The frame: through the talk's depth of field while the story's cameras have one up (storyDof.ts, URP's Bokeh pass,
   * after the bloom as the game's post-processing runs it), drawn into a target of its own and the blur over it onto the
   * canvas; else straight to the canvas. The message window is the page's, over the canvas: never blurred, as in the game.
   */
  private draw(now: number) {
    const v = this.venue ?? this.still;
    // (not the debug mode's free camera: the shot's focus isn't its)
    const dof = this.freeCam ? null : (this.questScene?.dof ?? this.talkCam.dof);
    if (dof) {
      this.storyDof ??= new StoryDof(this.renderer, InspixBloom.supported(this.renderer));
      this.storyDof.set({ enabled: true, focusDistance: dof[0], focalLength: dof[1], aperture: dof[2] }, 0, now);
    } else this.storyDof?.set(undefined, 0, now);
    // (seamless: what's behind the open doorways in view, drawn for this camera just before the frame)
    if (this.stream) this.stream.renderPortals(this.camera);
    else if (this.outdoorDoors) this.outdoorDoors.renderPortals(this.camera);
    this.exits?.renderPortals(this.camera);
    if (!this.storyDof?.active) {
      this.setting.render(this.camera, true, v);
      // (the frame's target goes with the talk: a phone's memory; the blur's kept, its programs compiled, as the reader keeps it)
      if (!this.talkCam.active && !this.questScene?.active && this.dofTarget) {
        this.dofTarget.dispose();
        this.dofTarget = null;
      }
      return;
    }
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const w = Math.max(1, Math.floor(size.x)), h = Math.max(1, Math.floor(size.y));
    if (!this.dofTarget) {
      this.dofTarget = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType, colorSpace: THREE.SRGBColorSpace, stencilBuffer: true,
        samples: Math.min(2, this.renderer.capabilities.maxSamples), depthTexture: depthStencilTexture(),
      });
      // (built-in materials write the canvas's gamma values into it too, as the bloom's and StoryPost's targets: bloom.ts)
      (this.dofTarget as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    } else if (this.dofTarget.width !== w || this.dofTarget.height !== h) this.dofTarget.setSize(w, h);
    const depth = this.setting.render(this.camera, true, v, this.dofTarget);
    if (depth) this.storyDof.apply(this.renderer, this.dofTarget.texture, depth, w, h, this.camera, now, null);
    else this.setting.render(this.camera, true, v);
  }
  private storyDof: StoryDof | null = null;
  private dofTarget: THREE.WebGLRenderTarget | null = null;

  /**
   * What the story's cameras see that the walk doesn't walk into, on the campus: stage 38's, the story ground's leaves, the
   * cherry trees, the reference's trees.
   */
  private occluders(): Occluder[] {
    if (this.place !== CAMPUS_PLACE) return [];
    const now = performance.now();
    // (the same through a talk's start: its turn tests ask thousands of times)
    if (this.occluding && now - this.occluding.at < 200) return this.occluding.list;
    const list = [this.stage38Occluders, this.story?.occluders ?? null, this.daylight?.blossomOccluders ?? null, this.outdoor?.treeOccluders ?? null]
      .filter((o): o is Occluder => o !== null);
    this.occluding = { at: now, list };
    return list;
  }
  private occluding: { at: number; list: Occluder[] } | null = null;

  /**
   * The follow camera's distance `d` from her head along `back`, kept in front of the leaves the walk doesn't walk into
   * (#850): the cherry trees' crowns, the story ground's trees and the reference's (#1025; their occluders, not stage 38's
   * light strings, which it would hop in and out of walking under them). Five rays, the middle and four 0.15 m off it (as
   * the Unity walk's camera sweeps a 0.15 m ball), since a crown's sprays have gaps a line slips through; nearer at once,
   * back out over about half a second, so it doesn't flicker as a ray slips between them. Occluders the rays meet too near
   * her head to come in front of (a crown's low sprays she stands under) are left, as the talk camera leaves
   * one too near her face (talkCamera.ts pullIn): pulled in to them, the camera stood inside them.
   */
  private inFrontOfLeaves(head: THREE.Vector3, back: THREE.Vector3, d: number, dt: number): number {
    const leaves = this.occluders().filter((o) => o !== this.stage38Occluders);
    let to = Infinity;
    if (leaves.length) {
      const side = new THREE.Vector3(-back.z, 0, back.x).normalize().multiplyScalar(LEAF_RAYS_R);
      const up = new THREE.Vector3().crossVectors(back, side).normalize().multiplyScalar(LEAF_RAYS_R);
      const eye = head.clone().addScaledVector(back, d);
      const rays = [null, side, side.clone().negate(), up, up.clone().negate()].map((off) => (off ? [head.clone().add(off), eye.clone().add(off)] : [head, eye]));
      for (const o of leaves) {
        let first = Infinity;
        for (const [from, at] of rays) first = Math.min(first, o.hit(from, at) ?? Infinity);
        if (first - 0.15 >= LEAF_MIN_DISTANCE) to = Math.min(to, first - 0.15);
      }
    }
    // (the leaves' limit in at once, out at its own pace from where it was; the ground's pull-in as it was)
    const was = this.leafLimit;
    this.leafLimit = to < was ? to : Math.min(to, was + LEAF_OUT_M_PER_S * dt);
    return Math.min(d, this.leafLimit);
  }
  private leafLimit = Infinity;

  /** A member as the talk camera moves her (Unity's space). */
  private actor(m: CampusMember): Actor {
    // (one per member: the talk camera knows you, watching again while stepping back, by it)
    const had = this.actorOf.get(m);
    if (had) return had;
    const a: Actor = {
      at: () => toUnity(m.position),
      yaw: () => yawToUnity(m.yaw),
      face: (yaw) => (m.wantYaw = yawFromUnity(yaw)),
      put: (at, yaw) => m.standAt(toUnity(at), yawFromUnity(yaw)),
      head: () => toUnity(m.position.clone().setY(m.position.y + m.headHeight())),
      moving: () => m.wantSpeed > 0.01,
    };
    this.actors.set(a, m);
    this.actorOf.set(m, a);
    return a;
  }
  private actorOf = new WeakMap<CampusMember, Actor>();

  /** The camera's pose in Unity's space (the talk camera's), and back. */
  private cameraPose(): CameraPose {
    return { position: toUnity(this.camera.position), rotation: cameraFromThree(this.camera.quaternion), fov: this.camera.fov };
  }
  private setCameraPose(c: CameraPose) {
    this.camera.position.copy(toUnity(c.position));
    this.camera.quaternion.copy(cameraToThree(c.rotation));
    if (this.camera.fov !== c.fov) {
      this.camera.fov = c.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * The member near enough to talk to, the nearest with something to say (a host, or one with talks: someone silent
   * nearer doesn't hide her), or null.
   */
  nearestNpc(): Npc | null {
    const p = this.player;
    if (!p) return null;
    let best: Npc | null = null, bestD = TALK_DISTANCE;
    const consider = (n: Npc) => {
      if (!n.member || this.talkPrompt(n) === null) return;
      const d = n.member.position.distanceTo(p.position);
      if (d < bestD) [best, bestD] = [n, d];
    };
    for (const n of this.npcs) consider(n);
    for (const h of this.hosts) consider(h);
    return best;
  }

  /** The host a member is (null: a member met on the campus, or nobody). */
  hostOf(n: Npc | null): HostSlot | null {
    return n && "host" in n ? (n as HostSlot) : null;
  }

  /** E's words by her: a host's who and what (hosts.ts), else "Talk to <her>" where she has something to say. */
  talkPrompt(n: Npc): string | null {
    const h = this.hostOf(n);
    if (h) return hostPrompt(h.host, h.cast);
    return n.data.talks.length ? `Talk to ${n.data.name}` : null;
  }

  /** Her talk: a host's first lines or her invitation (once she's been met in this walk), else the member's next. */
  talkOf(n: Npc, as?: number): CampusTalk | null {
    const h = this.hostOf(n);
    return h ? hostTalk(h.cast, this.hostsMet.has(h.host, h.cast)) : nextTalk(n.data, as);
  }

  /**
   * The minigames' hosts of the place just loaded (CampusBootstrap.MakeHosts; its doors known): each on the open floor
   * by her door, facing where you come in (a room's spawn, the campus's start), with the spot in front of her you come
   * back out at. Only for the minigames the walk has (frame.ts registerMinigame). Built near her by keepHosts.
   */
  private makeHosts() {
    this.freeHosts();
    const g = this.walkable;
    const spawn = this.indoor
      ? { x: this.indoor.meta.spawn.pos[0], y: this.indoor.meta.spawn.pos[1] - EYE, z: this.indoor.meta.spawn.pos[2] }
      : this.place === CAMPUS_PLACE ? this.campusSpawn : null;
    if (!g || !spawn) return;
    // (a person's room round her; in a room on its own floor, near its furniture but not on a seat within a step of it)
    const level = this.place === CAMPUS_PLACE ? Infinity : 0.1;
    const openSpot = (q: { x: number; y: number; z: number }) => g.openSpotNear(q.x, q.z, q.y, 8, 0.4, level) ?? q;
    for (const host of hostsIn(this.place, isMinigame)) {
      const s = hostSpot(host.at, this.doors, spawn, openSpot);
      if (!s) {
        console.warn(`[campus] ${host.place}'s host has no door ${"door" in host.at ? host.at.door : ""} in ${this.place}`);
        continue;
      }
      const cast = hostFor(host, this.player?.cid);
      const spot = new THREE.Vector3(s.spot.x, s.spot.y, s.spot.z);
      this.hosts.push({
        host, cast, data: hostMember(cast, spot, s.yaw), spot, yaw: s.yaw, member: null, agent: newAgent(),
        building: false, tries: 0, retryAt: 0, failed: false,
        front: { at: new THREE.Vector3(s.front.x, s.front.y, s.front.z), yaw: s.frontYaw },
      });
      campusLog(`${cast.name} hosts ${host.place} at ${s.spot.x.toFixed(2)}, ${s.spot.z.toFixed(2)}`);
    }
    this.keepHosts();
  }

  /** The hosts go with their place. */
  private freeHosts() {
    for (const h of this.hosts) this.freeHost(h);
    this.hosts.length = 0;
    this.fromHost = null;
  }

  private freeHost(h: HostSlot) {
    if (!h.member) return;
    if (this.talking === h) this.setTalking(null);
    this.members = this.members.filter((m) => m !== h.member);
    h.member.dispose();
    h.member = null;
  }

  /**
   * Build the hosts near her and free those far off (CampusBootstrap.KeepHosts: keepMembers.ts, with the members' builds
   * counted together), with the members' check; none stands where she'd be you (walking as Kozue, who has no backup).
   */
  private keepHosts() {
    const p = this.player;
    if (!p || this.walk.isHeld("switching") || this.walk.isHeld("moving")) return;
    const near = this.lowMemory ? NEAR.phone : NEAR.desktop;
    const far = this.lowMemory ? FAR.phone : FAR.desktop;
    for (const h of toFree<HostSlot>(this.hosts, PLACING, p.position, far, this.hostOf(this.talking))) this.freeHost(h);
    for (const h of this.hosts) if (h.cast.cid === p.cid) this.freeHost(h);
    const standing = this.hosts.filter((h) => h.cast.cid !== p.cid);
    for (const h of toBuild<HostSlot>(standing, PLACING, p.position, near, performance.now() / 1000, this.builds)) void this.buildHost(h);
  }

  /** A host in her uniform and standing motion at her spot, facing where you come in (CampusBootstrap.BuildingHost). */
  private async buildHost(h: HostSlot) {
    h.building = true;
    this.builds++;
    const load = this.placeLoads, cast = h.cast;
    // (her place went, or someone else hosts for you now)
    const gone = () => this.disposed || this.placeLoads !== load || !this.hosts.includes(h) || h.cast !== cast;
    let m: CampusMember | null = null;
    try {
      m = await CampusMember.build(this.kit, campusCostume(cast.cid));
      if (gone()) return;
      // (a costume that didn't load is tried again; one that loaded but can't stand isn't: buildNpc's)
      if (!m) {
        const again = buildFailed(h, performance.now() / 1000);
        console.warn(`[campus] ${cast.name} didn't load; ${again ? "tried again in 20 s" : `she doesn't host ${h.host.place}`}`);
        return;
      }
      const standing = (await m.setIdle(cast.idle)) || (await m.setIdle("mot_00_00010"));
      if (gone()) return;
      if (!standing) {
        h.failed = true;
        console.warn(`[campus] ${cast.name} didn't stand; she doesn't host ${h.host.place}`);
        return;
      }
      m.placeAt(h.spot!, h.yaw);
      m.stand.visible = m.shadow.visible = !this.hiddenCids.has(cast.cid);
      this.ground.add(m.stand, m.shadow);
      void loadEmotionData(cast.cid); // (her story face in her talk)
      h.member = m;
      this.members.push(m);
      m = null;
      buildDone(h);
      campusLog(`${cast.name} built, host of ${h.host.place}`);
    } catch (e) {
      const again = buildFailed(h, performance.now() / 1000);
      console.warn(`[campus] ${cast.name}, host of ${h.host.place}${again ? " (tried again in 20 s)" : ""}:`, e);
    } finally {
      m?.dispose();
      h.building = false;
      this.builds--;
    }
  }

  /** Walking as someone else: a host who's now you gives way to her backup, and back (CampusBootstrap.RefreshHosts). */
  private refreshHosts() {
    for (const h of this.hosts) {
      const cast = hostFor(h.host, this.player?.cid);
      if (cast === h.cast) continue;
      this.freeHost(h);
      h.cast = cast;
      h.data = hostMember(cast, h.spot!, h.yaw);
      [h.failed, h.tries, h.retryAt] = [false, 0, 0];
    }
  }

  /** Her Start: into her minigame, to come back out in front of her. */
  private playFromHost(h: HostSlot) {
    this.fromHost = h;
    void this.enterMinigame(h.host.place).then(() => {
      if (!this.minigames.active && this.fromHost === h) this.fromHost = null;
    });
  }

  /**
   * The campus from straight above (an orthographic view of MAP's square, the gate at the bottom), drawn once into a
   * picture for the minimap, without her; `toMap` puts a stage point on it (0-1 across and down).
   */
  renderMap(px = 1024): { url: string; toMap: (x: number, z: number) => [number, number] } | null {
    const half = MAP.size / 2;
    const m = this.renderArea({ minX: MAP.x - half, maxX: MAP.x + half, minZ: MAP.z - half, maxZ: MAP.z + half }, px / MAP.size);
    return m && { url: m.url, toMap: m.toUv };
  }

  /**
   * The same over an area (m, the stage's space), `pxPerM` pixels to the metre (CampusMap.RenderArea: Places' campus, in
   * more detail): the picture, its size, and a stage point on it (0-1 across from the left, 0-1 down from the top).
   */
  renderArea(area: { minX: number; maxX: number; minZ: number; maxZ: number }, pxPerM: number):
    { url: string; width: number; height: number; toUv: (x: number, z: number) => [number, number] } | null {
    if (!this.room) return null;
    const width = area.maxX - area.minX, depth = area.maxZ - area.minZ;
    const cx = (area.minX + area.maxX) / 2, cz = (area.minZ + area.maxZ) / 2;
    const w = Math.round(width * pxPerM), h = Math.round(depth * pxPerM);
    // looking down with the gate (+z) at the bottom: the picture's right is +x
    const cam = new THREE.OrthographicCamera(-width / 2, width / 2, depth / 2, -depth / 2, 1, MAP.height + 60);
    cam.position.set(cx, MAP.height, cz);
    cam.up.set(0, 0, -1);
    cam.lookAt(cx, 0, cz);
    cam.updateMatrixWorld();
    const target = new THREE.WebGLRenderTarget(w, h, { colorSpace: THREE.SRGBColorSpace });
    const hidden = this.everyone().map((m) => [m.stand, m.shadow] as const);
    for (const [a, b] of hidden) a.visible = b.visible = false;
    const debugShown = this.debugLayer.visible;
    this.debugLayer.visible = false; // (nor the debug mode's views)
    const questShown = this.questLayer.visible;
    this.questLayer.visible = false; // (nor the quest's marker: the minimap has its own pin)
    try {
      this.renderer.setRenderTarget(target);
      this.renderer.render(this.scene, cam);
      const pixels = new Uint8Array(w * h * 4);
      this.renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d")!;
      const img = ctx.createImageData(w, h);
      // (the target's rows are bottom-up)
      for (let y = 0; y < h; y++) img.data.set(pixels.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
      ctx.putImageData(img, 0, 0);
      const v = new THREE.Vector3();
      return {
        url: canvas.toDataURL("image/jpeg", 0.85),
        width: w,
        height: h,
        toUv: (x, z) => {
          v.set(x, 0, z).project(cam);
          return [(v.x + 1) / 2, (1 - v.y) / 2];
        },
      };
    } finally {
      this.renderer.setRenderTarget(null);
      target.dispose();
      for (const [a, b] of hidden) a.visible = b.visible = true;
      this.debugLayer.visible = debugShown;
      this.questLayer.visible = questShown;
    }
  }

  /** Whether she can go to a place now (`jump` takes her there): canGo, every place but a minigame not registered yet. */
  canGoTo(id: string): boolean {
    return canGo(id);
  }

  // ------------------------------------------------------------------ a show's hold (shows.ts)

  /** Her costume now (a worn key), or null before she's in. */
  get playerKey(): string | null {
    return this.player?.key ?? null;
  }

  /** Back in a costume after a show (the session puts her clothes back as they were). */
  wear(key: string): Promise<boolean> {
    return this.metWith && key !== this.playerKey ? this.walkAs(key, this.metWith) : Promise.resolve(false);
  }

  /** No stride left over from walking (she's held). */
  standStill() {
    this.keys.clear();
    this.stick = { x: 0, y: 0 };
    if (this.player) this.player.wantSpeed = 0;
  }

  /** Her model hidden while she watches from a show's camera that hides her, and shown again. */
  setPlayerHidden(hidden: boolean) {
    if (this.player) this.player.stand.visible = this.player.shadow.visible = !hidden;
  }

  /** These members' walking copies hidden (none: all shown again), also any built while they're hidden. */
  hideMembers(cids: readonly number[]) {
    this.hiddenCids = new Set(cids);
    for (const n of this.npcs) {
      if (n.member) n.member.stand.visible = n.member.shadow.visible = !this.hiddenCids.has(n.data.cid);
    }
    for (const h of this.hosts) {
      if (h.member) h.member.stand.visible = h.member.shadow.visible = !this.hiddenCids.has(h.cast.cid);
    }
  }

  /**
   * The Buds' crowd on the road in from the gate (port plan item 14; the Unity walk's `CampusCrowd`): shown while her
   * toggle has it on (B, the HUD's pill, or a show's Crowd; off by default, shows too: the user, 2026-12-30, in place of
   * 2026-12-24's crowd for every show on a computer, the Unity walk's `CampusCrowd.Visible`). She walks through it
   * (the walk's ground is the venue's alone). Loaded the first time it shows (LiveVenue.enableParts), hidden after.
   */
  get crowdOn(): boolean {
    return this.crowdToggle;
  }

  setCrowd(on: boolean) {
    this.crowdToggle = on;
    this.applyCrowd();
  }

  private applyCrowd() {
    void this.venue?.enableParts({ crowd: this.crowdToggle });
  }

  /**
   * The venue's show parts (the moving lights, screens, effects, the timelines' props) switched on for a show, in the
   * venue already in (LiveVenue.enableParts; resolves when they're in), or off again: the walk's lighting alone.
   */
  setShowParts(on: boolean): Promise<void> {
    return this.venue?.enableParts({ dmx: on, screens: on, effects: on, timelineProps: on }) ?? Promise.resolve();
  }

  /** The campus as a stage for a show's performers (liveCast.ts): its renderer, scene and camera, at the scene's origin. */
  castHost(): CastHost {
    const r = this.renderer;
    return {
      renderer: r, parent: this.ground, scene: this.scene, loader: this.loader, camera: this.camera,
      frameCamera: () => {
        this.camera.updateMatrixWorld();
        return this.camera;
      },
      invalidate: () => {},
      warm: (root) => warmUp(r, root, this.camera, this.scene),
      gobos: () => this.venue?.gobos ?? null,
    };
  }

  /** The walk as it is: her place and facing, the follow camera's angle and distance, the camera's pose and lens. */
  saveWalk(): WalkSnapshot {
    const p = this.player;
    return {
      at: p ? p.position.clone() : null, yaw: p?.yaw ?? 0,
      camYaw: this.camYaw, camPitch: this.camPitch, camDistance: this.camDistance,
      camera: { position: this.camera.position.clone(), quaternion: this.camera.quaternion.clone(), fov: this.camera.fov },
    };
  }

  /** The walk put back as saved: the camera always, her place and the follow camera's angle where `place` says. */
  restoreWalk(s: WalkSnapshot, opts: { place: boolean }) {
    this.camera.position.copy(s.camera.position);
    this.camera.quaternion.copy(s.camera.quaternion);
    this.camera.up.set(0, 1, 0);
    this.camera.fov = s.camera.fov;
    this.camera.updateProjectionMatrix();
    if (!opts.place) return;
    if (s.at && this.player) this.player.placeAt(s.at, s.yaw);
    [this.camYaw, this.camPitch, this.camDistance] = [s.camYaw, s.camPitch, s.camDistance];
  }

  /** Where she stands (for the door names), or null before she's in. */
  get playerPosition(): THREE.Vector3 | null {
    return this.player?.position ?? null;
  }

  /** Where she is and which way the camera looks (for the minimap). */
  get playerPlace(): { x: number; z: number; yaw: number; camYaw: number } | null {
    const p = this.player;
    return p ? { x: p.position.x, z: p.position.z, yaw: p.yaw, camYaw: this.camYaw } : null;
  }

  // ------------------------------------------------------------------ input

  private down = (e: PointerEvent) => {
    // (a minigame's place has its own camera: drags and pinches don't turn the walk's under it)
    if (this.minigames.active) return;
    this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch.size === 2) {
      const [a, b] = [...this.pinch.values()];
      this.pinchFrom = Math.hypot(a.x - b.x, a.y - b.y) * this.camDistance;
      this.drag = null;
      return;
    }
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };

  private move = (e: PointerEvent) => {
    if (this.pinch.has(e.pointerId)) this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch.size === 2 && this.pinchFrom) {
      const [a, b] = [...this.pinch.values()];
      const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      if (this.freeCam) {
        // the free camera: spreading the fingers flies it along its view
        const last = this.pinchLast ?? d;
        this.flyAlong((d - last) * 0.05);
        this.pinchLast = d;
        return;
      }
      if (!this.followEnabled) {
        // a show's camera: spreading the fingers zooms its view in, a step every PINCH_STEP px
        const last = this.pinchLast ?? d;
        this.onViewInput?.(0, 0, (last - d) / PINCH_STEP);
        this.pinchLast = d;
        return;
      }
      this.camDistance = THREE.MathUtils.clamp(this.pinchFrom / d, FOLLOW.minDistance, FOLLOW.distance * 2);
      return;
    }
    if (!this.drag || e.pointerId !== this.drag.id) return;
    const w = this.renderer.domElement.clientWidth || 1;
    if (this.freeCam) {
      // the free camera turned as the follow camera is (right turns right, down looks down)
      this.freeCam.yaw -= ((e.clientX - this.drag.x) / w) * DRAG_TURN;
      this.freeCam.pitch = THREE.MathUtils.clamp(this.freeCam.pitch + ((e.clientY - this.drag.y) / w) * DRAG_TURN, -1.5, 1.5);
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
      return;
    }
    if (!this.followEnabled) {
      // a show's camera: its view turned (right turns right, down looks down), within its own limits
      const deg = THREE.MathUtils.radToDeg(DRAG_TURN);
      this.onViewInput?.(((e.clientX - this.drag.x) / w) * deg, ((e.clientY - this.drag.y) / w) * deg, 0);
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
      return;
    }
    this.camYaw -= ((e.clientX - this.drag.x) / w) * DRAG_TURN;
    this.camPitch = THREE.MathUtils.clamp(this.camPitch + ((e.clientY - this.drag.y) / w) * DRAG_TURN, FOLLOW.minPitch, FOLLOW.maxPitch);
    this.drag.x = e.clientX;
    this.drag.y = e.clientY;
  };

  private up = (e: PointerEvent) => {
    this.pinch.delete(e.pointerId);
    if (this.pinch.size < 2) this.pinchFrom = this.pinchLast = null;
    if (this.drag?.id === e.pointerId) this.drag = null;
  };

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    if (this.minigames.active) return;
    if (this.freeCam) return this.flyAlong(-e.deltaY * (e.deltaMode === 1 ? 0.3 : 0.01));
    // (a show's camera: a wheel notch, 100 px or 3 lines, a step of its zoom, down zooming out; a trackpad's small deltas
    // a share of one)
    if (!this.followEnabled) return this.onViewInput?.(0, 0, e.deltaMode === 1 ? e.deltaY / 3 : e.deltaY / 100);
    this.camDistance = THREE.MathUtils.clamp(this.camDistance * Math.exp(e.deltaY * 0.001), FOLLOW.minDistance, FOLLOW.distance * 2);
  };

  /** The free camera moved `m` metres along its view (the wheel, a pinch). */
  private flyAlong(m: number) {
    this.camera.position.addScaledVector(this.camera.getWorldDirection(new THREE.Vector3()), m);
  }

  private keyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (this.debugKeys?.(e) || this.walk.key(e)) e.preventDefault();
  };

  /** The walk's keys (when nothing's open over it): moving, and E. */
  private walkKey = (e: KeyLike): boolean => {
    if (this.moveKey(e)) return true;
    if (this.freeCam && FLY_KEYS.has(e.code)) {
      this.keys.add(e.code);
      return true;
    }
    if (e.code === "KeyE" && !e.repeat) return this.walk.interact();
    return this.hudKeys?.(e) ?? false;
  };
  /** A movement key held (the walk's, and a show's while she walks in its crowd). */
  moveKey(e: KeyLike): boolean {
    if (!MOVE_KEYS.has(e.code)) return false;
    this.keys.add(e.code);
    return true;
  }
  private keyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
    this.minigames.keys.release(e.code);
  };
  private blur = () => {
    this.keys.clear();
    this.minigames.keys.clear();
  };

  /** The push asked for, in the camera's frame (x right, y forward, length 0-1), and whether she runs. */
  private push(): { x: number; y: number; run: boolean } {
    const k = this.keys;
    const kx = (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0) - (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0);
    const ky = (k.has("KeyW") || k.has("ArrowUp") ? 1 : 0) - (k.has("KeyS") || k.has("ArrowDown") ? 1 : 0);
    if (kx || ky) {
      const l = Math.hypot(kx, ky);
      // keys run; Shift walks
      return { x: kx / l, y: ky / l, run: !(k.has("ShiftLeft") || k.has("ShiftRight")) };
    }
    const l = Math.hypot(this.stick.x, this.stick.y);
    return { x: this.stick.x, y: this.stick.y, run: l > WALK_PUSH };
  }

  // ------------------------------------------------------------------ frames

  private moveMember(m: CampusMember, dt: number) {
    const dist = m.step(dt);
    const g = this.walkable;
    if (!g || dist <= 0) return;
    const from = m.position;
    // (a place's keep-out boxes: no step into one from outside it)
    const keepOut = placeOf(this.place)?.keepOut;
    const fenced = !!keepOut && !keptOff(keepOut, from.x, from.z);
    // (on the campus the trees' trunks too, the story ground's and the reference's, which aren't in its floors, for her
    // alone: the members' routes (living.ts) don't know them and would leave one stuck at a trunk; #1038), and the lake
    // past her chest (#1058), as a wall, though from out there any step that's no deeper takes her
    const hers = m === this.player && this.place === CAMPUS_PLACE;
    const trunks = hers
      ? [this.story?.trunks ?? null, this.outdoor?.treeTrunks ?? null].filter((o): o is Occluder => o !== null) : [];
    // her step along her facing; against a wall, a hedge or a trunk, what's left of it along each of the two level axes,
    // so she slides along it instead of stopping dead
    const dx = Math.sin(m.yaw) * dist, dz = Math.cos(m.yaw) * dist;
    for (const [sx, sz] of [[dx, dz], [dx, 0], [0, dz]]) {
      const len = Math.hypot(sx, sz);
      if (len < 1e-4) continue;
      const dir = new THREE.Vector3(sx / len, 0, sz / len);
      let go = Math.min(len, g.clearance(from, dir, len));
      for (const t of trunks) go = Math.min(go, clearanceOf(t, from, dir, go));
      if (go < len * 0.5) continue;
      const x = from.x + dir.x * go, z = from.z + dir.z * go;
      if (fenced && keptOff(keepOut!, x, z)) continue; // (as against a wall)
      const y = g.floorAt(x, z, from.y);
      if (y === null) continue; // no floor there within a step: a drop or a wall's top
      if (hers && y < from.y && tooDeep(x, y, z)) continue;
      m.moveTo(x, y, z); // (a stair's step up or down eased in how she's drawn, and so in the camera)
      return;
    }
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const p = this.player;
    const perf = this.perf;
    perf.begin(now);
    this.renderer.info.reset();
    if (p && this.minigames.active) {
      perf.gap(); // (a minigame's place draws its own: its frames aren't the walk's)
      // a minigame's place instead of the walk: she stands where it puts her, it steps and draws itself (the campus held)
      this.living.hold();
      p.wantSpeed = 0;
      p.step(dt);
      this.minigames.update(dt);
      p.finish(dt);
      setToonTime(now / 1000);
      this.minigames.render();
      this.onTick?.();
      return;
    }
    if (p) {
      const push = this.push();
      const l = Math.min(1, Math.hypot(push.x, push.y));
      // (a show that lets her walk in its crowd holds the walk busy, but not her)
      const free = this.walk.isHeld("performing") || (this.walk.top === "walk" && !this.walk.busy);
      // (the free camera takes the push: she stands where she is)
      // (watching a chat, moving blends back at once, where you are)
      if (l > 0.05 && free && !this.held && this.talkCam.watching) this.endWatch(false);
      if (l > 0.05 && free && !this.held && !this.freeCam) {
        // the push turned into the camera's frame: forward is away from the camera, right is the screen's right (-x
        // when looking along +z)
        p.wantYaw = this.camYaw - Math.atan2(push.x, push.y);
        p.wantSpeed = push.run && p.runSpeed > 0 ? p.runSpeed : p.walkSpeed * Math.min(1, l / WALK_PUSH);
      } else p.wantSpeed = 0;
      this.moveMember(p, dt);
    }
    // the living campus and its clock: on the campus, on the walk, in talks and under the map (CampusBootstrap ticks it
    // there); under a list, in a show or in a room the members stand where they are
    const top = this.walk.top;
    if (this.walk.status === "ready" && this.place === CAMPUS_PLACE && (top === "walk" || top === "talk" || top === "map")) this.living.tick(dt);
    else this.living.hold();
    if (this.schedule.slot !== this.lastSlot) {
      if (this.walk.status === "ready") campusLog(`the day: ${this.schedule.label}`);
      this.lastSlot = this.schedule.slot;
    }
    // the link's place, once the walk is free (`CampusBootstrap.GoToStartAt`: tried once)
    if (this.startAt && this.walk.status === "ready" && !this.walk.busy) {
      const id = this.startAt;
      this.startAt = null;
      this.jump(id);
    }
    this.npcCheck -= dt;
    if (this.npcCheck <= 0) {
      this.npcCheck = 0.5;
      this.keepNpcs();
      this.keepHosts();
    }
    // the hosts stand; the one you talk to turns to you, then back to where she faces
    for (const h of this.hosts) {
      const m = h.member;
      if (!m) continue;
      m.wantSpeed = 0;
      m.wantYaw = h === this.talking && p ? Math.atan2(p.position.x - m.position.x, p.position.z - m.position.z) : h.yaw;
    }
    for (const n of this.npcs) {
      const m = n.member;
      if (!m) continue;
      // (where she heads, and how fast, is the living campus's: living.ts)
      // her cloth and rig thinned out with distance (member.ts lodLevel)
      if (p) m.setLod(lodLevel(m.lodLevel, m.position.distanceTo(p.position), this.lowMemory));
    }
    for (const m of this.members) this.moveMember(m, dt);
    // (a quest scene's cast play their motions where it stands them: no steps of their own)
    for (const m of this.sceneCast) m.step(dt);
    if (this.stream && p && !this.walk.busy) this.stepStream(p, dt);
    else if (this.place === CAMPUS_PLACE && p && !this.walk.busy) this.stepOutdoorDoors(p, dt);
    if (this.exits && p && !this.walk.busy) this.stepExits(p);
    perf.mark("walk");
    this.staging.update(dt);
    for (const m of this.everyone()) m.finish(dt);
    this.staging.afterMembers(dt);
    perf.mark("members");
    setToonTime(now / 1000);
    // (a show took the camera meanwhile: its view, not the free camera's)
    if (this.freeCam && !this.followEnabled) this.setFreeCam(false);
    if (this.freeCam) this.flyCamera(dt);
    else if (this.followEnabled) {
      // (not while the story's cameras hold a talk: the blend back starts from where the follow camera puts it)
      if (!this.talkCam.holds && !this.questScene?.holds) {
        this.placeCamera(dt);
        // (seamless: the camera's followed her in through a campus door: she's in the room, the campus freed)
        if (this.outdoorDoors && p && !this.walk.busy) {
          const door = this.outdoorDoors.entered(p.position, this.camera.position);
          if (door && this.walkIn(door)) this.placeCamera(0);
        }
      }
      // (watching a chat: a list, the map, a place loading or leaving the campus blends back)
      if (this.talkCam.watching && (this.walk.top !== "walk" || this.walk.busy || this.place !== CAMPUS_PLACE)) this.endWatch(true);
      // (a quest's scene through the story's cameras, or the blend back from it)
      if (this.questScene?.active) {
        this.questScene.aspect = this.camera.aspect;
        const pose = this.cameraPose();
        this.questScene.frame(dt, pose);
        this.setCameraPose(pose);
        if (!this.questScene.active) this.finishQuestScene();
      }
      // (a talk through the story's cameras, or the blend back from one, over the follow camera)
      if (this.talkCam.active) {
        const pose = this.cameraPose();
        this.talkCam.frame(dt, pose);
        this.setCameraPose(pose);
        // (a watched chat over: behind you, facing where it was)
        if (this.talkCam.followYaw !== null) {
          this.camYaw = yawFromUnity(this.talkCam.followYaw);
          this.talkCam.followYaw = null;
          if (!this.talkCam.watching) this.watchedChat = null;
        }
      }
    }
    // (a show took the camera, or the minigame's: the talk's camera let go)
    if (!this.followEnabled && this.talkCam.active) {
      this.talkCam.stop();
      this.watchedChat = null;
    }
    this.onFrame?.(dt);
    this.camera.updateMatrixWorld();
    this.daylight?.frame(now / 1000, this.camera);
    this.staging.draw(this.camera);
    if (this.venue) {
      // (the hour's light, or the game's night once a show holds the walk, before the venue's lighting reads it; the story
      // ground for the hour and month, or stage 38 as it was for a show)
      this.applyDaylight();
      this.keepOutdoor();
      this.keepStoryGround();
      this.keepFirstLook(now);
      this.outdoor?.update(this.camera, this.place === CAMPUS_PLACE);
      this.keepFieldStage();
      // (a show's time while one plays: its lighting, moving lights, screens and crowd; else the walk's house lights,
      // held by day)
      const t = this.showTime ?? CAMPUS_LIGHT.at;
      this.venue.update(t, { playing: true, rate: 1, dt, camera: this.camera });
      // the crowd, once it's on: a show's on its clock; on the walk, the house lights' stretch before the show looped
      // (CROWD_LOOP_S from the walk's time), so it moves, as it waits for the show
      this.venue.updateCrowd(this.showTime ?? CAMPUS_LIGHT.at + ((now / 1000) % CROWD_LOOP_S), this.camera);
    }
    // (a game room's venue, still, as the character viewer runs it)
    if (!this.venue && this.still) this.still.update(0, { playing: false, rate: 1, dt, camera: this.camera });
    this.debugFrame?.(dt);
    perf.mark("venue");
    // (the first load, or one that failed: its background alone till she's in and the camera's behind her; the place
    // would be seen from where the camera starts, the stage's middle: inside stage 38's hall on the campus)
    if (this.walk.status !== "ready") this.renderer.render(this.loadingScene, this.camera);
    else this.draw(now / 1000);
    perf.mark("draw");
    perf.end(now);
    this.onTick?.();
  };

  // ------------------------------------------------------------------ debug mode

  get freeCamOn(): boolean {
    return this.freeCam !== null;
  }

  /**
   * The debug mode's free camera on or off: it flies from where the camera is (the push moves it, E or Space and Q up and
   * down, a drag turns it, the wheel or a pinch moves it along its view) and she stands where she is; off, the follow
   * camera's back behind her. Not in a minigame or while a show has the camera.
   */
  setFreeCam(on: boolean): boolean {
    if (!on) {
      if (this.freeCam) campusLog("free camera off");
      this.freeCam = null;
      return true;
    }
    if (this.minigames.active || !this.followEnabled) return false;
    const d = this.camera.getWorldDirection(new THREE.Vector3());
    this.freeCam = { yaw: Math.atan2(d.x, d.z), pitch: -Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)) };
    this.keys.clear();
    campusLog("free camera on");
    return true;
  }

  private flyCamera(dt: number) {
    const f = this.freeCam!;
    const push = this.push();
    const k = this.keys;
    const look = new THREE.Vector3(Math.sin(f.yaw) * Math.cos(f.pitch), -Math.sin(f.pitch), Math.cos(f.yaw) * Math.cos(f.pitch));
    const right = new THREE.Vector3(-Math.cos(f.yaw), 0, Math.sin(f.yaw));
    const up = (k.has("KeyE") || k.has("Space") ? 1 : 0) - (k.has("KeyQ") ? 1 : 0);
    const keyed = push.x !== 0 || push.y !== 0 ? push.run : !(k.has("ShiftLeft") || k.has("ShiftRight"));
    const speed = keyed ? FLY.fast : FLY.slow;
    this.camera.position
      .addScaledVector(look, push.y * speed * dt)
      .addScaledVector(right, push.x * speed * dt)
      .addScaledVector(THREE.Object3D.DEFAULT_UP, up * speed * dt);
    this.camera.up.set(0, 1, 0);
    if (this.camera.fov !== WALK_FOV) {
      this.camera.fov = WALK_FOV;
      this.camera.updateProjectionMatrix();
    }
    this.camera.lookAt(this.camera.position.clone().add(look));
  }

  /** Put her where the free camera's middle meets a floor (debug mode); false where it meets none within reach. */
  teleportToView(): boolean {
    const p = this.player, g = this.walkable;
    if (!p || !g || !this.freeCam || this.walk.busy) return false;
    const hit = g.hit(this.camera.position, this.camera.getWorldDirection(new THREE.Vector3()), 400);
    // (open floor near what it meets: a wall's face or a tree's crown has none, and isn't somewhere to stand)
    const spot = hit && g.openSpotNear(hit.x, hit.z, hit.y + 0.1, 3);
    if (!spot) return false;
    p.placeAt(spot, p.yaw); // (her cloth starts again there, not dragged across)
    campusLog(`teleported to ${spot.x.toFixed(1)}, ${spot.y.toFixed(1)}, ${spot.z.toFixed(1)}`);
    return true;
  }

  /** The walk's floor (debug mode's collision view). */
  get walkableGround(): Ground | null {
    return this.walkable;
  }

  /** Where she faces and the camera looks (rad), and how far behind her it is (the debug overlay). */
  get view(): { yaw: number; camYaw: number; camPitch: number; camDistance: number } {
    return { yaw: this.player?.yaw ?? 0, camYaw: this.camYaw, camPitch: this.camPitch, camDistance: this.camDistance };
  }

  /** Who's drawn, and their LOD (member.ts lodLevel), for the debug overlay. */
  memberLods(): { cid: number; lod: number }[] {
    return this.members.map((m) => ({ cid: m.cid, lod: m.lodLevel }));
  }

  /**
   * The counters for the diagnostics panel, its report and the crash guard (debug/): the frame's draws, what's loaded,
   * where she is. `textures`: also estimate the scene's texture memory (a walk through the scene: not every frame).
   */
  diagnostics(textures = false): CampusDiagnostics {
    const info = this.renderer.info;
    const canvas = this.renderer.domElement;
    let textureMB: number | null = null;
    if (textures) {
      const seen = new Set<THREE.Texture>();
      this.scene.traverse((o) => {
        for (const m of objectMaterials(o)) for (const t of materialTextures(m)) seen.add(t);
      });
      textureMB = Math.round(texturesBytes(seen) / 1e5) / 10;
    }
    const built = this.npcs.filter((n) => n.member).length;
    return {
      place: this.place,
      scene: this.roomScene,
      status: this.walk.status,
      top: this.walk.top,
      busy: this.walk.busy,
      lowMemory: this.lowMemory,
      members: { drawn: this.everyone().length, met: this.npcs.length, built, building: this.builds, failed: this.npcs.filter((n) => n.failed).length },
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      textureMB,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      programs: info.programs?.length ?? 0,
      canvas: { width: canvas.width, height: canvas.height, pixelRatio: Math.round(this.renderer.getPixelRatio() * 100) / 100 },
      venueBatched: this.venue?.batched ?? null,
      venueHidden: this.venue?.hidden ?? null,
      groundTriangles: this.walkable?.triangleCount ?? 0,
      pathsReady: this.paths?.isReady ?? false,
      day: { slot: this.schedule.slot, time: this.schedule.displayTime, rate: this.schedule.rate, pinned: this.schedule.pinned, paused: this.schedule.paused },
      freeCam: this.freeCam !== null,
    };
  }

  /** Whether the place she's in stops a camera only with what's drawn towards it (camerasSideOnly, kept by place). */
  private get camerasSide(): boolean {
    if (this.cameraRule.place !== this.place) this.cameraRule = { place: this.place, sides: camerasSideOnly(placeOf(this.place)) };
    return this.cameraRule.sides;
  }
  private cameraRule = { place: "", sides: false };
  private doorRay = new THREE.Ray();
  private doorAt = new THREE.Vector3();
  /** The room's doors as the cameras meet them (findDoors; none on the campus or before the manifest's in). */
  private cameraDoors: (RoomDoor & { box: THREE.Box3; cos: number; sin: number; member: boolean })[] = [];
  private doorFrom = new THREE.Vector3();
  private doorTo = new THREE.Vector3();

  /** Where a camera's line from `from` to `to` first meets one of the room's camera doors (m from `from`), or null. */
  private roomDoor(from: THREE.Vector3, to: THREE.Vector3): number | null {
    let first: number | null = null;
    const meet = (d: RoomDoor & { box: THREE.Box3; cos: number; sin: number }) => {
      const hit = entersBox(d.box, toDoorFrame(d, from, this.doorFrom), toDoorFrame(d, to, this.doorTo), this.doorRay, this.doorAt);
      if (hit !== null && (first === null || hit < first)) first = hit;
    };
    for (const d of this.cameraDoors) {
      if (d.member && this.stream?.anyOpen) continue; // (seamless: her room's door stands open onto the corridor)
      meet(d);
    }
    // (seamless, on the campus: its open doors into the buildings too, while she's out before them, outdoorDoors.ts)
    if (this.outdoorDoors && this.place === CAMPUS_PLACE) for (const d of this.outdoorDoors.cameraDoors(from)) meet(d);
    return first;
  }

  /** The camera behind her (camYaw, camPitch), pulled in where something stands between it and her. */
  private placeCamera(dt: number) {
    const p = this.player;
    if (!p) return;
    const target = p.position.clone();
    target.y += p.headHeight() - 0.1;
    const back = new THREE.Vector3(
      -Math.sin(this.camYaw) * Math.cos(this.camPitch),
      Math.sin(this.camPitch),
      -Math.cos(this.camYaw) * Math.cos(this.camPitch),
    );
    let d = this.camDistance;
    const eye = target.clone().addScaledVector(back, d);
    // (in rooms only what's drawn towards the camera stops it: a room's wall behind her, seen from inside, lets it through;
    // in a room its doors too: past one the camera would stand outside the room)
    let hit = this.walkable?.sightline(target, eye, this.camerasSide) ?? null;
    // (seamless: into another room of the building only through an open doorway, never through a wall: that room is
    // drawn only through its doorways; there every surface stops it)
    if (this.stream && !this.stream.cameraMay(target, target.clone().addScaledVector(back, hit === null ? d : Math.max(0, hit - 0.15)))) {
      hit = this.walkable?.sightline(target, eye, false) ?? hit;
    }
    const door = this.roomDoor(target, eye);
    if (door !== null && (hit == null || door < hit)) hit = door;
    if (hit != null) d = Math.max(FOLLOW.minDistance * 0.5, hit - 0.15);
    d = this.inFrontOfLeaves(target, back, d, dt);
    this.camera.position.copy(target).addScaledVector(back, d);
    this.stream?.clearLeaves(target, this.camera.position); // (seamless: an open leaf between her and the camera)
    // (its own up and lens, which a show's camera may have tilted or zoomed)
    this.camera.up.set(0, 1, 0);
    if (this.camera.fov !== WALK_FOV) {
      this.camera.fov = WALK_FOV;
      this.camera.updateProjectionMatrix();
    }
    this.camera.lookAt(target);
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.perf.dispose();
    this.resizeObserver.disconnect();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("pointerdown", this.down);
    window.removeEventListener("pointermove", this.move);
    window.removeEventListener("pointerup", this.up);
    window.removeEventListener("pointercancel", this.up);
    canvas.removeEventListener("wheel", this.wheel);
    window.removeEventListener("keydown", this.keyDown);
    window.removeEventListener("keyup", this.keyUp);
    window.removeEventListener("blur", this.blur);
    this.minigames.leave();
    // (a quest's scene and its cast first: everyone below is who's left)
    this.onSceneDropped = undefined;
    this.dropQuestScene();
    this.staging.dispose();
    this.talkCam.stop();
    this.storyDof?.dispose();
    this.dofTarget?.dispose();
    this.walk.onChange = this.walk.onLeaveWalk = undefined;
    for (const m of this.everyone()) m.dispose();
    this.members = [];
    this.player = null;
    this.unloadPlace();
    this.setting.dispose();
    this.kit.dispose();
    this.ktx2.dispose();
    this.renderer.dispose();
    canvas.remove();
  }
}

/** Whether `o` is `parent` or under it. */
function isWithin(o: THREE.Object3D, parent: THREE.Object3D): boolean {
  for (let n: THREE.Object3D | null = o; n; n = n.parent) if (n === parent) return true;
  return false;
}

/** CampusStage.diagnostics(): the diagnostics panel's counters, in its report and the crash guard's heartbeat. */
export interface CampusDiagnostics {
  place: string;
  scene: string | null;
  status: CampusStatus;
  /** The walk's layer with the keys (walkState.ts), and whether something holds it busy. */
  top: string;
  busy: boolean;
  /** A touch screen: members built nearer, textures capped (keepMembers.ts, TEXTURE_CAP_PX). */
  lowMemory: boolean;
  /** Members drawn (her too), met, built, being built and given up on. */
  members: { drawn: number; met: number; built: number; building: number; failed: number };
  geometries: number;
  textures: number;
  /** The scene's textures' estimated GPU memory (MB), when asked for (perfInfo.texturesBytes). */
  textureMB: number | null;
  drawCalls: number;
  triangles: number;
  /** Shader programs compiled. */
  programs: number;
  canvas: { width: number; height: number; pixelRatio: number };
  venueBatched: { batched: number; batches: number } | null;
  venueHidden: Record<string, number> | null;
  groundTriangles: number;
  pathsReady: boolean;
  day: { slot: string; time: string; rate: number; pinned: string | null; paused: boolean };
  freeCam: boolean;
}
