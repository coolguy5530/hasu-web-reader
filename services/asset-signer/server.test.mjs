import assert from "node:assert/strict";
import {
  checkRequestOrigin,
  createCdnSigner,
  createSignerHandler,
  createUrlSigner,
  encodeGcsPath,
  extractAuthAndPathname,
  prepareV4SignInput,
  validateObjectPath,
  verifyDevKey,
  parseVersion,
  parseStableWindowSec,
  signCdnPrefix,
  signCdnUrl,
  prefixSigningOff,
  signablePrefixes,
  stableWindow,
} from "./server.mjs";
import {
  cleanCrash,
  createLoadReportHandler,
  createReadReportHandler,
  createReportLimit,
  createStageReportHandler,
  createViewerReportHandler,
  sanitizeGachaReport,
  sanitizeLoadReport,
  sanitizeReadReport,
  sanitizeStageReport,
  sanitizeViewerReport,
} from "./loadReport.mjs";
import { cleanNote, clientIp, createFixLimits, createKaraokeFixHandler, createLiveLines, parseFix } from "./karaokeFix.mjs";
import { createFixStore } from "../shared/fixStore.mjs";

function invoke(handler, { method = "GET", url = "/", headers = {}, body: reqBody } = {}) {
  let statusCode = 200;
  let responseHeaders = {};
  let body = "";
  const req = {
    method,
    url,
    headers,
    async *[Symbol.asyncIterator]() {
      if (reqBody !== undefined) yield Buffer.from(reqBody);
    },
  };
  const res = {
    writeHead(code, hdrs = {}) {
      statusCode = code;
      responseHeaders = Object.fromEntries(
        Object.entries(hdrs).map(([k, v]) => [k.toLowerCase(), String(v)])
      );
    },
    end(chunk = "") {
      body += chunk;
    },
  };
  return handler(req, res).then(() => ({ status: statusCode, headers: responseHeaders, body }));
}

// 1. Path validation & prefix allowlist vs protected prefixes
assert.deepEqual(validateObjectPath("/3d/costume/foo/foo.glb"), {
  ok: true,
  key: "3d/costume/foo/foo.glb",
  protected: false,
});
// pjsk/ is public (it was dev-key only until 2026-12-13); a protected prefix is opt-in
assert.deepEqual(validateObjectPath("/pjsk/models.json"), {
  ok: true,
  key: "pjsk/models.json",
  protected: false,
});
assert.deepEqual(validateObjectPath("/pjsk/models.json", ["3d/"], ["pjsk/"]), {
  ok: true,
  key: "pjsk/models.json",
  protected: true,
});
assert.deepEqual(extractAuthAndPathname("/_k/my-secret/pjsk/3d/model/01ichika/01ichika.glb"), {
  providedKey: "my-secret",
  cleanPathname: "/pjsk/3d/model/01ichika/01ichika.glb",
});
assert.equal(verifyDevKey("abc123", "abc123"), true);
assert.equal(verifyDevKey("abc124", "abc123"), false);
assert.equal(verifyDevKey("", "abc123"), false);
assert.equal(validateObjectPath("/dump/llll-assets-raw.7z").status, 403);
assert.equal(validateObjectPath("/3d/../dump/x").status, 400);
assert.equal(validateObjectPath("/").status, 404);

// 2. Origin / Referer enforcement
assert.equal(checkRequestOrigin({ origin: "https://coolguy5530.github.io" }), true);
assert.equal(
  checkRequestOrigin({ referer: "https://coolguy5530.github.io/hasu-web-reader/?story=103-ep1-part1" }),
  true
);
assert.equal(checkRequestOrigin({ origin: "http://localhost:5173" }), true);
assert.equal(checkRequestOrigin({ origin: "https://evil.example.com" }), false);
// "*" entries match a suffix: the beta's Previews (pr-<N>-hasu-beta.<subdomain>.workers.dev)
{
  const hosts = ["beta.hasu-archive.com", "*-hasu-beta.sub.workers.dev"];
  assert.equal(checkRequestOrigin({ origin: "https://pr-12-hasu-beta.sub.workers.dev" }, hosts), true);
  assert.equal(checkRequestOrigin({ referer: "https://pr-3-hasu-beta.sub.workers.dev/live.html" }, hosts), true);
  assert.equal(checkRequestOrigin({ origin: "https://beta.hasu-archive.com" }, hosts), true);
  assert.equal(checkRequestOrigin({ origin: "https://-hasu-beta.sub.workers.dev.evil.com" }, hosts), false);
  assert.equal(checkRequestOrigin({ origin: "https://pr-12-hasu-beta.other.workers.dev" }, hosts), false);
  assert.equal(checkRequestOrigin({ origin: "https://anything.example" }, ["*"]), false, "a bare * allows nothing");
}
assert.equal(checkRequestOrigin({}), false);

// 3. RFC 3986 path encoding & V4 canonical signing input
assert.equal(
  encodeGcsPath("story/voice/vo_adv_10300101_0001_m1031_01@kaho.webm"),
  "story/voice/vo_adv_10300101_0001_m1031_01%40kaho.webm"
);
const v4 = prepareV4SignInput({
  bucket: "hasu-archive-assets",
  objectKey: "3d/emotions/emotion_kaho.json",
  method: "GET",
  serviceAccountEmail: "signer@hasu-archive.iam.gserviceaccount.com",
  now: new Date("2026-11-27T04:00:00Z"),
  expiresSec: 3600,
});
assert.equal(v4.resourcePath, "/hasu-archive-assets/3d/emotions/emotion_kaho.json");

// 4. Handler coalescing, dev-key enforcement on a protected prefix, and security rejections
let signCalls = 0;
const signUrl = async ({ bucket, objectKey, method }) => {
  signCalls++;
  await new Promise((r) => setTimeout(r, 10));
  return `https://storage.googleapis.com/${bucket}/${objectKey}?method=${method}&call=${signCalls}`;
};
const handler = createSignerHandler({ devAccessKey: "super-secret-dev-key", signUrl });
// the same with a protected prefix (PROTECTED_PREFIXES; none by default)
const keyedHandler = createSignerHandler({ devAccessKey: "super-secret-dev-key", protectedPrefixes: ["pjsk/"], signUrl });

const [r1, r2] = await Promise.all([
  invoke(handler, {
    url: "/3d/motions/mot_00_00010.glb",
    headers: { origin: "https://coolguy5530.github.io" },
  }),
  invoke(handler, {
    url: "/3d/motions/mot_00_00010.glb",
    headers: { referer: "https://coolguy5530.github.io/hasu-web-reader/" },
  }),
]);
assert.equal(r1.status, 302);
assert.equal(r2.status, 302);
assert.equal(signCalls, 1);

// pjsk/ is served without a key
const pjskPublic = await invoke(handler, {
  url: "/pjsk/models.json",
  headers: { origin: "https://coolguy5530.github.io" },
});
assert.equal(pjskPublic.status, 302);
assert.equal(
  pjskPublic.headers["location"],
  "https://storage.googleapis.com/hasu-archive-assets/pjsk/models.json?method=GET&call=2"
);

// a key on a public path (a client that still sends one) is ignored: served as the plain path, any key
for (const k of ["super-secret-dev-key", "stale-key"]) {
  const keyed = await invoke(handler, { url: `/_k/${k}/pjsk/models.json`, headers: { origin: "https://coolguy5530.github.io" } });
  assert.equal(keyed.status, 302);
  assert.match(keyed.headers["location"], /\/hasu-archive-assets\/pjsk\/models\.json\?method=GET/);
}

