// Story-motion restoration and forward-playback regressions, using a real three.js mixer.
//   npx esbuild scripts/check_story_motion.ts --bundle --platform=node --format=esm \
//     --define:import.meta.env='{}' --define:__BETA__=false --outfile=.inspect-tmp/check_story_motion.mjs
//   node .inspect-tmp/check_story_motion.mjs
import assert from "node:assert/strict";
import * as THREE from "three";
import { playStoryMotion, updateStoryMotion, type MotionHost } from "../src/engine/storyMotion";
import { loadMotionSe, MotionSeDispatcher } from "../src/engine/motionSe";

function model() {
  const root = new THREE.Group();
  const bone = new THREE.Bone();
  bone.name = "Hips";
  root.add(bone);
  return { host: { mixer: new THREE.AnimationMixer(root) } as MotionHost, bone };
}

function motion(id: string, x: number) {
  const stem = id.replace(/^mot_/, "m_");
  const clip = (suffix: string, from: number, to: number) => new THREE.AnimationClip(`${stem}@${suffix}`, 1, [
    new THREE.VectorKeyframeTrack("Hips.position", [0, 1], [from, 0, 0, to, 0, 0]),
  ]);
  return [clip("i", x - 2, x - 1), clip("a", x - 1, x), clip("l", x, x), clip("o", x, x + 1)];
}

const idle = motion("mot_00_00010", 0);
const running = motion("mot_00_40032", 10);
const destination = motion("mot_01_00640", 2);
const close = (got: number, want: number) => assert.ok(Math.abs(got - want) < 1e-6, `${got} != ${want}`);

// Returning from a running-away pose must be at the destination on the first evaluated frame.
// Also interrupts an active blend and a playType 0 motion waiting for @o to end.
for (const previous of ["running", "blending", "pending out"] as const) {
  for (const state of ["in", "action", "loop"] as const) {
    const { host, bone } = model();
    playStoryMotion(host, running, "mot_00_40032", { state: "loop", blend: false });
    updateStoryMotion(host, 0);
    if (previous !== "running") {
      playStoryMotion(host, idle, "mot_00_00010", { state: previous === "blending" ? "action" : "in", blend: true });
      updateStoryMotion(host, 0.1);
      assert.ok(previous === "blending" ? host.storyMotion!.blend : host.storyMotion!.pending);
    }
    playStoryMotion(host, destination, "mot_01_00640", { state, blend: true, jump: true });
    updateStoryMotion(host, 0);
    close(bone.position.x, state === "in" ? 0 : state === "action" ? 1 : 2);
    assert.equal(host.storyMotion!.blend, null);
    assert.equal(host.storyMotion!.pending, null);
    assert.equal(host.storyMotion!.outgoing, null);
    assert.equal(host.storyMotion!.outgoingLeft, 0);
    updateStoryMotion(host, 0.75);
    assert.equal(host.storyMotion!.motionId, "mot_01_00640");
  }
}
console.log("ok   restores in/action/loop immediately from running, blending and pending-out poses");

// Restoring the same clip resets its time even when the mixer reuses the existing action.
{
  const { host, bone } = model();
  playStoryMotion(host, destination, "mot_01_00640", { state: "action", blend: false });
  updateStoryMotion(host, 0.75);
  close(bone.position.x, 1.75);
  playStoryMotion(host, destination, "mot_01_00640", { state: "action", blend: true, jump: true });
  updateStoryMotion(host, 0);
  close(bone.position.x, 1);
  close(host.storyMotion!.stepTime, 0);
}
console.log("ok   restoring the same motion restarts its playback state");

// Keep the existing normalized-time and elapsed-time selection (including the seek into a blend).
for (const [start, expected, index, time] of [
  [{ normalizedTime: 0.25 }, 1.25, 0, 0.25],
  [{ elapsedSec: 0.25 }, 1.25, 0, 0.25],
  [{ elapsedSec: 1.25 }, 2, 1, 0.25],
] as const) {
  const { host, bone } = model();
  playStoryMotion(host, running, "mot_00_40032", { state: "loop", blend: false });
  updateStoryMotion(host, 0);
  playStoryMotion(host, destination, "mot_01_00640", { state: "action", blend: true, jump: true, ...start });
  updateStoryMotion(host, 0);
  close(bone.position.x, expected);
  assert.equal(host.storyMotion!.index, index);
  close(host.storyMotion!.stepTime, time);
}
console.log("ok   restore preserves normalized time and elapsed clip selection");

// Normal playback still takes 0.5 s to blend, and playType 0 still waits for the outgoing clip.
{
  const { host, bone } = model();
  playStoryMotion(host, idle, "mot_00_00010", { state: "loop", blend: false });
  updateStoryMotion(host, 0);
  playStoryMotion(host, running, "mot_00_40032", { state: "action", blend: true });
  updateStoryMotion(host, 0);
  close(bone.position.x, 0);
  updateStoryMotion(host, 0.25);
  close(bone.position.x, 4.625);
  updateStoryMotion(host, 0.25);
  close(bone.position.x, 9.5);
  assert.equal(host.storyMotion!.blend, null);
  playStoryMotion(host, idle, "mot_00_00010", { state: "in", blend: true });
  assert.ok(host.storyMotion!.pending);
  updateStoryMotion(host, 0.5);
  assert.equal(host.storyMotion!.pending, null);
  assert.equal(host.storyMotion!.motionId, "mot_00_00010");
  assert.ok(host.storyMotion!.blend);
}
console.log("ok   normal playback keeps its 0.5 s blend and outgoing clip");

// A jump stops the old motion's sound timeline too; no skipped event is replayed.
{
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    motions: { mot_00_40032: { "m_00_40032@l": { length: 1, events: [[0.3, "step", 0, 0]] } } },
    cues: { step: { waves: 1, volume: 1, pitchCents: 0, pitchRandomCents: 0 } },
  }));
  try { await loadMotionSe(); } finally { globalThis.fetch = fetchBefore; }
  const { host } = model();
  const heard: string[] = [];
  host.motionSe = new MotionSeDispatcher({ mapCue: (cue) => cue, play: (cue) => heard.push(cue), stop: () => {} });
  playStoryMotion(host, running, "mot_00_40032", { state: "loop", blend: false });
  updateStoryMotion(host, 0.1);
  playStoryMotion(host, idle, "mot_00_00010", { state: "loop", blend: true });
  assert.ok(host.storyMotion!.outgoing);
  playStoryMotion(host, destination, "mot_01_00640", { state: "action", blend: true, jump: true });
  updateStoryMotion(host, 0.5);
  assert.deepEqual(heard, []);
  assert.equal(host.storyMotion!.outgoing, null);
  assert.equal(host.storyMotion!.outgoingLeft, 0);
}
console.log("ok   restore clears the outgoing sound timeline without replaying skipped events");
