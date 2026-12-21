// node --experimental-strip-types --test src/assetSigning.test.mjs (CI): the client side of the CDN's prefix signatures
import assert from "node:assert/strict";
import { test } from "node:test";
import { MIN_LEFT_MS, parseSignatures, toCanonical, toDirect, usable } from "./assetSigningCore.ts";

const CDN = "https://cdn.example.com";
const SIGNER = "https://signer.example.run.app";
// from Google's sign_url_prefix sample (services/asset-signer/server.test.mjs, 6b)
const q3d = "URLPrefix=aHR0cHM6Ly9jZG4uZXhhbXBsZS5jb20vM2Qv&Expires=1797292800&KeyName=test-key&Signature=wWTk5-D5NMfVgfSDFkGndx5PAV8=";
const qLive = "URLPrefix=aHR0cHM6Ly9jZG4uZXhhbXBsZS5jb20vbGl2ZS8=&Expires=1797292800&KeyName=test-key&Signature=O4EC7zrz0_sY7En9JTueULYxsxw=";
const answer = { v: 1, base: CDN, expires: 1797292800, renew: 1797206400, prefixes: { "3d/": q3d, "live/": qLive } };
const now = (1797292800 - 86400) * 1000; // a day left

test("parseSignatures keeps only signatures for their own prefix and the answer's expiry", () => {
  assert.deepEqual(parseSignatures(answer)?.prefixes, { "3d/": q3d, "live/": qLive });
  // a 3d/ signature filed under story/ is dropped; nothing usable left is null
  assert.deepEqual(Object.keys(parseSignatures({ ...answer, prefixes: { "story/": q3d, "3d/": q3d } }).prefixes), ["3d/"]);
  assert.equal(parseSignatures({ ...answer, prefixes: { "story/": q3d } }), null);
  assert.equal(parseSignatures({ ...answer, expires: 1797292801 }), null);
  assert.equal(parseSignatures({ ...answer, base: "http://cdn.example.com" }), null);
  assert.equal(parseSignatures({ ...answer, prefixes: { "3d/": `${q3d}&x=1` } }), null);
  assert.equal(parseSignatures(null), null);
});

test("usable needs MIN_LEFT_MS to go", () => {
  const s = parseSignatures(answer);
  assert.equal(usable(s, now), true);
  assert.equal(usable(s, 1797292800 * 1000 - MIN_LEFT_MS + 1), false);
  assert.equal(usable(null, now), false);
});

test("toDirect: versioned files under a signed prefix, the signature last", () => {
  const s = parseSignatures(answer);
  assert.equal(toDirect(`${SIGNER}/3d/costume/a/a.glb?v=ab12`, SIGNER, s, now), `${CDN}/3d/costume/a/a.glb?v=ab12&${q3d}`);
  assert.equal(toDirect(`${SIGNER}/live/fes-1/motion/0.bin?v=cd34`, SIGNER, s, now), `${CDN}/live/fes-1/motion/0.bin?v=cd34&${qLive}`);
  // left alone: unversioned, no signature for the prefix, the live-open count's index.json, another host, too late
  assert.equal(toDirect(`${SIGNER}/3d/a.glb`, SIGNER, s, now), `${SIGNER}/3d/a.glb`);
  assert.equal(toDirect(`${SIGNER}/story/x.webm?v=1`, SIGNER, s, now), `${SIGNER}/story/x.webm?v=1`);
  assert.equal(toDirect(`${SIGNER}/live/fes-1/index.json?v=1`, SIGNER, s, now), `${SIGNER}/live/fes-1/index.json?v=1`);
  assert.equal(toDirect("/data/x.json?v=1", SIGNER, s, now), "/data/x.json?v=1");
  assert.equal(toDirect(`${SIGNER}/3d/a.glb?v=1`, SIGNER, s, 1797292800 * 1000), `${SIGNER}/3d/a.glb?v=1`);
  assert.equal(toDirect(`${SIGNER}/3d/a.glb?v=1`, SIGNER, null, now), `${SIGNER}/3d/a.glb?v=1`);
});

test("toCanonical maps direct links, and URLs resolved against them, back to the signer", () => {
  const s = parseSignatures(answer);
  const direct = toDirect(`${SIGNER}/3d/costume/a/a.glb?v=ab12`, SIGNER, s, now);
  assert.equal(toCanonical(direct, SIGNER, CDN), `${SIGNER}/3d/costume/a/a.glb?v=ab12`);
  // a GLB's texture resolved against its direct link (GLTFLoader's base is the URL up to its last "/")
  assert.equal(toCanonical(`${direct.slice(0, direct.lastIndexOf("/") + 1)}tex.png`, SIGNER, CDN), `${SIGNER}/3d/costume/a/tex.png`);
  assert.equal(toCanonical(`${SIGNER}/3d/a.glb?v=1`, SIGNER, CDN), `${SIGNER}/3d/a.glb?v=1`);
  assert.equal(toCanonical(`${CDN}/3d/a.glb?v=1`, SIGNER, null), `${CDN}/3d/a.glb?v=1`);
});
