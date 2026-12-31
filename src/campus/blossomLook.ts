import * as THREE from "three";
import type { SystemJson } from "../live/particles";
import { toWalk } from "./referenceSpace.ts";

/**
 * Spring's blossom on the campus, its numbers and rules (the Unity walk's `CampusDaylight.Plant` and `Petal`; blossom.ts
 * plants it). Pure: tested in node (daylight.test.mjs).
 */

/**
 * Where 蓮を散歩 stood its cherry trees (its scene's `sakura` instances, x turned into stage 38's Unity frame): both sides
 * of the gate road, the gate, the road past the courtyard and the school's steps. In the reference's space, as the Unity
 * walk's list has them: `cherryTrees` brings them into the walk's.
 */
export const CHERRY_TREES: readonly [number, number][] = [
  [6.99, 6.15], [-7.8, 7.51], [-8.13, 9.95], [7.05, 10.09], [-8.1, 13.22], [7.26, 14.7],
  [-7.52, 17.21], [7.45, 18.12], [-7.78, 21.39], [7.91, 22.01], [-8.07, 25.29], [7.48, 26.83],
  [-8.1, 29.93], [7.26, 30.82], [-7.45, 34.58], [7.57, 35.38], [-7.37, 38.22], [7.67, 39.32],
  [-7.39, 43.5], [8, 44.02], [-8.2, 46], [-7.64, 46.07], [-13.3, 47.5], [-19.1, 47.7],
  [29, 48.6], [-28.4, 49.3], [30, 54], [4.1, 69.2], [-1.8, 70.7],
];

/**
 * The trees where the walk plants them (the page's x and z): the Unity x mirrored, and the reference's space brought into
 * the walk's (`toWalk`, 6.3 m along z), which stands them in the gate road's beds and on the bank by the steps, as the
 * reference does (#860).
 */
export const cherryTrees = (): { x: number; z: number }[] => CHERRY_TREES.map(([unityX, z]) => toWalk(-unityX, 0, z));

/** The crown's height over the ground (m), and its sprays' scales: the standing and hanging ones, the five leaning out. */
export const CROWN = { up: 3.6, middle: 1.7, round: 1.9 };

/** A small seeded random (mulberry32): the sprays' turns, the same every visit (the Unity walk's System.Random(38) doesn't replay here). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A Unity Quaternion.Euler (degrees: z, then x, then y). */
const unityEuler = (x: number, y: number, z: number) =>
  new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(x), THREE.MathUtils.degToRad(y), THREE.MathUtils.degToRad(z), "YXZ"));

/**
 * The seven sprays of a crown, in the tree's own frame (Unity's): which spray (0 Sakura_L1, 1 Sakura_R1), its turn and
 * its scale. One standing, one hanging, five leaning out 80° round it, each turned at random about its own axis, rooted
 * together 3.6 m up so their planters (part of their meshes) meet inside the blossom. Exported for the test.
 */
export function crown(random: () => number): { spray: 0 | 1; rotation: THREE.Quaternion; scale: number }[] {
  const out: { spray: 0 | 1; rotation: THREE.Quaternion; scale: number }[] = [];
  for (let i = 0; i < 7; i++) {
    const turn = random() * 360;
    const tilt = i === 0 ? new THREE.Quaternion() : i === 1 ? unityEuler(180, 0, 0)
      : unityEuler(0, (i - 2) * 72 + turn * 0.1, 0).multiply(unityEuler(80, 0, 0));
    out.push({ spray: (i % 2) as 0 | 1, rotation: tilt.multiply(unityEuler(0, turn, 0)), scale: i < 2 ? CROWN.middle : CROWN.round });
  }
  return out;
}

/**
 * Stage 04's petal system (`pt_sakura_hanabira/Particle hanabira`: its sheet of four, sizes, lifetimes, spins and colour)
 * emitted from a crown at `at` (Unity's frame) as the Unity walk's emitters do: a 2.2 m sphere, 2.5 a second, up to 60, a
 * slow fall (0.05–0.3 m/s, gravity 0.006–0.02) and a little noise (0.35 at 0.3), in the world's space; stage 04's own
 * push and drift (its force, orbit and limit modules, for a stage's sky) left out. Exported for the test.
 */
export function petalSystem(stage04: SystemJson, at: [number, number, number], i: number): SystemJson {
  const { force: _force, velocity: _velocity, limit: _limit, ...own } = stage04;
  void _force, void _velocity, void _limit;
  const range = (min: number, max: number) => ({ s: 3, k: max, kmin: min, max: [], min: [] });
  return {
    ...own,
    path: `campus petals/${i}`,
    windows: [[0, Infinity]],
    pos: at, rot: [0, 0, 0, 1], scale: [1, 1, 1],
    duration: 5, looping: true, prewarm: true, sim: 1,
    speed: range(0.05, 0.3),
    gravity: range(0.006, 0.02),
    max: 60,
    emission: { on: true, rate: 2.5, bursts: [] },
    shape: { ...own.shape!, type: 0, radius: 2.2, thickness: 1, arc: 360, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] },
    noise: { x: 0.35, y: 0.35, z: 0.35, sep: false, freq: 0.3, damping: true, octaves: 1, octaveMul: 0.5, octaveScale: 2, scroll: 0, remap: null, pos: 1 },
  };
}