// A protected prefix is blocked without key or with wrong key
const pjskNoKey = await invoke(keyedHandler, {
  url: "/pjsk/models.json",
  headers: { origin: "https://coolguy5530.github.io" },
});
assert.equal(pjskNoKey.status, 403);

const pjskWrongKey = await invoke(keyedHandler, {
  url: "/_k/wrong-key/pjsk/models.json",
  headers: { origin: "https://coolguy5530.github.io" },
});
assert.equal(pjskWrongKey.status, 403);

// ... and allowed with a valid /_k/<key>/, which is stripped from the signed GCS path
const pjskValidKey = await invoke(keyedHandler, {
  url: "/_k/super-secret-dev-key/pjsk/models.json",
  headers: { origin: "https://coolguy5530.github.io" },
});
assert.equal(pjskValidKey.status, 302);
assert.match(pjskValidKey.headers["location"], /^https:\/\/storage\.googleapis\.com\/hasu-archive-assets\/pjsk\/models\.json\?method=GET&call=\d+$/);

// gacha/og/ (the card pages' link previews) is served to a crawler that sends no Origin or Referer, or a foreign one;
// the rest of gacha/ still needs an allowed origin, and a traversal can't reach it through og/
const ogHandler = createSignerHandler({ devAccessKey: "super-secret-dev-key", signUrl, publicPrefixes: ["gacha/og/"] });
// none by default: a signer without PUBLIC_PREFIXES serves nothing without an allowed origin
assert.equal((await invoke(handler, { url: "/gacha/og/1032501.jpg" })).status, 403);
for (const headers of [{}, { referer: "https://www.facebook.com/" }]) {
  const og = await invoke(ogHandler, { url: "/gacha/og/1032501.jpg", headers });
  assert.equal(og.status, 302);
  assert.match(og.headers["location"], /\/hasu-archive-assets\/gacha\/og\/1032501\.jpg\?method=GET/);
}
assert.equal((await invoke(ogHandler, { url: "/gacha/card-full/10325010.webp" })).status, 403);
assert.equal((await invoke(ogHandler, { url: "/gacha/og/../card-full/10325010.webp" })).status, 403);
assert.equal((await invoke(ogHandler, { url: "/gacha/og%2F..%2Fcard-full/10325010.webp" })).status, 403);

// Disallowed prefix still blocked even with valid dev key
const dumpWithKey = await invoke(handler, {
  url: "/_k/super-secret-dev-key/dump/llll-assets-raw.7z",
  headers: { origin: "https://coolguy5530.github.io" },
});
assert.equal(dumpWithKey.status, 403);

// ?v= (the client's directory version) is part of the cache key: a new version is signed afresh,
// the same version is reused, and a malformed one counts as none
assert.equal(parseVersion("/3d/a.glb"), "");
assert.equal(parseVersion("/3d/a.glb?v=ab12cd34"), "ab12cd34");
assert.equal(parseVersion("/3d/a.glb?x=1&v=ab12cd34"), "ab12cd34");
assert.equal(parseVersion("/3d/a.glb?v=../../etc"), "");
assert.equal(parseVersion("/3d/a.glb?v=" + "a".repeat(33)), "");
const before = signCalls;
const v1 = await invoke(handler, { url: "/3d/motions/mot_00_00010.glb?v=aaaa1111", headers: { origin: "https://coolguy5530.github.io" } });
const v1again = await invoke(handler, { url: "/3d/motions/mot_00_00010.glb?v=aaaa1111", headers: { origin: "https://coolguy5530.github.io" } });
const v2 = await invoke(handler, { url: "/3d/motions/mot_00_00010.glb?v=bbbb2222", headers: { origin: "https://coolguy5530.github.io" } });
assert.equal(v1.status, 302);
assert.equal(v2.status, 302);
assert.equal(signCalls - before, 2);
assert.equal(v1.headers.location, v1again.headers.location);
assert.notEqual(v1.headers.location, v2.headers.location);

// Versioned links: v is signed in (sorted after the X-Goog-* names), dated at the 6-day window's start
// with the 7-day maximum expiry, identical for the whole window, and the 302 never outlives the link
const withV = prepareV4SignInput({
  bucket: "hasu-archive-assets",
  objectKey: "3d/a.glb",
  method: "GET",
  serviceAccountEmail: "signer@hasu-archive.iam.gserviceaccount.com",
  now: new Date("2026-11-27T04:00:00Z"),
  expiresSec: 604800,
  extraQuery: [["v", "ab12cd34"]],
});
assert.ok(withV.canonicalQuery.endsWith("&X-Goog-SignedHeaders=host&v=ab12cd34"));
const day = 86_400_000;
const w = stableWindow(Date.UTC(2026, 11, 9, 5, 0, 0));
assert.equal(w.end - w.start, 6 * day);
assert.equal(w.start % (6 * day), 0);
assert.deepEqual(stableWindow(w.start), w);
assert.deepEqual(stableWindow(w.end - 1), w);
assert.notDeepEqual(stableWindow(w.end), w);

// a window must leave its links valid past its end; bad values fall back to 6 days
assert.equal(parseStableWindowSec(undefined), 6 * 86400);
assert.equal(parseStableWindowSec("abc"), 6 * 86400);
assert.equal(parseStableWindowSec(String(10 * 86400)), 6 * 86400);
assert.equal(parseStableWindowSec(String(86400)), 86400);

let clockMs = w.start + 3 * day; // mid-window
const seen = [];
const stable = createSignerHandler({
  clock: () => clockMs,
  signUrl: async (req) => {
    seen.push(req);
    return `https://storage.googleapis.com/${req.bucket}/${req.objectKey}?d=${req.now?.toISOString() ?? "now"}&v=${req.extraQuery?.[0]?.[1] ?? ""}`;
  },
});
const ask = (url) => invoke(stable, { url, headers: { origin: "https://coolguy5530.github.io" } });
const sv1 = await ask("/live/x/index.json?v=aaaa1111");
const sv1b = await ask("/live/x/index.json?v=aaaa1111");
assert.equal(sv1.headers.location, sv1b.headers.location);
assert.equal(seen.length, 1);
assert.equal(seen[0].expiresSec, 604800);
assert.deepEqual(seen[0].extraQuery, [["v", "aaaa1111"]]);
assert.equal(seen[0].now.getTime(), w.start);
assert.equal(sv1.headers["cache-control"], "private, max-age=86400"); // 4 days of link left
// two versions alternating (a new page and an old tab) don't re-sign each other's links
await ask("/live/x/index.json?v=bbbb2222");
await ask("/live/x/index.json?v=aaaa1111");
await ask("/live/x/index.json?v=bbbb2222");
assert.equal(seen.length, 2);
// near the window's end the 302 is capped an hour before the link expires (a day left)
clockMs = w.end - 60_000;
const late = await ask("/live/x/index.json?v=aaaa1111");
assert.equal(late.headers.location, sv1.headers.location);
const lateAge = Number(/max-age=(\d+)/.exec(late.headers["cache-control"])[1]);
assert.ok(lateAge <= 86400 - 3600 + 60 && lateAge > 0, `late 302 max-age ${lateAge}`);
// the next window signs a new link, dated at its start
clockMs = w.end + 1000;
const next = await ask("/live/x/index.json?v=aaaa1111");
assert.notEqual(next.headers.location, sv1.headers.location);
assert.equal(seen.at(-1).now.getTime(), w.end);
// unversioned: dated now, 1-hour links, 15-min 302
const unv = await ask("/live/x/other.json");
assert.equal(unv.headers["cache-control"], "private, max-age=900");
assert.equal(seen.at(-1).now, undefined);

