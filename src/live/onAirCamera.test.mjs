// On air's held shot: a Timeline cut whose song has no camera in the dump shows the switcher's last shot before it,
// the same however the view got there (onAirCamera.ts heldShot; the MRS concerts, 撫子祭, A Day in Summer Light).
// onAirCamera.ts imports without extensions, so CI bundles this first:
//   npx esbuild src/live/onAirCamera.test.mjs --bundle --platform=node --format=esm --outfile=.inspect-tmp/onAirCamera.test.mjs
//   node --test .inspect-tmp/onAirCamera.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { OnAirCamera } from "./onAirCamera.ts";

const CAMERAS = [
  { position: [1, 2, 3], euler: [0, 0, 0], fov: 30, index: 10 },
  { position: [4, 5, 6], euler: [0, 90, 0], fov: 50, index: 11 },
];

async function onAir(track) {
  globalThis.fetch = async () => ({ ok: true, json: async () => track });
  const index = { camera: true, cameras: CAMERAS, timelines: [{ start: 0, timeline: "3d_timeline_0050000001" }] };
  const cam = new OnAirCamera(index, "live/test", () => undefined);
  await new Promise((r) => setTimeout(r, 0)); // camera.json arrives
  return cam;
}

const focused = [];
const env = { bone: () => null, focus: (cid) => (focused.push(cid), null) };
const track = (rows, more = {}) => ({ format: "live-camera/1", switch: rows, cameraman: [], virtual: [], virtualFov: [], ...more });

test("a song cut holds the fixed camera before it, after a seek too", async () => {
  const cam = await onAir(track([[0, 1, 10], [5, 10, 0], [8, 1, 11], [10, 10, 0]]));
  assert.deepEqual(cam.pose(6, env).position, [1, 2, 3]);
  assert.deepEqual(cam.pose(11, env).position, [4, 5, 6]); // a seek from 6 straight to 11
  assert.equal(cam.pose(11, env).fov, 50);
});

test("a virtual camera is held where it was at its shot's end", async () => {
  const cam = await onAir(track([[0, 3, 0], [5, 10, 0]], {
    virtual: [[0, 0, 0, 0, 0, 0, 0, 1], [4.9, 7, 8, 9, 0, 0, 0, 1]],
    virtualFov: [[0, 35]],
  }));
  const p = cam.pose(20, env);
  assert.deepEqual(p.position, [7, 8, 9]);
  assert.equal(p.fov, 35);
});

test("a Target shot before the song keeps following its member", async () => {
  const cam = await onAir(track([[0, 2, 103100], [5, 10, 0]]));
  focused.length = 0;
  cam.pose(6, env);
  assert.deepEqual(focused, [1031]);
});

test("no shot before the song holds the view", async () => {
  const cam = await onAir(track([[0, 10, 0], [5, 1, 10]]));
  assert.equal(cam.pose(2, env), null);
  assert.deepEqual(cam.pose(6, env).position, [1, 2, 3]);
});
