import * as THREE from "three";
import { CHEST, FACE_RADIUS, HEAD, NEAR, euler, inFrame, toCampus, turnsFrom, type TalkCameraHost } from "../talkCamera.ts";
import type { CampusShot, CampusTalk } from "../npcs.ts";
import { isOffScreenPosition } from "./model.ts";
import type { SceneFrame } from "./sceneFrame.ts";

/**
 * A quest step the story plays in front of a 2D picture, placed where she's arrived (M8 PR 5; composed, the user's pick
 * 2026-12-30: "play those" in the walk, by the talks' placing rule of 2026-12-28, talkCamera.ts TalkCamera.place): one
 * rigid transform takes the story's frame onto the walk, her story feet (Kaho's, as the scene plays you; else the first
 * of the cast it shows) onto where you stand, turned about y. Which turn: the one that keeps you facing as you do, unless
 * a line's camera wouldn't see a framed head of the cast (something solid between, or what's drawn but not walked into:
 * occluders.ts; or the camera in a wall) or someone's place isn't floor clear of yours; then the nearest of 15° steps
 * that clears every line and place, else the one that clears most. Unity's space, as the talk camera's. No three.js scene
 * here (scene.test.mjs).
 */

type V3 = THREE.Vector3;
const UP = new THREE.Vector3(0, 1, 0);
const v3 = (a: readonly number[]) => new THREE.Vector3(a[0], a[1], a[2]);

/** The parts of the talk camera's host the placing asks (the stage's, in Unity's space). */
export type PlaceHost = Pick<TalkCameraHost, "blocked" | "crowded" | "occluded" | "floor" | "aspect">;

/** Each shown pose of the cast across the lines (story space), once each (by cid and place), the parked ones left out. */
function shownPoses(talk: CampusTalk): { cid: number; at: V3; yaw: number }[] {
  const out = new Map<string, { cid: number; at: V3; yaw: number }>();
  for (const l of talk.lines) {
    for (const [k, p] of Object.entries(l[6]?.p ?? {})) {
      const key = `${k}:${p[0]},${p[1]},${p[2]}`;
      if (!isOffScreenPosition(p) && !out.has(key)) out.set(key, { cid: Number(k), at: v3(p), yaw: p[3] });
    }
  }
  return [...out.values()];
}

/** Whether the story shows any of the cast on any line (else the step plays as its picture). */
export const showsAnyone = (talk: CampusTalk) => shownPoses(talk).length > 0;

export interface Placed {
  frame: SceneFrame;
  /** Whether the first turn was blocked, and how many of its lines see the cast clear. */
  turned: boolean;
  clearLines: number;
  placesOk: boolean;
}

/**
 * The scene placed with `anchorCid`'s first story pose (else the first shown) on `at` (Unity's space), facing `facing`
 * (Unity degrees) at first; null where the story shows no one (its picture plays instead). `lifts`: how far each line's
 * shot will be lifted (its most, m: sceneStage.ts lineLifts), so the cameras checked are those that play.
 */
export function placeScene(talk: CampusTalk, anchorCid: number, at: V3, facing: number, host: PlaceHost, lifts: readonly number[] = []): Placed | null {
  const poses = shownPoses(talk);
  const anchor = poses.find((p) => p.cid === anchorCid) ?? poses[0];
  if (!anchor) return null;
  const frameAt = (turn: number): SceneFrame => ({ storyAnchor: anchor.at.clone(), campusAnchor: at.clone(), turn });
  const onWalk = (story: V3, turn: number) => toCampus(story, anchor.at, at, turn);
  const aspect = host.aspect();
  const sees = (s: CampusShot, turn: number, lift: number): boolean => {
    const rot = euler([0, turn, 0]).multiply(euler(s.c.slice(3, 6)));
    const cams = [onWalk(v3(s.c), turn), ...(s.ev ?? []).filter((e) => e[1] === "m").map((e) => onWalk(v3(e[2] as number[]), turn))];
    for (const c of cams) c.y += lift;
    if (host.crowded(cams[0], NEAR)) return false;
    for (const p of Object.values(s.p ?? {})) {
      if (isOffScreenPosition(p)) continue;
      const feet = onWalk(v3(p), turn), head = feet.clone().addScaledVector(UP, HEAD);
      if (!inFrame(cams[0], rot, s.c[6], aspect, head) && !inFrame(cams[0], rot, s.c[6], aspect, feet.clone().addScaledVector(UP, CHEST))) continue;
      if (cams.some((c) => host.blocked(c, head) || host.occluded(head, c, FACE_RADIUS) !== null)) return false;
    }
    return true;
  };
  const chest = at.clone().addScaledVector(UP, CHEST);
  const placesOk = (turn: number) => poses.every((p) => {
    const f = host.floor(onWalk(p.at, turn));
    return !!f && (p.at.distanceToSquared(anchor.at) < 1e-6 || !host.blocked(chest, f.clone().addScaledVector(UP, CHEST)));
  });
  const first = (((facing - anchor.yaw) % 360) + 360) % 360;
  let best = { turn: first, clear: -1, ok: false };
  for (const turn of turnsFrom(first)) {
    const clear = talk.lines.filter((l, i) => !l[6] || sees(l[6], turn, lifts[i] ?? 0)).length;
    const ok = placesOk(turn);
    if (clear === talk.lines.length && ok) {
      best = { turn, clear, ok };
      break;
    }
    if (clear + (ok ? 0.5 : 0) > best.clear + (best.ok ? 0.5 : 0)) best = { turn, clear, ok };
  }
  return { frame: frameAt(best.turn), turned: Math.abs(best.turn - first) > 1e-3, clearLines: best.clear, placesOk: best.ok };
}