// 5. Share uploads: extra signed headers join host in SignedHeaders (sorted, lowercase), and the
// default (no extra headers) canonical request is exactly what it was
const getInput = prepareV4SignInput({
  bucket: "hasu-archive-assets",
  objectKey: "3d/a.glb",
  method: "GET",
  serviceAccountEmail: "signer@hasu-archive.iam.gserviceaccount.com",
  now: new Date("2026-11-27T04:00:00Z"),
  expiresSec: 3600,
});
assert.ok(getInput.canonicalRequest.endsWith("\nhost:storage.googleapis.com\n\nhost\nUNSIGNED-PAYLOAD"));
assert.ok(getInput.canonicalQuery.includes("X-Goog-SignedHeaders=host"));
const putInput = prepareV4SignInput({
  bucket: "hasu-web-reader-share",
  objectKey: "s/abc.mp4",
  method: "PUT",
  serviceAccountEmail: "signer@hasu-archive.iam.gserviceaccount.com",
  now: new Date("2026-11-27T04:00:00Z"),
  expiresSec: 600,
  extraHeaders: [["x-goog-content-length-range", "0,15000000"], ["Content-Type", "video/mp4"]],
});
assert.ok(putInput.canonicalQuery.includes("X-Goog-SignedHeaders=content-type%3Bhost%3Bx-goog-content-length-range"));
assert.ok(
  putInput.canonicalRequest.includes(
    "content-type:video/mp4\nhost:storage.googleapis.com\nx-goog-content-length-range:0,15000000\n\ncontent-type;host;x-goog-content-length-range\n"
  )
);

