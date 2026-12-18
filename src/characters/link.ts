import { cidOf, costumeCode, costumeFromCode, faceOf, letterOf, outfitOf, rigKey } from "../live/wardrobe";
import type { Angle, CameraView, Place, Shot } from "./characterStage";
import { DEFAULT_BACKGROUND } from "./cast";

/**
 * The character viewer's links: characters.html?c=331d1&m=00_30030&x=laugh&t=1.25&p=1&cam=…
 *  c    the costume, as the choreo viewer's `cast` codes it (wardrobe.costumeCode), with "+" and another costume's
 *       code when she wears its head and hair
 *  who  without c: a member (her `cast` letter, as `by`), in the outfit the viewer gives her (her latest live's);
 *       the front page's Members row links this way, and the address bar then carries c
 *  m    the story motion, its name without `mot_` (00_30030 for mot_00_30030); i=0 starts it in its loop (a
 *       signature pose whose @a is a whole scene); or
 *  live, song, by   a recorded performance: the live's folder, the song's (or chapter's) place in its setlist from 0,
 *       and the performer's letter (as `cast` writes her: a Kozue … m Aoi)
 *  x    the expression (its key without `expression_`); b=0 turns the blink off
 *  bg   the story background behind her (its number, 119 for story_bg_image_119), or none; without it the default
 *  t    the motion clock (s); p=1 paused there
 *  s    the speed; r=0 plays the motion once
 *  v, a a shot (full, upper, face) and an angle (front, left, right, side, back, above, below), refitted to the
 *       screen that opens the link; or, once the view was moved by hand,
 *  cam  the view: target x,y,z, camera x,y,z, vertical field of view
 *  at   where she stands: x, z (m) and facing (degrees), and how high she's lifted (m) when she is
 *  fan=1  the fan cam (the game's idol camera on her) instead of a shot or view
 * The address bar keeps c, m, i, live, song, by, x and bg as they change; Copy link adds the rest.
 */
export interface LinkState {
  worn: string | null;
  /** `who`: the member to open on when the link names no outfit (only read; a link written carries `c`). */
  member?: number | null;
  /** The motion's name (`mot_00_30030`). */
  motion: { id: string; intro: boolean } | null;
  /** A recorded performance instead of a story motion. */
  performance: { live: string; song: number; by: number } | null;
  place: Place | null;
  fanCam: boolean;
  expression: string | null;
  /** The story background (`story_bg_image_015`), or null for none. */
  background: string | null;
  blink: boolean;
  time: number | null;
  paused: boolean;
  speed: number;
  repeat: boolean;
  /** A shot and angle (fitted to whoever opens the link), else the exact view. */
  shot: { shot: Shot; angle: Angle | null } | null;
  view: CameraView | null;
}

export function parseLink(params: URLSearchParams): LinkState {
  // a query string's "+" reads back as a space
  const [outfitCode, headCode] = (params.get("c") ?? "").split(/[+ ]/);
  const outfit = outfitCode ? costumeFromCode(outfitCode) : null;
  const head = headCode ? costumeFromCode(headCode) : null;
  const m = params.get("m") ?? "";
  const motion = /^\d\d_\d+$/.test(m) ? `mot_${m}` : /^\d+$/.test(m) ? `mot_00_${m}` : null;
  const num = (k: string) => {
    const v = params.get(k);
    return v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
  };
  const cam = (params.get("cam") ?? "").split(",").map(Number);
  const at = (params.get("at") ?? "").split(",").map(Number);
  return {
    worn: outfit ? rigKey(outfit, head ?? undefined) : null,
    member: /^[a-z]$/.test(params.get("who") ?? "") ? cidOf(params.get("who")!) ?? null : null,
    motion: motion ? { id: motion, intro: params.get("i") !== "0" } : null,
    performance: /^[\w-]+$/.test(params.get("live") ?? "") && /^\d+$/.test(params.get("song") ?? "") && /^[a-z]$/.test(params.get("by") ?? "")
      && cidOf(params.get("by")!) !== undefined
      ? { live: params.get("live")!, song: Number(params.get("song")), by: cidOf(params.get("by")!) }
      : null,
    fanCam: params.get("fan") === "1",
    place: (at.length === 3 || at.length === 4) && at.every(Number.isFinite) ? { x: at[0], z: at[1], yaw: at[2], y: at[3] ?? 0 } : null,
    expression: params.get("x") ? `expression_${params.get("x")}` : null,
    background: parseBackground(params.get("bg")),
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
  };
}

const round = (v: number, d = 3) => String(Number(v.toFixed(d)));
const SHOTS: Shot[] = ["full", "upper", "face"];
const ANGLES: Angle[] = ["front", "left", "right", "side", "back", "above", "below"];

function parseBackground(v: string | null): string | null {
  if (v === "none") return null;
  return v && /^\d{1,3}$/.test(v) ? `story_bg_image_${v.padStart(3, "0")}` : DEFAULT_BACKGROUND;
}

/** The link for a state: everything set, or (`full` false) just what the address bar keeps. */
export function buildLink(s: LinkState, full: boolean): string {
  const url = new URL(window.location.href);
  url.hash = "";
  url.search = "";
  const q: [string, string][] = [];
  if (s.worn) {
    const head = faceOf(s.worn) !== outfitOf(s.worn) ? faceOf(s.worn) : null;
    q.push(["c", costumeCode(outfitOf(s.worn)) + (head ? `+${costumeCode(head)}` : "")]);
  }
  if (s.performance) {
    q.push(["live", s.performance.live], ["song", String(s.performance.song)], ["by", letterOf(s.performance.by) ?? "a"]);
  } else if (s.motion) {
    q.push(["m", s.motion.id.replace(/^mot_/, "")]);
    if (!s.motion.intro) q.push(["i", "0"]);
  }
  if (s.expression) q.push(["x", s.expression.replace(/^expression_/, "")]);
  if (s.background !== DEFAULT_BACKGROUND) q.push(["bg", s.background ? s.background.replace("story_bg_image_", "") : "none"]);
  if (full) {
    if (!s.blink) q.push(["b", "0"]);
    if (s.paused && s.time !== null) q.push(["t", round(s.time, 2)], ["p", "1"]);
    if (s.speed !== 1) q.push(["s", String(s.speed)]);
    if (!s.repeat) q.push(["r", "0"]);
    if (s.place && (s.place.x || s.place.z || s.place.yaw || s.place.y)) {
      q.push(["at", [s.place.x, s.place.z, s.place.yaw, ...(s.place.y ? [s.place.y] : [])].map((v) => round(v, 2)).join(",")]);
    }
    if (s.fanCam) q.push(["fan", "1"]);
    else if (s.shot) {
      q.push(["v", s.shot.shot]);
      if (s.shot.angle) q.push(["a", s.shot.angle]);
    } else if (s.view) q.push(["cam", [...s.view.target, ...s.view.position, s.view.fov].map((v) => round(v)).join(",")]);
  }
  // written by hand: URLSearchParams would escape the "+" and the commas
  url.search = q.length ? `?${q.map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%2B/gi, "+").replace(/%2C/gi, ",")}`).join("&")}` : "";
  return url.toString();
}
