import { cidOf, costumeCode, costumeFromCode, faceOf, letterOf, outfitOf, rigKey } from "../live/wardrobe";
import { FLOOR_LIMITS, LEVEL_FLOOR, type Angle, type CameraView, type Floor, type Place, type Shot } from "./characterStage";
import { DEFAULT_BACKGROUND, TRANSPARENT_BACKGROUND } from "./cast";
import { OWN_BACKGROUND } from "./ownPicture";
import { encodePose, parsePose, type Pose } from "./poseEdit";
import { DEFAULT_LIGHT, LIGHTS, type LightId } from "./lightPresets";

/**
 * The character viewer's links: characters.html?c=331d1&m=00_30030&x=laugh&t=1.25&p=1&cam=…
 *  c    the costume, as the choreo viewer's `cast` codes it (wardrobe.costumeCode), with "+" and another costume's
 *       code when she wears its head and hair
 *  who  without c: a member (her `cast` letter, as `by`), in the outfit the viewer gives her (her latest live's);
 *       the front page's Members row links this way, and the address bar then carries c
 *  m    the story motion, its name without `mot_` (00_30030 for mot_00_30030); i=0 starts it in its loop (a
 *       signature pose whose @a is a whole scene); or
 *  live, song, by   a recorded performance: the live's folder, the song's (or chapter's) place in its setlist from 0,
 *       and the performer's letter (as `cast` writes her: a Kozue … m Aoi); live and song without by: the chosen
 *       member doesn't dance it, others do (their `w`'s @ parts)
 *  x    the expression (its key without `expression_`); b=0 turns the blink off
 *  bg   the story background behind her (its number, 119 for story_bg_image_119), none, own (a picture of the
 *       viewer's own, kept in her browser: ownPicture.ts) or transparent (no background); without it the default
 *  room a With×MEETS room or a concert stage around the members instead of a picture (its scene's number, 03 for 部室,
 *       26 for 八重咲ステージ), a story set (its prop id without ppadv, 139_courtyard; room.ts), or `live`: the live's own
 *       stage behind a performance (the picture while none plays)
 *  fl   the floor's height (m), tilt forward and tilt to the side (degrees), to sit on the background's floor; level
 *       without it
 *  t    the motion clock (s); p=1 paused there
 *  s    the speed; r=0 plays the motion once
 *  v, a a shot (full, upper, face, or all: everyone on the stage) and an angle (front, left, right, side, back, above, below), refitted to the
 *       screen that opens the link; or, once the view was moved by hand,
 *  cam  the view: target x,y,z, camera x,y,z, vertical field of view
 *  at   where she stands: x, z (m) and facing (degrees), and how high she's lifted (m) when she is
 *  fan=1  the fan cam (the game's idol camera on her) instead of a shot or view
 *  po   her joints bent by hand (Edit pose): each bent joint's code and rotation in degrees, joined by _
 *       (hd10,0,-5_la0,0,45; poseEdit.ts); unbent without it
 *  li   the light (story, side, back, concert or room: lightPresets.ts); unshaded without it
 *  lc   a performance's own camera instead of a shot or view: stream (the broadcast's switcher) or song (the song's camera)
 *  w    another member on the stage, one w each in the order they stand in the bar of faces: c~m~x~at~flags~t~po, her
 *       costume, story motion, expression and place as above (empty where she has none), flags "i" for i=0 and "b"
 *       for b=0, her own motion clock (s) where p=1 (each member's runs on its own), and her bent joints; the
 *       parameters above are the chosen member's. Her m is @ and a performer's letter where she dances that part of
 *       the link's live and song
 *  si   where the chosen member comes in that order (0 first; without it, first)
 *  lk=1 places locked (drags, keys and handles don't move anyone)
 * The address bar keeps c, m, i, live, song, by, x, bg, room, fl, po, li, w and si as they change; Copy link adds the rest. The whole
 * link is also what the page keeps in the browser to come back to, and what a saved scene is (scenes.ts).
 */