// 6. Cloud CDN signed URLs (SIGNING_MODE=cdn). Vectors from Google's Python sample on
// cloud.google.com/cdn/docs/using-signed-urls (2026-12-10) with the example key of its PHP sample,
// expiring 2026-12-15T00:00:00Z (.inspect-tmp/cdn/google_sample.py, not committed)
const exampleKey = "wpLL7f4VB9RNe_WI0BBGmA==";
const exampleExpires = Date.UTC(2026, 11, 15) / 1000;
assert.equal(
  signCdnUrl("https://cdn.example.com/live/fes-20251031/audio.m4a?v=ab12cd34", "test-key", Buffer.from(exampleKey, "base64url"), exampleExpires),
  "https://cdn.example.com/live/fes-20251031/audio.m4a?v=ab12cd34&Expires=1797292800&KeyName=test-key&Signature=uoj-UF2ltJvitmXIflLAp5hbymQ="
);
const cdnSign = createCdnSigner({ baseUrl: "https://cdn.example.com/", keyName: "test-key", key: exampleKey });
assert.equal(
  await cdnSign({
    bucket: "hasu-archive-assets",
    objectKey: "story/voice/vo_adv_10300101_0001_m1031_01@kaho.webm",
    method: "GET",
    now: new Date((exampleExpires - 3600) * 1000),
    expiresSec: 3600,
  }),
  "https://cdn.example.com/story/voice/vo_adv_10300101_0001_m1031_01%40kaho.webm?Expires=1797292800&KeyName=test-key&Signature=4Vd9xej0NG2jkj57CDlA1MqoufU="
);
// a versioned link (the handler's stable window): v before Expires, dated at the window's start
assert.match(
  await cdnSign({ objectKey: "3d/a.glb", now: new Date(w.start), expiresSec: 604800, extraQuery: [["v", "ab12cd34"]] }),
  new RegExp(`^https://cdn\\.example\\.com/3d/a\\.glb\\?v=ab12cd34&Expires=${w.start / 1000 + 604800}&KeyName=test-key&Signature=[A-Za-z0-9_-]{27}=$`)
);
// bad settings fail at startup; the default mode is gcs
assert.throws(() => createCdnSigner({ baseUrl: "", keyName: "k", key: exampleKey }), /CDN_BASE_URL/);
assert.throws(() => createCdnSigner({ baseUrl: "https://cdn.example.com/assets", keyName: "k", key: exampleKey }), /CDN_BASE_URL/);
assert.throws(() => createCdnSigner({ baseUrl: "https://cdn.example.com", keyName: "", key: exampleKey }), /CDN_KEY_NAME/);
assert.throws(() => createCdnSigner({ baseUrl: "https://cdn.example.com", keyName: "k", key: "short" }), /CDN_SIGNING_KEY/);
assert.throws(() => createUrlSigner({ SIGNING_MODE: "cdn" }), /CDN_BASE_URL/);
assert.throws(() => createUrlSigner({ SIGNING_MODE: "gcs-v2" }), /SIGNING_MODE/);
const fakeGcs = async ({ objectKey }) => `https://storage.googleapis.com/hasu-archive-assets/${objectKey}?X-Goog-Signature=x`;
assert.equal(createUrlSigner({}, { gcs: fakeGcs }), fakeGcs);
// cdn mode: versioned requests go to the CDN, unversioned ones keep GCS links (nothing would bust 7 days of CDN cache)
const mixed = createUrlSigner(
  { SIGNING_MODE: "cdn", CDN_BASE_URL: "https://cdn.example.com", CDN_KEY_NAME: "test-key", CDN_SIGNING_KEY: exampleKey },
  { gcs: fakeGcs }
);
assert.match(await mixed({ objectKey: "3d/a.glb", now: new Date(w.start), expiresSec: 604800, extraQuery: [["v", "ab12cd34"]] }), /^https:\/\/cdn\.example\.com\/3d\/a\.glb\?v=ab12cd34&Expires=/);
assert.match(await mixed({ objectKey: "3d/a.glb", method: "GET" }), /^https:\/\/storage\.googleapis\.com\//);

// 6b. URL-prefix signatures (GET /sign-prefixes). Vectors from Google's sign_url_prefix sample (same page, 2026-12-20) with
// the key and expiry above (.inspect-tmp/prefix-sign/google_sample.py, not committed)
const exampleKeyBytes = Buffer.from(exampleKey, "base64url");
assert.equal(
  signCdnPrefix("https://cdn.example.com/3d/", "test-key", exampleKeyBytes, exampleExpires),
  "URLPrefix=aHR0cHM6Ly9jZG4uZXhhbXBsZS5jb20vM2Qv&Expires=1797292800&KeyName=test-key&Signature=wWTk5-D5NMfVgfSDFkGndx5PAV8="
);
assert.equal(
  signCdnPrefix("https://cdn.example.com/live/", "test-key", exampleKeyBytes, exampleExpires),
  "URLPrefix=aHR0cHM6Ly9jZG4uZXhhbXBsZS5jb20vbGl2ZS8=&Expires=1797292800&KeyName=test-key&Signature=O4EC7zrz0_sY7En9JTueULYxsxw="
);
assert.equal(
  cdnSign.prefixes.sign("3d/", new Date((exampleExpires - 3600) * 1000), 3600),
  signCdnPrefix("https://cdn.example.com/3d/", "test-key", exampleKeyBytes, exampleExpires)
);
assert.equal(mixed.prefixes.base, "https://cdn.example.com");
assert.equal(createUrlSigner({}, { gcs: fakeGcs }).prefixes, undefined);
// only "/"-ended prefixes, none overlapping a protected one
assert.deepEqual(signablePrefixes(["3d/", "assets/", "pjsk", "story/"], ["story/x/"]), ["3d/", "assets/"]);
assert.deepEqual(signablePrefixes(["3d/", "/"], []), ["3d/"]);
// the endpoint: one answer per window (dated at its start, like the versioned links), cached until the window ends
let pClock = w.start + 3 * day;
const prefixHandler = createSignerHandler({ signUrl: mixed, clock: () => pClock, protectedPrefixes: ["pjsk/"] });
const askPrefixes = (headers = { origin: "https://coolguy5530.github.io" }, method = "GET") =>
  invoke(prefixHandler, { method, url: "/sign-prefixes", headers });
const p1 = await askPrefixes();
assert.equal(p1.status, 200);
assert.equal(p1.headers["access-control-allow-origin"], "*");
const p1body = JSON.parse(p1.body);
assert.equal(p1body.base, "https://cdn.example.com");
assert.equal(p1body.expires, w.start / 1000 + 604800);
assert.equal("renew" in p1body, false);
assert.deepEqual(Object.keys(p1body.prefixes), ["3d/", "assets/", "bgm/", "gacha/", "live/", "sound/", "story/"]); // not pjsk/ (protected)
assert.equal(p1body.prefixes["3d/"], signCdnPrefix("https://cdn.example.com/3d/", "test-key", exampleKeyBytes, p1body.expires));
assert.equal(p1.headers["cache-control"], "private, max-age=3600"); // pages ask on every load: an hour at most
pClock += 3600_000;
assert.equal((await askPrefixes()).body, p1.body); // the same all window
pClock = w.end - 600_000;
assert.equal((await askPrefixes()).headers["cache-control"], "private, max-age=600"); // never past the window
pClock = w.end + 1000;
assert.notEqual(JSON.parse((await askPrefixes()).body).prefixes["3d/"], p1body.prefixes["3d/"]);
assert.equal((await askPrefixes({}, "GET")).status, 403); // no Origin
assert.equal((await askPrefixes(undefined, "HEAD")).body, "");
const gcsOnly = createSignerHandler({ signUrl: fakeGcs });
assert.equal((await invoke(gcsOnly, { url: "/sign-prefixes", headers: { origin: "http://localhost" } })).status, 404);
// a versioned redirect under a signed prefix goes to the page's own direct link (one HTTP cache entry either way);
// unversioned and unsigned-prefix ones keep their links
pClock = w.start + 3 * day;
const viaPrefix = await invoke(prefixHandler, { url: "/story/voice/vo_adv_1@kaho.webm?v=ab12cd34", headers: { origin: "https://coolguy5530.github.io" } });
assert.equal(viaPrefix.status, 302);
assert.equal(viaPrefix.headers.location, `https://cdn.example.com/story/voice/vo_adv_1%40kaho.webm?v=ab12cd34&${p1body.prefixes["story/"]}`);
assert.equal(viaPrefix.headers["cache-control"], "private, max-age=86400");
assert.match((await invoke(prefixHandler, { url: "/3d/a.glb", headers: { origin: "http://localhost" } })).headers.location, /^https:\/\/storage\.googleapis\.com\//);
// PREFIX_SIGNING=off: 404 (pages drop their signatures), per-file links unchanged
assert.deepEqual(["off", "OFF", "false", "0", "no", " Off "].map(prefixSigningOff), [true, true, true, true, true, true]);
assert.deepEqual(["on", "", undefined, "yes"].map(prefixSigningOff), [false, false, false, false]);
const prefixOff = createSignerHandler({ signUrl: mixed, prefixSigning: "False" });
assert.equal((await invoke(prefixOff, { url: "/sign-prefixes", headers: { origin: "http://localhost" } })).status, 404);
const offLink = await invoke(prefixOff, { url: "/3d/a.glb?v=ab12cd34", headers: { origin: "http://localhost" } });
assert.match(offLink.headers.location, /^https:\/\/cdn\.example\.com\/3d\/a\.glb\?v=ab12cd34&Expires=/); // the per-file link

// 6c. r2 mode (#753): plain links to R2's public domain, unversioned ones too; /sign-prefixes names it with empty signatures
assert.throws(() => createUrlSigner({ SIGNING_MODE: "r2" }), /R2_BASE_URL/);
assert.throws(() => createUrlSigner({ SIGNING_MODE: "r2", R2_BASE_URL: "http://assets.example.com" }), /R2_BASE_URL/);
assert.throws(() => createUrlSigner({ SIGNING_MODE: "r2", R2_BASE_URL: "https://assets.example.com/x" }), /R2_BASE_URL/);
const r2Linker = createUrlSigner({ SIGNING_MODE: "r2", R2_BASE_URL: "https://assets.example.com/" }, { gcs: fakeGcs });
assert.equal(await r2Linker({ objectKey: "story/voice/vo_1@kaho.webm", extraQuery: [["v", "ab12cd34"]] }), "https://assets.example.com/story/voice/vo_1%40kaho.webm?v=ab12cd34");
assert.equal(await r2Linker({ objectKey: "3d/a.glb", method: "GET" }), "https://assets.example.com/3d/a.glb");
assert.equal(r2Linker.prefixes.base, "https://assets.example.com");
// dev-key prefixes keep signed GCS links (not mirrored; public on R2)
const r2Keyed = createUrlSigner({ SIGNING_MODE: "r2", R2_BASE_URL: "https://assets.example.com", PROTECTED_PREFIXES: "pjsk/" }, { gcs: fakeGcs });
assert.match(await r2Keyed({ objectKey: "pjsk/x.glb", extraQuery: [["v", "1"]] }), /^https:\/\/storage\.googleapis\.com\//);
assert.equal(await r2Keyed({ objectKey: "3d/x.glb", extraQuery: [["v", "1"]] }), "https://assets.example.com/3d/x.glb?v=1");
const r2Handler = createSignerHandler({ signUrl: r2Linker, clock: () => w.start + 3 * day });
const r2Answer = JSON.parse((await invoke(r2Handler, { url: "/sign-prefixes", headers: { origin: "https://coolguy5530.github.io" } })).body);
assert.equal(r2Answer.base, "https://assets.example.com");
assert.deepEqual(Object.values(r2Answer.prefixes), Array(Object.keys(r2Answer.prefixes).length).fill(""));
const r2Versioned = await invoke(r2Handler, { url: "/story/voice/vo_1@kaho.webm?v=ab12cd34", headers: { origin: "https://coolguy5530.github.io" } });
assert.equal(r2Versioned.headers.location, "https://assets.example.com/story/voice/vo_1%40kaho.webm?v=ab12cd34"); // no stray "&"
const r2Plain = await invoke(r2Handler, { url: "/3d/a.glb", headers: { origin: "http://localhost" } });
assert.equal(r2Plain.headers.location, "https://assets.example.com/3d/a.glb");
assert.equal(r2Plain.headers["cache-control"], "private, max-age=900");

// 7. Load reports (#197): known fields only, clamped; localhost and foreign origins dropped; a cap per minute
const report = {
  v: 1, page: "story", id: "103-ep1-part1", outcome: "shown", ms: 4321.6, ttfb: 180,
  kinds: { costume: { n: 3, ms: 2100, end: 3900, bytes: 52_000_000 }, bogus: { n: 1 }, motion: { n: 0 } },
  astc: true, device: "phone", os: "ios", vw: 390, vh: 844, dpr: 3, net: "4g", mem: 4,
  stalls: 1, stallMs: 800, netStalls: 0,
  ip: "203.0.113.9", userAgent: "Mozilla/5.0 (iPhone…)", url: "https://coolguy5530.github.io/?story=x",
};
const clean = sanitizeLoadReport(report);
assert.equal(clean.ms, 4322);
assert.deepEqual(clean.kinds, { costume: { n: 3, ms: 2100, end: 3900, bytes: 52_000_000 } });
assert.equal("ip" in clean || "userAgent" in clean || "url" in clean, false);
assert.equal(sanitizeLoadReport({ ...report, net: undefined }).net, "unknown");
assert.equal(sanitizeLoadReport({ ...report, id: "../../etc" }).id, undefined);
assert.equal(sanitizeLoadReport({ ...report, device: "<script>" }).device, "desktop");
assert.equal(sanitizeLoadReport({ ...report, ms: -1 }), null);
assert.equal(sanitizeLoadReport({ ...report, page: "admin" }), null);
assert.equal(sanitizeLoadReport({ ...report, v: 2 }), null);
assert.equal(sanitizeLoadReport({ ...report, outcome: "hidden" }).outcome, "hidden");
assert.equal(sanitizeLoadReport({ ...report, outcome: "gone" }), null);
assert.equal(sanitizeLoadReport({ ...report, bytesFrom: "timing" }).bytesFrom, "timing");
assert.equal(sanitizeLoadReport({ ...report, bytesFrom: "guess" }).bytesFrom, undefined);
assert.equal(sanitizeLoadReport({ ...report, ms: 9e9 }).ms, 600_000);
// pages that ended without closing (src/tabEnds.ts), the navigation type and the browser family
assert.equal(clean.browser, undefined);
assert.equal(clean.ended, undefined);
const withEnds = sanitizeLoadReport({
  ...report, nav: "back_forward", browser: "safari",
  ended: [
    { how: "killed", page: "story", id: "105-ep6-part6", line: 86, parts: 2, ranS: 1260.4, gapS: 3, heapMB: 900, ua: "x" },
    { how: "exploded", page: "story" },
    { how: "discarded", page: "live", id: "../x", ranS: -5 },
    ...Array.from({ length: 10 }, () => ({ how: "killed-hidden", page: "story" })),
  ],
});
assert.equal(withEnds.nav, "back_forward");
assert.equal(withEnds.browser, "safari");
assert.deepEqual(withEnds.ended[0], { how: "killed", page: "story", id: "105-ep6-part6", line: 86, parts: 2, ranS: 1260, gapS: 3, heapMB: 900 });
assert.deepEqual(withEnds.ended[1], { how: "discarded", page: "live" });
assert.equal(withEnds.ended.length, 4); // the first 5 sent, one not an end
assert.equal(sanitizeLoadReport({ ...report, nav: "teleport", browser: "netscape", ended: "x" }).nav, undefined);
assert.equal(sanitizeLoadReport({ ...report, browser: "netscape" }).browser, undefined);
assert.equal(sanitizeLoadReport({ ...report, ended: [{ how: "bogus", page: "story" }] }).ended, undefined);

const logged = [];
let reportNow = 0;
const reportHandler = createSignerHandler({
  signUrl,
  loadReport: createLoadReportHandler({
    allowedHosts: ["coolguy5530.github.io", "localhost"],
    maxPerMin: 2,
    log: (e) => logged.push(e),
    clock: () => reportNow,
  }),
});
const post = (body, origin = "https://coolguy5530.github.io") =>
  invoke(reportHandler, { method: "POST", url: "/load-report", headers: { origin }, body });
assert.equal((await post(JSON.stringify(report))).status, 204);
assert.equal(logged.length, 1);
assert.equal(logged[0].event, "load-report");
assert.equal(logged[0].site, "coolguy5530.github.io");
assert.equal(logged[0].severity, "INFO");
assert.equal(logged[0].ip, undefined);
assert.equal((await post(JSON.stringify(report), "http://localhost:5173")).status, 204); // ignored
assert.equal((await post(JSON.stringify(report), "https://evil.example.com")).status, 403);
assert.equal((await post("not json")).status, 204);
assert.equal((await post("x".repeat(5000))).status, 413);
assert.equal(logged.length, 1);
await post(JSON.stringify(report)); // 2nd this minute: kept
await post(JSON.stringify(report)); // 3rd: over the cap
assert.equal(logged.length, 2);
reportNow += 60_000;
await post(JSON.stringify(report));
assert.equal(logged.length, 3);
// each end its own tab-end event, with the visitor's classes; the report keeps the count
reportNow += 60_000;
logged.length = 0;
await post(JSON.stringify({ ...report, browser: "safari", nav: "back_forward", ended: [{ how: "killed", page: "story", id: "105-ep6-part6", ranS: 600, gapS: 2 }, { how: "killed-hidden", page: "live", ranS: 30, gapS: 900 }] }));
assert.equal(logged.length, 3);
assert.equal(logged[0].event, "load-report");
assert.equal(logged[0].ends, 2);
assert.equal(logged[0].ended, undefined);
assert.deepEqual(
  { ...logged[1], message: undefined },
  { severity: "INFO", site: "coolguy5530.github.io", message: undefined, event: "tab-end", how: "killed", page: "story", id: "105-ep6-part6", ranS: 600, gapS: 2, device: "phone", os: "ios", browser: "safari", nav: "back_forward" }
);
assert.equal(logged[2].how, "killed-hidden");
assert.equal(logged[2].page, "live");
// a client that drops mid-body: no reply, no unhandled rejection
const broken = { method: "POST", url: "/load-report", headers: { origin: "https://coolguy5530.github.io" }, async *[Symbol.asyncIterator]() {
  yield Buffer.from("{");
  throw Object.assign(new Error("aborted"), { code: "ECONNRESET" });
} };
await reportHandler(broken, { writeHead() { throw new Error("no reply expected"); }, end() {} });
assert.equal(logged.length, 3);
// GET /load-report is an asset path, not a report: refused as an unknown prefix
assert.equal((await invoke(reportHandler, { url: "/load-report", headers: { origin: "https://coolguy5530.github.io" } })).status, 403);

// 8. Read reports: how far a part was read, per page load (`s`); clamped to the part's lines
const read = { v: 1, s: "a1b2c3d4", n: 2, part: "103-ep1-part1", lines: 120, start: 1, max: 80, last: 79, secs: 412, device: "phone", os: "ios", url: "x" };
assert.deepEqual(sanitizeReadReport(read), { s: "a1b2c3d4", n: 2, part: "103-ep1-part1", lines: 120, start: 1, max: 80, last: 79, secs: 412, device: "phone", os: "ios" });
assert.equal(sanitizeReadReport({ ...read, max: 500 }).max, 120);
assert.equal(sanitizeReadReport({ ...read, s: "persistent-user-id" }), null);
assert.equal(sanitizeReadReport({ ...read, part: "../x" }), null);
assert.equal(sanitizeReadReport({ ...read, lines: 0 }), null);

// gacha reports (#156): loads and waits by kind, unknown kinds and fields dropped, histograms of the right length only
const gacha = {
  v: 1, page: "gacha", s: "z9y8x7w6", n: 1, secs: 95, pulls: 2, cards: 11, device: "phone", os: "android", browser: "chrome", net: "4g", ua: "dropped",
  loads: { bgm: { n: 3, ok: 3, bytes: 2_500_000, h: [0, 1, 1, 1, 0, 0, 0, 0] }, card: { n: 11, ok: 10, err: 1, h: [1, 2] }, bogus: { n: 9 } },
  waits: { pull: { n: 2, shown: 1, h: [1, 0, 0, 0, 1, 0, 0, 0] }, nope: { n: 1 } },
};
assert.deepEqual(sanitizeGachaReport(gacha), {
  page: "gacha", s: "z9y8x7w6", n: 1, secs: 95, pulls: 2, cards: 11,
  loads: { bgm: { n: 3, ok: 3, bytes: 2_500_000, h: [0, 1, 1, 1, 0, 0, 0, 0] }, card: { n: 11, ok: 10, err: 1 } },
  waits: { pull: { n: 2, shown: 1, h: [1, 0, 0, 0, 1, 0, 0, 0] } },
  device: "phone", os: "android", browser: "chrome", net: "4g",
});
assert.equal(sanitizeGachaReport({ ...gacha, s: "not-a-tag" }), null);
assert.equal(sanitizeGachaReport({ ...gacha, page: "story" }), null);
const readLogged = [];
const readHandler = createSignerHandler({
  signUrl,
  readReport: createReadReportHandler({ allowedHosts: ["coolguy5530.github.io"], log: (e) => readLogged.push(e) }),
});
const readRes = await invoke(readHandler, { method: "POST", url: "/read-report", headers: { origin: "https://coolguy5530.github.io" }, body: JSON.stringify(read) });
assert.equal(readRes.status, 204);
assert.equal(readLogged[0].event, "read-report");
assert.equal(readLogged[0].message, "read-report 103-ep1-part1 80/120 lines, 412 s");
// the report routes share one cap
const both = [];
const shared = createReportLimit(2, () => 0);
const bothHandler = createSignerHandler({
  signUrl,
  loadReport: createLoadReportHandler({ allowedHosts: ["coolguy5530.github.io"], log: (e) => both.push(e), allow: shared }),
  readReport: createReadReportHandler({ allowedHosts: ["coolguy5530.github.io"], log: (e) => both.push(e), allow: shared }),
  viewerReport: createViewerReportHandler({ allowedHosts: ["coolguy5530.github.io"], log: (e) => both.push(e), allow: shared }),
});
for (const [url, body] of [["/load-report", report], ["/read-report", read], ["/viewer-report", { page: "characters" }]]) {
  await invoke(bothHandler, { method: "POST", url, headers: { origin: "https://coolguy5530.github.io" }, body: JSON.stringify(body) });
}
assert.deepEqual(both.map((e) => e.event), ["load-report", "read-report"]);

// 8b. Viewer reports: one visit to the character viewer; counts clamped to 0..1000, unknown keys dropped, WARNING when
// something failed or crashed
const viewer = {
  page: "characters", device: "phone", secs: 312.4,
  bg: { story: 3, room: 1, transparent: 0, none: 0, own: 2, sparkles: 9 },
  ownUploads: 2,
  fails: { background: 0, room: 0, ownOpen: 0, ownStore: 0, sceneSave: 0, sceneLoad: 0 },
  crash: null, url: "https://x.example/?id=1", ua: "Safari",
};
const cleanViewer = {
  page: "characters", device: "phone", secs: 312,
  bg: { story: 3, room: 1, transparent: 0, none: 0, own: 2 },
  ownUploads: 2,
  fails: { background: 0, room: 0, ownOpen: 0, ownStore: 0, sceneSave: 0, sceneLoad: 0 },
  crash: null,
};
assert.deepEqual(sanitizeViewerReport(viewer), cleanViewer);
assert.equal(sanitizeViewerReport({ ...viewer, page: "story" }), null);
assert.equal(sanitizeViewerReport("x"), null);
const odd = sanitizeViewerReport({ page: "characters", device: "fridge", bg: { story: -4, room: 1e9, own: "5" }, fails: { room: 2.6 }, ownUploads: Infinity, crash: 42 });
assert.equal(odd.device, "desktop");
assert.equal(odd.secs, undefined);
assert.deepEqual(odd.bg, { story: 0, room: 1000, transparent: 0, none: 0, own: 0 });
assert.equal(odd.fails.room, 3);
assert.equal(odd.ownUploads, 0);
assert.equal(odd.crash, null);
assert.equal(cleanCrash("TypeError: x is undefined\n    at https://h.example/a.js:1:2"), "TypeError: x is undefined");
assert.equal(cleanCrash("Failed to load https://h.example/a.png?token=s3cret now"), "Failed to load <url> now");
assert.equal(cleanCrash("  "), null);
assert.equal(cleanCrash("e".repeat(500)).length, 200);
assert.equal(cleanCrash("Error: boom\r    at <anonymous>:1:2"), "Error: boom");
assert.equal(cleanCrash("Error: boom\u2028at x"), "Error: boom");
assert.equal(cleanCrash("Failed to fetch /_k/abcd1234/3d/costume/x.glb (404)"), "Failed to fetch <path> (404)");
assert.equal(cleanCrash('Could not decode "IMG_0420 Jane.HEIC"'), 'Could not decode "IMG_0420 <file>"');
assert.equal(cleanCrash("Unexpected data: x, 1 / 2"), "Unexpected data: x, 1 / 2");
assert.equal(cleanCrash("bad data:image/png;base64,AAAA"), "bad <url>");
const viewerLogged = [];
const viewerHandler = createSignerHandler({
  signUrl,
  viewerReport: createViewerReportHandler({ allowedHosts: ["coolguy5530.github.io", "hasu-beta-57nolsptda-uc.a.run.app", "localhost"], log: (e) => viewerLogged.push(e) }),
});
const postViewer = (body, origin = "https://hasu-beta-57nolsptda-uc.a.run.app") =>
  invoke(viewerHandler, { method: "POST", url: "/viewer-report", headers: { origin }, body: typeof body === "string" ? body : JSON.stringify(body) });
assert.equal((await postViewer(viewer)).status, 204);
assert.deepEqual(viewerLogged[0], { severity: "INFO", message: "viewer-report phone 312 s", event: "viewer-report", site: "hasu-beta-57nolsptda-uc.a.run.app", ...cleanViewer });
await postViewer({ ...viewer, fails: { ...viewer.fails, room: 1, sceneSave: 2 } });
assert.equal(viewerLogged[1].severity, "WARNING");
assert.equal(viewerLogged[1].message, "viewer-report phone 312 s, failed: room 1, sceneSave 2");
await postViewer({ ...viewer, crash: "RangeError: Invalid array length" });
assert.equal(viewerLogged[2].severity, "WARNING");
assert.equal(viewerLogged[2].crash, "RangeError: Invalid array length");
assert.equal((await postViewer(viewer, "http://localhost:5173")).status, 204); // ignored
assert.equal((await postViewer(viewer, "https://evil.example.com")).status, 403);
assert.equal((await postViewer(JSON.stringify(viewer) + " ".repeat(5000))).status, 413);
assert.equal(viewerLogged.length, 3);
// past maxWarnPerMin a minute, failure reports are logged as INFO (still counted on the Viewer tab, kept off Events)
const warnLogged = [];
const warnHandler = createViewerReportHandler({ allowedHosts: ["coolguy5530.github.io"], maxWarnPerMin: 2, log: (e) => warnLogged.push(e), clock: () => 0 });
for (let i = 0; i < 3; i++) {
  await invoke(warnHandler, { method: "POST", url: "/viewer-report", headers: { origin: "https://coolguy5530.github.io" }, body: JSON.stringify({ ...viewer, crash: "x" }) });
}
assert.deepEqual(warnLogged.map((e) => e.severity), ["WARNING", "WARNING", "INFO"]);
assert.equal(warnLogged[2].crash, "x");

// 8c. Stage reports: one run of a School Idol Stage live; known fields of known shapes, WARNING when it failed
const stage = {
  v: 1, page: "stage", s: "ab12cd34", n: 3, outcome: "cleared", phase: "live", mode: "standard", stage: 103010101, song: 103102,
  deck: [10115014, 0, 10205014], ace: 10115014, support: 7, lent: false, loadMs: 4210.4, t: 106, songS: 106, secs: 131,
  frames: 7400, slow: 12, long: 1, skipped: false, stars: 2, errors: 0, glLost: false,
  device: "phone", os: "ios", browser: "safari", net: "4g", nav: "navigate", ip: "1.2.3.4", url: "https://x/?invite=y",
};
const cleanStage = {
  page: "stage", s: "ab12cd34", n: 3, outcome: "cleared", phase: "live", mode: "standard", stage: 103010101, song: 103102,
  deck: [10115014, 0, 10205014], ace: 10115014, support: 7, lent: false, loadMs: 4210, t: 106, songS: 106, secs: 131,
  frames: 7400, slow: 12, long: 1, skipped: false, stars: 2, errors: 0, glLost: false,
  device: "phone", os: "ios", browser: "safari", net: "4g", nav: "navigate",
};
assert.deepEqual(sanitizeStageReport(stage), cleanStage);
assert.equal(sanitizeStageReport({ ...stage, outcome: "won" }), null);
assert.equal(sanitizeStageReport({ ...stage, s: "NOPE" }), null);
assert.equal(sanitizeStageReport({ ...stage, page: "characters" }), null);
const oddStage = sanitizeStageReport({ v: 1, page: "stage", s: "zzzzzzzz", outcome: "load-failed", step: "chart", deck: "x", mode: "raid", t: -1, error: "Failed to fetch https://cdn.example/x.json?Signature=abc\nat y" });
assert.deepEqual(oddStage, { page: "stage", s: "zzzzzzzz", n: 0, outcome: "load-failed", step: "chart", error: "Failed to fetch <url>", device: "desktop", os: "other", net: "unknown" });
assert.equal(sanitizeStageReport({ ...stage, step: "chart" }).step, undefined); // a step only on load-failed
assert.equal(sanitizeStageReport({ ...stage, deck: Array(60).fill(5) }).deck.length, 40);
const stageLogged = [];
const stageHandler = createStageReportHandler({ allowedHosts: ["hasu-beta-57nolsptda-uc.a.run.app"], log: (e) => stageLogged.push(e) });
const postStage = (body) =>
  invoke(stageHandler, { method: "POST", url: "/stage-report", headers: { origin: "https://hasu-beta-57nolsptda-uc.a.run.app" }, body: JSON.stringify(body) });
assert.equal((await postStage(stage)).status, 204);
assert.deepEqual(stageLogged[0], { severity: "INFO", message: "stage-report cleared stage 103010101 song 103102 at 106 s", event: "stage-report", site: "hasu-beta-57nolsptda-uc.a.run.app", ...cleanStage });
await postStage({ ...stage, outcome: "killed", t: 40 });
assert.equal(stageLogged[1].severity, "WARNING");
await postStage({ ...stage, outcome: "left", errors: 2, error: "TypeError: x is undefined" });
assert.equal(stageLogged[2].severity, "WARNING");
assert.equal(stageLogged[2].message, "stage-report left stage 103010101 song 103102 at 106 s: TypeError: x is undefined");
await postStage({ ...stage, outcome: "retired", glLost: true });
assert.equal(stageLogged[3].severity, "WARNING");
// a run's resends while it plays (its start, each hide) don't warn again: only its last word does
await postStage({ ...stage, outcome: "playing", errors: 1, error: "x" });
assert.equal(stageLogged[4].severity, "INFO");
await postStage({ ...stage, outcome: "killed", phase: "loading", t: undefined });
assert.equal(stageLogged[5].message, "stage-report killed while loading stage 103010101 song 103102");
assert.equal(sanitizeStageReport({ ...stage, phase: "paused" }).phase, undefined);
// a beta Preview's reports pass the "*" entry too (loadReport.mjs hostMatcher)
{
  const previewStage = createStageReportHandler({ allowedHosts: ["*-hasu-beta.hasu-archive.workers.dev"], log: () => {} });
  const post = (origin) => invoke(previewStage, { method: "POST", url: "/stage-report", headers: { origin }, body: JSON.stringify(stage) });
  assert.equal((await post("https://pr-7-hasu-beta.hasu-archive.workers.dev")).status, 204);
  assert.equal((await post("https://pr-7-hasu-beta.elsewhere.workers.dev")).status, 403);
}
// the route is on the signer
const routed = [];
const stageSigner = createSignerHandler({
  signUrl,
  stageReport: createStageReportHandler({ allowedHosts: ["coolguy5530.github.io"], log: (e) => routed.push(e) }),
});
assert.equal((await invoke(stageSigner, { method: "POST", url: "/stage-report", headers: { origin: "https://coolguy5530.github.io" }, body: JSON.stringify(stage) })).status, 204);
assert.equal(routed.length, 1);

// 9. Karaoke fixes (#113): checked against the live's own karaoke.json and members, stored for review, nothing about
// the sender kept
/** An in-memory bucket with generations, as ../shared/gcp.mjs createStorage behaves. */
function memStorage() {
  const objects = new Map();
  let gen = 1;
  return {
    objects,
    async getJson(name) {
      const o = objects.get(name);
      return o ? { data: JSON.parse(o.body), generation: String(o.gen) } : null;
    },
    async put(name, body, _type, { ifGenerationMatch } = {}) {
      const cur = objects.get(name);
      if (ifGenerationMatch != null && String(ifGenerationMatch) !== String(cur ? cur.gen : 0)) throw Object.assign(new Error("412"), { status: 412 });
      objects.set(name, { body, gen: ++gen });
      return { name };
    },
    async list(prefix) {
      return [...objects.keys()].filter((n) => n.startsWith(prefix)).sort().map((name) => ({ name }));
    },
  };
}
const mora = (t, r = "a") => ({ t, d: 0.2, r });
const karaokeJson = {
  songs: [{
    songId: 675, titleJa: "月夜見海月", titleEn: "Tsukuyomi Kurage", start: 184.55, end: 432.99,
    lines: [
      { s: 207.21, e: 214.31, c: [1021], runs: [{ k: "水", m: [mora(207.61, "mi"), mora(207.81, "zu")] }, { k: "の", post: "　", m: [mora(208.01, "no")] }] },
      { s: 215, e: 216, c: [1022], runs: [{ k: "Just do it", m: [mora(215.4)] }] },
      { s: 217.5, e: 218.5, c: [1023], runs: [{ k: "Just do it", m: [mora(217.9)] }] },
    ],
  }],
};
const indexJson = { members: [{ characterId: 1021, name: "Kozue" }, { characterId: 1022, name: "Tsuzuri" }, { characterId: 1023, name: "Megumi" }] };
let assetReads = 0;
const liveLines = createLiveLines(async (path) => {
  assetReads++;
  return path === "live/fes-20241028/karaoke.json" ? karaokeJson : path === "live/fes-20241028/index.json" ? indexJson : null;
});
const fixBucket = memStorage();
const fixLogs = [];
let limitOk = true;
const fixHandler = createSignerHandler({
  signUrl,
  karaokeFix: createKaraokeFixHandler({ allowedHosts: ["coolguy5530.github.io"], liveLines, store: createFixStore(fixBucket), allow: () => limitOk, log: (e) => fixLogs.push(e) }),
});
const postFix = (body, headers = { origin: "https://coolguy5530.github.io" }) =>
  invoke(fixHandler, { method: "POST", url: "/karaoke-fix", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
const timing = { v: 1, live: "fes-20241028", s: 207.21, text: "水の　", kind: "time", to: 207.31, t: 209.4, note: "starts\u0000 before\n her  voice", device: "phone", os: "ios", ua: "kept out" };

const ok = await postFix(timing);
assert.equal(ok.status, 201, ok.body);
const [stored] = [...fixBucket.objects.values()].map((o) => JSON.parse(o.body));
assert.equal(stored.id, JSON.parse(ok.body).id);
assert.equal(stored.status, "new");
assert.deepEqual(stored.line, { s: 207.21, e: 214.31, t0: 207.61, c: [1021], text: "水の　", n: 0, prevSame: null, nextSame: null });
assert.equal(stored.to, 207.31);
assert.equal(stored.note, "starts before her voice", "control characters and runs of spaces cleaned");
assert.equal(stored.ua, undefined, "unknown fields dropped");
assert.deepEqual(stored.names, { 1021: "Kozue" });
assert.equal(fixLogs[0].event, "karaoke-fix");
assert.equal(JSON.stringify(fixLogs).includes("starts"), false, "the note isn't logged");
// a singer fix: members of this live only, and not what it is now
assert.equal((await postFix({ ...timing, kind: "singers", c: [1023, 1022] })).status, 201);
assert.deepEqual([...fixBucket.objects.values()].map((o) => JSON.parse(o.body)).at(-1).c, [1022, 1023]);
assert.equal((await postFix({ ...timing, kind: "singers", c: [1041] })).status, 400);
assert.equal((await postFix({ ...timing, kind: "singers", c: [1021] })).status, 400);
// the second "Just do it" is n 1, and can't be moved past the first or the third
const jdi = { ...timing, s: 217.5, text: "Just do it" };
assert.equal((await postFix({ ...jdi, to: 217.0 })).status, 201);
assert.equal([...fixBucket.objects.values()].map((o) => JSON.parse(o.body)).at(-1).line.n, 1);
assert.equal((await postFix({ ...jdi, to: 215.3 })).status, 400);
assert.deepEqual([...fixBucket.objects.values()].map((o) => JSON.parse(o.body)).at(-1).line.prevSame, 215.4, "the bounds go with the report");
// timing: at most 3 s, and an actual change
assert.equal((await postFix({ ...timing, to: 211 })).status, 400);
assert.equal((await postFix({ ...timing, to: 207.62 })).status, 400);
// a line that isn't there (the lyrics changed), a live without lyrics, junk
assert.equal((await postFix({ ...timing, text: "水の" })).status, 409);
assert.equal((await postFix({ ...timing, live: "fes-20990101" })).status, 404);
assert.equal((await postFix({ ...timing, live: "../x" })).status, 400);
assert.equal((await postFix("not json")).status, 400);
assert.equal((await postFix({ ...timing, note: "x".repeat(201) })).status, 400);
assert.equal((await postFix({ ...timing, note: "x".repeat(3000) })).status, 413);
assert.equal((await postFix(timing, { origin: "https://evil.example" })).status, 403);
assert.equal((await postFix(timing, {})).status, 403);
// a local page talking to the real signer: refused, nothing stored (a local signer passes ignoredHosts: [])
const storedBefore = fixBucket.objects.size;
const localFix = createSignerHandler({
  signUrl,
  karaokeFix: createKaraokeFixHandler({ allowedHosts: ["localhost"], liveLines, store: createFixStore(fixBucket), allow: () => true, log: () => {} }),
});
assert.equal((await invoke(localFix, { method: "POST", url: "/karaoke-fix", headers: { origin: "http://localhost:5173" }, body: JSON.stringify(timing) })).status, 403);
assert.equal(fixBucket.objects.size, storedBefore);
limitOk = false;
assert.equal((await postFix(timing)).status, 429);
limitOk = true;
assert.equal(assetReads, 4, "one live's two files read once (cached), and the missing live's");
// without a store configured
assert.equal((await invoke(createSignerHandler({ signUrl }), { method: "POST", url: "/karaoke-fix", headers: { origin: "https://coolguy5530.github.io" }, body: "{}" })).status, 503);

assert.equal(cleanNote(" a\tb\u200b c "), "a b c");
assert.equal(cleanNote(5), null);
assert.equal(parseFix({ ...timing, kind: "singers", c: [1.5] }), "who sings it?");
// limits: 20 an hour per sender, 500 a day in all
let nowMs = Date.parse("2026-12-19T10:00:00Z");
const limits = createFixLimits({ perHour: 2, perDay: 3, clock: () => nowMs });
assert.deepEqual([limits("1.1.1.1"), limits("1.1.1.1"), limits("1.1.1.1"), limits("2.2.2.2"), limits("3.3.3.3")], [true, true, false, true, false]);
nowMs += 86_400_000;
assert.equal(limits("1.1.1.1"), true, "a new day, and the hour has passed");
// the client's address: the last that isn't private or Google's front end
assert.equal(clientIp({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }), "203.0.113.9");
assert.equal(clientIp({ "x-forwarded-for": "203.0.113.9, 35.191.2.3" }), "203.0.113.9");
assert.equal(clientIp({}, "10.0.0.1"), "10.0.0.1");

// the review (the admin site's Karaoke tab): accepting one merges the others on the same line and kind
const fixStore = createFixStore(memStorage(), { clock: () => nowMs });
const base = { live: "fes-20241028", songId: 675, songStart: 185, line: { s: 1, e: 2, t0: 1.4, c: [1021], text: "x", n: 0 } };
const a = await fixStore.add({ ...base, kind: "time", to: 1.2 });
const b = await fixStore.add({ ...base, kind: "time", to: 1.1 });
const c = await fixStore.add({ ...base, kind: "singers", c: [] });
assert.equal((await fixStore.review(a, { action: "accept", to: 1.15, by: "me" })).final.to, 1.15);
const byId = Object.fromEntries((await fixStore.reports()).reports.map((r) => [r.id, r]));
assert.equal(byId[b].status, "merged");
assert.equal(byId[b].mergedInto, a);
assert.equal(byId[c].status, "new", "another kind stays to review");
await assert.rejects(fixStore.review(c, { action: "accept", to: 9 }).then(() => fixStore.review(a, { action: "accept", to: 9 })), /more than 3 s/);
assert.equal((await fixStore.review(a, { action: "reopen" })).status, "new");
assert.equal((await fixStore.reports()).reports.find((r) => r.id === b).status, "new", "reopening puts what it merged back to review");
// an adjusted time can't pass the same words sung again; the admin's group limits the merge to the ids it shows
const d = await fixStore.add({ ...base, line: { ...base.line, nextSame: 1.6 }, kind: "time", to: 1.5 });
await assert.rejects(fixStore.review(d, { action: "accept", to: 1.7 }), /same words/);
await fixStore.review(a, { action: "accept", group: [a] });
assert.equal((await fixStore.reports()).reports.find((r) => r.id === b).status, "new", "not in the group: left alone");
assert.equal(await fixStore.review("nope", { action: "reject" }), null);

console.log("All asset-signer tests passed.");
