// node --experimental-strip-types --test src/assetSigning.test.mjs (CI): the client side of the CDN's prefix signatures
import assert from "node:assert/strict";
import { test } from "node:test";
import { MIN_LEFT_MS, encodeAssetPath, parseSignatures, refusalKey, toCanonical, toDirect, usable } from "./assetSigningCore.ts";

const CDN = "https://cdn.example.com";
const SIGNER = "https://signer.example.run.app";
// from Google's sign_url_prefix sample (services/asset-signer/server.test.mjs, 6b)
const q3d = "URLPrefix=aHR0cHM6Ly9jZG4uZXhhbXBsZS5jb20vM2Qv&Expires=1797292800&KeyName=test-key&Signature=wWTk5-D5NMfVgfSDFkGndx5PAV8=";
const qLive = "URLPrefix=aHR0cHM6Ly9jZG4uZXhhbXBsZS5jb20vbGl2ZS8=&Expires=1797292800&KeyName=test-key&Signature=O4EC7zrz0_sY7En9JTueULYxsxw=";
const answer = { v: 1, base: CDN, expires: 1797292800, prefixes: { "3d/": q3d, "live/": qLive } };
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

test("encodeAssetPath writes paths as the signer does (encodeGcsPath), whatever the caller did, idempotently", () => {
  assert.equal(encodeAssetPath("story/voice/vo_adv_1@kaho.webm?v=1"), "story/voice/vo_adv_1%40kaho.webm?v=1");
  assert.equal(encodeAssetPath("3d/tears/a(1)!.png"), "3d/tears/a%281%29%21.png");
  assert.equal(encodeAssetPath("3d/%E8%8A%B1/x.png?v=1&a=b"), "3d/%E8%8A%B1/x.png?v=1&a=b");
  assert.equal(encodeAssetPath("3d/花/x.png"), "3d/%E8%8A%B1/x.png");
  assert.equal(encodeAssetPath(encodeAssetPath("a b/c@d")), "a%20b/c%40d");
});

test("toDirect: versioned files under a signed prefix, the signature last", () => {
  const s = parseSignatures(answer);
  assert.equal(toDirect(`${SIGNER}/3d/costume/a/a.glb?v=ab12`, SIGNER, s), `${CDN}/3d/costume/a/a.glb?v=ab12&${q3d}`);
  assert.equal(toDirect(`${SIGNER}/live/fes-1/motion/0.bin?v=cd34`, SIGNER, s), `${CDN}/live/fes-1/motion/0.bin?v=cd34&${qLive}`);
  // the signer's own path encoding (its redirect goes to this same URL)
  assert.equal(toDirect(`${SIGNER}/3d/a@b.png?v=1`, SIGNER, s), `${CDN}/3d/a%40b.png?v=1&${q3d}`);
  // left alone: unversioned, no signature for the prefix, the live-open count's index.json, another host, no set
  assert.equal(toDirect(`${SIGNER}/3d/a.glb`, SIGNER, s), `${SIGNER}/3d/a.glb`);
  assert.equal(toDirect(`${SIGNER}/story/x.webm?v=1`, SIGNER, s), `${SIGNER}/story/x.webm?v=1`);
  assert.equal(toDirect(`${SIGNER}/live/fes-1/index.json?v=1`, SIGNER, s), `${SIGNER}/live/fes-1/index.json?v=1`);
  assert.equal(toDirect("/data/x.json?v=1", SIGNER, s), "/data/x.json?v=1");
  assert.equal(toDirect(`${SIGNER}/3d/a.glb?v=1`, SIGNER, null), `${SIGNER}/3d/a.glb?v=1`);
});

test("toCanonical maps direct links, and URLs resolved against them, back to the signer", () => {
  const s = parseSignatures(answer);
  const direct = toDirect(`${SIGNER}/3d/costume/a/a.glb?v=ab12`, SIGNER, s);
  assert.equal(toCanonical(direct, SIGNER, [CDN]), `${SIGNER}/3d/costume/a/a.glb?v=ab12`);
  // a GLB's texture resolved against its direct link (GLTFLoader's base is the URL up to its last "/")
  assert.equal(toCanonical(`${direct.slice(0, direct.lastIndexOf("/") + 1)}tex.png`, SIGNER, [CDN]), `${SIGNER}/3d/costume/a/tex.png`);
  // either CDN origin in play (the page's set and a newer one)
  assert.equal(toCanonical(`${CDN}/3d/a.glb?v=1`, SIGNER, [null, "https://other.example"]), `${CDN}/3d/a.glb?v=1`);
  assert.equal(toCanonical(`${CDN}/3d/a.glb?v=1`, SIGNER, ["https://other.example", CDN]), `${SIGNER}/3d/a.glb?v=1`);
  assert.equal(toCanonical(`${SIGNER}/3d/a.glb?v=1`, SIGNER, [CDN]), `${SIGNER}/3d/a.glb?v=1`);
});

test("a public origin (the signer's r2 mode, #753): empty queries, links with nothing signed on them", () => {
  const R2 = "https://assets.example.com";
  const pub = parseSignatures({ v: 1, base: R2, expires: 1797292800, prefixes: { "3d/": "", "live/": "", "bad prefix/": "" } });
  assert.deepEqual(pub?.prefixes, { "3d/": "", "live/": "" });
  assert.equal(toDirect(`${SIGNER}/3d/a@b.glb?v=ab12`, SIGNER, pub), `${R2}/3d/a%40b.glb?v=ab12`);
  assert.equal(toDirect(`${SIGNER}/live/fes-1/index.json?v=1`, SIGNER, pub), `${SIGNER}/live/fes-1/index.json?v=1`);
  assert.equal(toDirect(`${SIGNER}/3d/a.glb`, SIGNER, pub), `${SIGNER}/3d/a.glb`);
  assert.equal(toCanonical(`${R2}/3d/a%40b.glb?v=ab12`, SIGNER, [R2]), `${SIGNER}/3d/a%40b.glb?v=ab12`);
  // a refused public set is remembered by its origin, a signed one by its signature
  assert.equal(refusalKey(pub, ""), R2);
  assert.equal(refusalKey(parseSignatures(answer), q3d), q3d);
  // still a string or nothing: other types are dropped
  assert.equal(parseSignatures({ v: 1, base: R2, expires: 1797292800, prefixes: { "3d/": null } }), null);
});