/** Another member on the stage (`w`): what the page keeps of her while she isn't the one chosen. */
export interface OtherMember {
  worn: string;
  motion: { id: string; intro: boolean } | null;
  expression: string | null;
  blink: boolean;
  place: Place;
  /** Her motion clock (s), written with a paused one (`t`): null to start her motion from the beginning. */
  time: number | null;
  /** The part she dances in the link's live and song (a performer's character id), if she dances. */
  by: number | null;
  /** Her joints bent by hand. */
  pose: Pose;
}

export interface LinkState {
  worn: string | null;
  /** `who`: the member to open on when the link names no outfit (only read; a link written carries `c`). */
  member?: number | null;
  /** The motion's name (`mot_00_30030`). */
  motion: { id: string; intro: boolean } | null;
  /** A recorded performance instead of a story motion (the chosen member's part). */
  performance: { live: string; song: number; by: number } | null;
  /** The live and song on the stage, which the chosen member may not dance (others do: OtherMember.by). */
  live: { live: string; song: number } | null;
  /** Places locked: drags, keys and the handles don't move anyone. */
  locked: boolean;
  place: Place | null;
  fanCam: boolean;
  /** The stream's or the song's own camera as the view, while a performance plays (liveSetting.ts). */
  liveCam?: "stream" | "song" | null;
  expression: string | null;
  /** The story background (`story_bg_image_015`), or null for none. */
  background: string | null;
  /** A With×MEETS room (`03`), a concert stage or a story set, or `live` (the live's stage), which stands in for the background while it's on. */
  room: string | null;
  floor: Floor;
  blink: boolean;
  time: number | null;
  paused: boolean;
  speed: number;
  repeat: boolean;
  /** A shot and angle (fitted to whoever opens the link), else the exact view. */
  shot: { shot: Shot; angle: Angle | null } | null;
  view: CameraView | null;
  /** The other members on the stage, in order, and where the chosen one comes among them. */
  others: OtherMember[];
  selIndex: number;
  /** The chosen member's joints bent by hand. */
  pose: Pose;
  light: LightId;
}

export function parseLink(params: URLSearchParams): LinkState {
  const motion = parseMotion(params.get("m"));
  const num = (k: string) => {
    const v = params.get(k);
    return v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
  };
  const cam = (params.get("cam") ?? "").split(",").map(Number);
  const live = /^[\w-]+$/.test(params.get("live") ?? "") && /^\d+$/.test(params.get("song") ?? "")
    ? { live: params.get("live")!, song: Number(params.get("song")) }
    : null;
  const performance = live && /^[a-z]$/.test(params.get("by") ?? "") && cidOf(params.get("by")!) !== undefined
    ? { ...live, by: cidOf(params.get("by")!) }
    : null;
  // (a part without a live in the link is no part)
  const others = params.getAll("w").map(parseOther).filter((o): o is OtherMember => !!o).map((o) => (live ? o : { ...o, by: null }));
  const si = Number(params.get("si"));
  return {
    worn: parseWorn(params.get("c")),
    member: /^[a-z]$/.test(params.get("who") ?? "") ? cidOf(params.get("who")!) ?? null : null,
    motion: motion ? { id: motion, intro: params.get("i") !== "0" } : null,
    performance,
    live: live && (performance || others.some((o) => o.by !== null)) ? live : null,
    locked: params.get("lk") === "1",
    fanCam: params.get("fan") === "1",
    liveCam: params.get("lc") === "stream" || params.get("lc") === "song" ? params.get("lc") as "stream" | "song" : null,
    place: parsePlace(params.get("at")),
    expression: params.get("x") ? `expression_${params.get("x")}` : null,
    background: parseBackground(params.get("bg")),
    room: /^(\d\d|\d{3}_[a-z0-9_]+|live)$/.test(params.get("room") ?? "") ? params.get("room") : null,
    floor: parseFloor(params.get("fl")),
    blink: params.get("b") !== "0",
    time: num("t"),
    paused: params.get("p") === "1",
    speed: Math.min(2, Math.max(0.25, num("s") ?? 1)),
    repeat: params.get("r") !== "0",
    shot: SHOTS.includes(params.get("v") as Shot)
      ? { shot: params.get("v") as Shot, angle: ANGLES.includes(params.get("a") as Angle) ? params.get("a") as Angle : null }
      : null,
    view: cam.length === 7 && cam.every(Number.isFinite)
      ? { target: [cam[0], cam[1], cam[2]], position: [cam[3], cam[4], cam[5]], fov: Math.min(120, Math.max(1, cam[6])) }
      : null,
    others,
    selIndex: Number.isInteger(si) && si > 0 ? Math.min(si, others.length) : 0,
    pose: parsePose(params.get("po")),
    light: LIGHTS.find((l) => l.id === params.get("li"))?.id ?? DEFAULT_LIGHT,
  };
}

