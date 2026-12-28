// The story face's A/B flap for a speaker given no expression (storyEmotion.ts takeLipOfTarget, the campus walk's row in
// docs/data-not-from-the-dump.md).
// node --experimental-transform-types --test src/engine/storyEmotion.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { StoryEmotion } from "./storyEmotion.ts";

const SHAPES = ["Face_.Mouth_A", "Face_.A", "Face_.I", "Face_.U", "Face_.E", "Face_.O", "Face_.Smile"];
const key = (Name, BlendShapeValue = 0) => ({ Name, BlendShapeKeyIndex: SHAPES.indexOf(Name), BlendShapeValue });

function face() {
  const mesh = {
    isMesh: true,
    userData: {},
    morphTargetDictionary: Object.fromEntries(SHAPES.map((s, i) => [s, i])),
    // the live face's look as the talk starts: a smile
    morphTargetInfluences: SHAPES.map((s) => (s === "Face_.Smile" ? 0.3 : 0)),
  };
  return { mesh, root: { traverse: (f) => f(mesh) } };
}

const DATA = {
  AvatarName: "test",
  TransitionTime: 0.2,
  BlinkData: null,
  LipSyncData: [{
    Name: "Base",
    LipVowelA: key("Face_.A"), LipVowelI: key("Face_.I"), LipVowelU: key("Face_.U"),
    LipVowelE: key("Face_.E"), LipVowelO: key("Face_.O"),
  }],
  LipABData: [{ Name: "Base", LipVowel: key("Face_.Mouth_A"), LipWeights: [0, 40, 70], LipInterval: 0.125 }],
  Emotions: [{
    Name: "NORMAL_TUUJO", OverrideBlink: 0, OverrideLipSync: 0, LipSyncDataName: "Base", LipABDataName: "Base",
    UnuseTransition: 0, Keys: [key("Face_.Smile", 0)],
  }],
};

test("no flap before an expression is played; with the lip data taken, it flaps and the face stays as it was", () => {
  const { mesh, root } = face();
  const e = new StoryEmotion(root, DATA);
  assert.equal(e.canFlap, false); // as the game: SetData takes no lip data
  e.takeLipOfTarget();
  assert.equal(e.canFlap, true);
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    e.voiceActive();
    e.update(1 / 60);
    seen.add(Math.round(mesh.morphTargetInfluences[0] * 100));
  }
  for (const w of seen) assert.ok([0, 40, 70].includes(w), `flap weight ${w}`);
  assert.ok(seen.size > 1);
  assert.equal(mesh.morphTargetInfluences[6], 0.3); // NORMAL_TUUJO wasn't played over the smile
  // 0.2 s after the last pulse the vowels go back
  for (let i = 0; i < 20; i++) e.update(1 / 60);
  assert.equal(mesh.morphTargetInfluences[1], 0);
});

test("an expression played first keeps its own lip data", () => {
  const { root } = face();
  const e = new StoryEmotion(root, DATA);
  e.play("NORMAL_TUUJO");
  assert.equal(e.canFlap, true);
  e.takeLipOfTarget(); // a no-op
  assert.equal(e.canFlap, true);
});
