import * as THREE from "three";
import { placeOf, type Place } from "../places.ts";
import { STORY_SETS } from "../../characters/storySets.ts";
import type { DialogueTurn } from "../../types/scenario.ts";

/**
 * Where a quest step's story frame lies in the walk's place (M8 PR 4): for a step on a 3D story set, the story's space
 * (StoryModelSpace, Unity's) onto the place's own, in the talk camera's form (talkCamera.ts `toCampus`: the story point
 * less `storyAnchor`, turned by `turn` degrees about y, plus `campusAnchor`; Unity's space, the walk's with x negated).
 *
 * The walk's place holds the set as the story's set itself, so the frame is exact: the step's own set transform (its
 * `stateBefore.props` entry) taken out, then the place's placing of the set put in.
 * - A reference room that is the story's set in its own frame (`ROOM_SETS`: their bounds the manifest's to the mm,
 *   measured 2026-12-30): the set's frame is the room's.
 * - A Places-list story set (the hall, the bath): placed as `loadStorySet` places it (`STORY_SETS`' at, turn and stand,
 *   about her at the origin facing 180).
 * Other steps (a 2D background, a set the place isn't) have none here. No three.js scene here (scene.test.mjs).
 */

/** The reference's rooms that are a story set in its own frame, by set (club room 101, lesson room 131, Kaho's room 201). */
export const ROOM_SETS: Readonly<Record<string, string>> = {
  ppadv101_clubroom: "clubroom_default",
  ppadv131_lessonroom: "lessonroom",
  ppadv201_kahoroom: "dorm_room_kaho",
};

export interface SceneFrame {
  storyAnchor: THREE.Vector3;
  campusAnchor: THREE.Vector3;
  turn: number;
}

const D = THREE.MathUtils.degToRad;
const unityQuat = (e: readonly number[]) => new THREE.Quaternion().setFromEuler(new THREE.Euler(D(e[0]), D(e[1]), D(e[2]), "YXZ"));
/** A rotation's turn about y (degrees), where it's only that (else null: a tipped set, which the yaw-only frame can't hold). */
function yawOnly(q: THREE.Quaternion): number | null {
  const f = new THREE.Vector3(0, 0, 1).applyQuaternion(q), u = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  if (u.y < 0.9999) return null;
  return ((THREE.MathUtils.radToDeg(Math.atan2(f.x, f.z)) % 360) + 360) % 360;
}

/** Where the walk's place puts a set (Unity's space): its rotation and position, or null where the place isn't that set. */
function placing(place: Place, set: string): { q: THREE.Quaternion; at: THREE.Vector3 } | null {
  if (ROOM_SETS[set] === place.id || (place.set === set && place.ownSpace)) return { q: new THREE.Quaternion(), at: new THREE.Vector3() };
  if (place.set !== set) return null;
  // (loadStorySet's framing: the set's own transform about her, who stands at `stand` facing 180, put at the origin)
  const s = STORY_SETS.find((x) => x.id === set);
  if (!s) return null;
  const her = unityQuat([0, 180, 0]).invert();
  return { q: her.clone().multiply(unityQuat(s.turn)), at: new THREE.Vector3(...s.at).sub(new THREE.Vector3(...s.stand)).applyQuaternion(her) };
}

/** A step's frame from its first turn's set (`propSet`) in `placeId`, or null (no set, or not the place's). */
export function sceneFrame(first: DialogueTurn, propSet: string | undefined, placeId: string | null): SceneFrame | null {
  const place = placeOf(placeId);
  if (!propSet || !place) return null;
  const walk = placing(place, propSet);
  const prop = Object.values(first.stateBefore?.props ?? {}).find((p) => p?.id === propSet && p.visible);
  if (!walk || !prop) return null;
  const scale = prop.scale ?? [1, 1, 1];
  if (scale.some((x) => Math.abs(x - 1) > 1e-6)) return null;
  // the story point s → the set's own: R⁻¹(s − P); → the walk's: Q·local + A. So s − P, turned by Q·R⁻¹, plus A.
  const q = walk.q.clone().multiply(unityQuat(prop.rotation ?? [0, 0, 0]).invert());
  const turn = yawOnly(q);
  if (turn === null) return null;
  return { storyAnchor: new THREE.Vector3(...(prop.position ?? [0, 0, 0])), campusAnchor: walk.at, turn };
}