/** A costume code (`c`), with "+" and another costume's when she wears its head and hair. */
function parseWorn(code: string | null): string | null {
  // a query string's "+" reads back as a space
  const [outfitCode, headCode] = (code ?? "").split(/[+ ]/);
  const outfit = outfitCode ? costumeFromCode(outfitCode) : null;
  const head = headCode ? costumeFromCode(headCode) : null;
  return outfit ? rigKey(outfit, head ?? undefined) : null;
}

function parseFloor(v: string | null): Floor {
  const [height, pitch, roll] = (v ?? "").split(",").map(Number);
  if (![height, pitch, roll].every(Number.isFinite)) return { ...LEVEL_FLOOR };
  const clamp = (x: number, lim: number) => Math.min(lim, Math.max(-lim, x));
  return { height: clamp(height, FLOOR_LIMITS.height), pitch: clamp(pitch, FLOOR_LIMITS.tilt), roll: clamp(roll, FLOOR_LIMITS.tilt) };
}

function parseMotion(m: string | null): string | null {
  return !m ? null : /^\d\d_\d+$/.test(m) ? `mot_${m}` : /^\d+$/.test(m) ? `mot_00_${m}` : null;
}

function parsePlace(v: string | null): Place | null {
  const at = (v ?? "").split(",").map(Number);
  return (at.length === 3 || at.length === 4) && at.every(Number.isFinite) ? { x: at[0], z: at[1], yaw: at[2], y: at[3] ?? 0 } : null;
}

/** One `w`: c~m~x~at~flags~t~po. */
function parseOther(v: string): OtherMember | null {
  const [c, m, x, at, flags = "", t, po] = v.split("~");
  const worn = parseWorn(c);
  if (!worn) return null;
  const by = /^@[a-z]$/.test(m ?? "") ? cidOf(m!.slice(1)) ?? null : null;
  const motion = parseMotion(m ?? null);
  return {
    worn,
    by,
    motion: motion ? { id: motion, intro: !flags.includes("i") } : null,
    expression: x ? `expression_${x}` : null,
    blink: !flags.includes("b"),
    place: parsePlace(at ?? null) ?? { x: 0, z: 0, yaw: 0, y: 0 },
    time: t && Number.isFinite(Number(t)) ? Math.max(0, Number(t)) : null,
    pose: parsePose(po),
  };
}

function wornCode(worn: string): string {
  const head = faceOf(worn) !== outfitOf(worn) ? faceOf(worn) : null;
  return costumeCode(outfitOf(worn)) + (head ? `+${costumeCode(head)}` : "");
}

function placeCode(p: Place): string {
  return [p.x, p.z, p.yaw, ...(p.y ? [p.y] : [])].map((v) => round(v, 2)).join(",");
}

const round = (v: number, d = 3) => String(Number(v.toFixed(d)));
const SHOTS: Shot[] = ["full", "upper", "face", "all"];
const ANGLES: Angle[] = ["front", "left", "right", "side", "back", "above", "below"];

function parseBackground(v: string | null): string | null {
  if (v === "none") return null;
  if (v === OWN_BACKGROUND || v === TRANSPARENT_BACKGROUND) return v;
  return v && /^\d{1,3}$/.test(v) ? `story_bg_image_${v.padStart(3, "0")}` : DEFAULT_BACKGROUND;
}

/** The link for a state: everything set, or (`full` false) just what the address bar keeps. */
export function buildLink(s: LinkState, full: boolean): string {
  const url = new URL(window.location.href);
  url.hash = "";
  url.search = "";
  const q: [string, string][] = [];
  if (s.worn) q.push(["c", wornCode(s.worn)]);
  if (s.performance) {
    q.push(["live", s.performance.live], ["song", String(s.performance.song)], ["by", letterOf(s.performance.by) ?? "a"]);
  } else {
    // others dance the live, she doesn't
    if (s.live && s.others.some((o) => o.by !== null)) q.push(["live", s.live.live], ["song", String(s.live.song)]);
    if (s.motion) {
      q.push(["m", s.motion.id.replace(/^mot_/, "")]);
      if (!s.motion.intro) q.push(["i", "0"]);
    }
  }
  if (s.expression) q.push(["x", s.expression.replace(/^expression_/, "")]);
  if (s.background !== DEFAULT_BACKGROUND) q.push(["bg", s.background?.replace("story_bg_image_", "") ?? "none"]);
  if (s.room) q.push(["room", s.room]);
  const pose = encodePose(s.pose);
  if (pose) q.push(["po", pose]);
  if (s.light !== DEFAULT_LIGHT) q.push(["li", s.light]);
  if (s.floor.height || s.floor.pitch || s.floor.roll) q.push(["fl", [s.floor.height, s.floor.pitch, s.floor.roll].map((v) => round(v, 2)).join(",")]);
  for (const o of s.others) {
    // a part in the live: written as @ and the performer's letter (her clock is the song's)
    const part = o.by !== null && (s.performance || s.live) ? letterOf(o.by) : undefined;
    const flags = (!part && o.motion && !o.motion.intro ? "i" : "") + (o.blink ? "" : "b");
    const fields = [wornCode(o.worn), part ? `@${part}` : (o.motion?.id.replace(/^mot_/, "") ?? ""), o.expression?.replace(/^expression_/, "") ?? "", placeCode(o.place), flags,
      full && s.paused && o.time !== null && !part ? round(o.time, 2) : "", encodePose(o.pose)];
    while (fields.length > 1 && !fields[fields.length - 1]) fields.pop();
    q.push(["w", fields.join("~")]);
  }
  if (s.others.length && s.selIndex > 0) q.push(["si", String(s.selIndex)]);
  if (s.locked) q.push(["lk", "1"]);
  if (full) {
    if (!s.blink) q.push(["b", "0"]);
    if (s.paused && s.time !== null) q.push(["t", round(s.time, 2)], ["p", "1"]);
    if (s.speed !== 1) q.push(["s", String(s.speed)]);
    if (!s.repeat) q.push(["r", "0"]);
    if (s.place && (s.place.x || s.place.z || s.place.yaw || s.place.y)) q.push(["at", placeCode(s.place)]);
    if (s.fanCam) q.push(["fan", "1"]);
    else if (s.liveCam) q.push(["lc", s.liveCam]);
    else if (s.shot) {
      q.push(["v", s.shot.shot]);
      if (s.shot.angle) q.push(["a", s.shot.angle]);
    } else if (s.view) q.push(["cam", [...s.view.target, ...s.view.position, s.view.fov].map((v) => round(v)).join(",")]);
  }
  // written by hand: URLSearchParams would escape the "+" and the commas (encodeURIComponent leaves "~" as it is)
  url.search = q.length ? `?${q.map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%2B/gi, "+").replace(/%2C/gi, ",")}`).join("&")}` : "";
  return url.toString();
}
