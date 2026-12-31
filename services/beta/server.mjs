// hasu-beta: the testers' copy of the site (docs/beta.md, Cloud Run, project hasu-archive). Each tester has an invite
// link the admin site makes (testers.json in the beta bucket): any address with ?invite=<their token> sets a session
// cookie and redirects to the same address without it, so an invite added to a deep link lands on that page. With
// the cookie, every path is a file of the built `beta` branch under site/ in the bucket; without it, pages say to
// open the invite link, carrying the page's own link-preview tags (chat apps' crawlers have no cookie). POST
// /api/feedback stores the in-app feedback button's reports (src/beta/), each filed as a GitHub issue too when the
// service has a token (feedbackIssue.mjs).
import { createHmac, timingSafeEqual } from "node:crypto";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseCookies, readSession, sessionCookie, signSession } from "../shared/auth.mjs";
import { createMetadataAuth, createStorage } from "../shared/gcp.mjs";
import { SITE_PREFIX, createBetaStore } from "../shared/betaStore.mjs";
import { isLocal, log, readJsonBody, sameOriginJson, send } from "../shared/http.mjs";
import { createIssueFiler, parseParents } from "./feedbackIssue.mjs";

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "public");
export const BETA_COOKIE = "hasu_beta";
/** How long an invite lets a browser in: a beta's length, so a tester taps their link once per browser. */
export const BETA_SESSION_SECONDS = 90 * 24 * 3600;
const TESTERS_TTL_MS = 60_000;
/** How long a page's preview tags are kept (a deploy-site.sh shows within it), and how many pages' at most. */
const PREVIEW_TTL_MS = 5 * 60_000;
const PREVIEW_MAX = 1000;
const TAB_END_MAX_BODY = 2048;
/** How a page ended without closing (src/beta/early.ts): killed (on screen: out of memory, a crash), killed-hidden, discarded. */
const TAB_END_HOWS = new Set(["killed", "killed-hidden", "discarded"]);
const FEEDBACK_MAX_BODY = 4_000_000; // JSON with a base64 JPEG (the page sends at most 1600 px, about 300 KB)
const SCREENSHOT_MAX_BYTES = 2_500_000;
const PER_TESTER_PER_DAY = 30;
const ALL_PER_DAY = 300;
/**
 * Files at the site's root a browser fetches without cookies (a web app manifest is requested with credentials
 * "omit"), served signed out: the manifests and icons, which say nothing a tester's page doesn't.
 */
const PUBLIC_FILE = /^\/[\w.-]+\.(webmanifest|ico|png)$/;
const COMMON = { "X-Robots-Tag": "noindex, nofollow" };
/** The signed-out page: our stylesheet and nothing else. */
const INVITE_PAGE_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  ...COMMON,
};
/**
 * What a link preview reads, copied from the built page's head into the signed-out page: chat apps' crawlers never
 * have a session, so a shared gacha banner or card (their own pages, gacha/<id>.html and card/<series>.html, written by
 * the build: vite.config.ts) shows the banner or card there rather than nothing (docs/beta.md, "Link previews").
 */
const PREVIEW_TAG = /<title>[^<]*<\/title>|<meta (?:property="og:[\w:]+"|name="(?:description|twitter:[\w:]+)") content="[^"]*"\s*\/?>/g;
/** The pages whose query names one item with a page of its own: the first version's links (gacha.html?g=<id>). */
const SHARE_PAGES = { "/gacha.html": ["g", "gacha"], "/cards.html": ["c", "card"] };
/** The share pages (and their first version's addresses), which crawlers that honour robots.txt may read for a preview. */
const ROBOTS = "User-agent: *\nAllow: /gacha/\nAllow: /card/\nAllow: /gacha.html\nAllow: /cards.html\nDisallow: /\n";
const MESSAGES = {
  signedOut: "This is the testers' copy. Open the invite link you were sent; after that, any beta link works in this browser.",
  badInvite: "That invite link doesn't work anymore. Ask for a new one.",
  unavailable: "Couldn't check your invite just now. Try again in a minute.",
};

/**
 * The key the edge Worker sends for the tester ids (services/beta/edge/worker.mjs edgeKey): HMAC-SHA256 of a fixed
 * message under the session secret, so the two share no other secret.
 */
export const edgeKey = (secret) => createHmac("sha256", secret).update("hasu-beta-edge-testers").digest("base64url");

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v) => (Number.isFinite(v) ? v : null);

/** The page's context for a report, kept to known fields and sizes. */
export function cleanContext(c) {
  if (!c || typeof c !== "object") c = {};
  return {
    url: str(c.url, 2000),
    ua: str(c.ua, 500),
    viewport: { w: num(c.viewport?.w), h: num(c.viewport?.h), dpr: num(c.viewport?.dpr) },
    net: str(c.net, 20),
    build: str(c.build, 40),
    errors: Array.isArray(c.errors) ? c.errors.slice(-20).map((e) => str(e, 500)) : [],
  };
}

/** A data:image/jpeg;base64 URL -> its bytes, or null if it isn't a JPEG within the size cap. */
export function decodeJpeg(dataUrl) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) return null;
  const buf = Buffer.from(m[1], "base64");
  if (buf.length > SCREENSHOT_MAX_BYTES || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return null;
  return buf;
}

/** The bucket object for a site path, or null for a path that tries to leave site/. */
export function siteObject(path) {
  let p;
  try {
    p = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (!p.startsWith("/") || p.includes("..") || p.includes("\\") || p.includes("\0") || p.includes("//")) return null;
  return SITE_PREFIX + (p.endsWith("/") ? `${p.slice(1)}index.html` : p.slice(1));
}

/**
 * The token of `?invite=`: the token itself, or a whole invite link pasted into the signed-out page's box (an installed
 * app has cookies of its own, so a tester pastes the link they were sent: docs/beta.md, "The installed beta").
 */
export function inviteToken(value) {
  const v = (value ?? "").trim();
  // a token is base64url (betaStore.mjs): a pasted link's trailing "." or ">" from the chat it came from isn't one
  const m = /[?&]invite=([A-Za-z0-9_-]+)/.exec(v);
  return m ? m[1] : v;
}

/**
 * The page a pasted invite link points to, as a path on this site (its host is never used): where the tester lands, as
 * opening the link would have. null when the value isn't a link.
 */
export function pastedPage(value) {
  const v = (value ?? "").trim();
  if (!/[?&]invite=/.test(v) || !/^(https?:\/\/|\/)/i.test(v)) return null;
  try {
    const u = new URL(v, "https://beta.invalid");
    u.searchParams.delete("invite");
    return u.pathname.replace(/^\/+/, "/") + u.search;
  } catch {
    return null;
  }
}

/** The page whose preview a signed-out request gets: gacha.html?g=<id> -> /gacha/<id>.html, else the path itself. */
export function previewPath(path, params) {
  const share = SHARE_PAGES[path];
  const id = share && params.get(share[0]);
  return id && /^\d{1,10}$/.test(id) ? `/${share[1]}/${id}.html` : path;
}

/**
 * The pages a signed-out request may read preview tags from: the site's top-level pages and the share pages
 * (card/<series>.html, gacha/<id>.html). Anything else gets none without a bucket read, so a stranger's made-up paths
 * can't make the service read the bucket or push the real pages' tags out of the cache.
 */
/** the site's top-level pages (vite.config.ts rollupOptions.input; a new page joins this list) */
const PREVIEW_PAGES = new Set(["index.html", "live.html", "gacha.html", "cards.html", "collection.html", "calendar.html", "characters.html"]);

export function previewable(object) {
  const rel = object.startsWith(SITE_PREFIX) ? object.slice(SITE_PREFIX.length) : "";
  return PREVIEW_PAGES.has(rel) || /^card\/\d{7}\.html$/.test(rel) || /^gacha\/\d{1,10}\.html$/.test(rel);
}

/** Vite's content-hashed files (its assetsDir, static/) never change; the rest can, at the next deploy-site.sh. */
export function cacheControl(object) {
  if (object.endsWith(".html")) return "no-cache";
  if (object.startsWith(`${SITE_PREFIX}static/`)) return "private, max-age=31536000, immutable";
  return "private, max-age=300";
}

/**
 * Feedback caps per UTC day, in memory (one instance: deploy.sh sets --max-instances=1; a restart starts the day's
 * counts over, fine for a few signed-in friends). take() reserves a report before the write, so concurrent sends
 * can't all pass; give() hands it back if the write fails.
 */
export function createCaps({ perTester = PER_TESTER_PER_DAY, all = ALL_PER_DAY, clock = () => Date.now() } = {}) {
  let day = "";
  let counts = new Map();
  let total = 0;
  return {
    take(id) {
      const today = new Date(clock()).toISOString().slice(0, 10);
      if (today !== day) (day = today), (counts = new Map()), (total = 0);
      if ((counts.get(id) || 0) >= perTester || total >= all) return false;
      counts.set(id, (counts.get(id) || 0) + 1);
      total++;
      return true;
    },
    give(id) {
      if (!counts.get(id)) return;
      counts.set(id, counts.get(id) - 1);
      total--;
    },
  };
}

/** `issues`: files each report as a GitHub issue (feedbackIssue.mjs createIssueFiler); null to file none. */
export function createBetaHandler({ sessionSecret, storage, store, clock = () => Date.now(), issues = null }) {
  // the testers by id (whose sessions count) and by invite token; re-read every minute, so taking a tester off ends
  // their access within one. A failed read keeps the last list (nobody before the first) and tries again next time.
  let testers = { byId: new Map(), byToken: new Map(), until: 0 };
  let inflight = null;
  async function testerList() {
    if (clock() < testers.until) return testers;
    inflight ??= store
      .testers()
      .then(
        (list) =>
          (testers = {
            byId: new Map(list.map((t) => [t.id, t])),
            byToken: new Map(list.map((t) => [t.token, t])),
            until: clock() + TESTERS_TTL_MS,
          })
      )
      .catch((e) => log("WARNING", `tester list read failed: ${e.message}`, { event: "beta-error" }))
      .finally(() => (inflight = null));
    await inflight;
    return testers;
  }

  const caps = createCaps({ clock });
  // (a tab that keeps crashing reports each time: at most this many a day, the logs are for finding out where)
  const tabEndCaps = createCaps({ perTester: 50, all: 500, clock });

  /**
   * A beta page that ended without closing (out of memory, a crash, the browser discarding it), reported by the next page
   * in the same tab (src/beta/early.ts): logged as a `beta-tab-end` WARNING, which hasu-admin's Events tab shows. The beta
   * sends no load reports (they'd count testers in the real site's Loads), so this is where its crashes are seen.
   */
  async function tabEnd(req, res, tester) {
    const body = await readJsonBody(req, TAB_END_MAX_BODY);
    if (!body || typeof body !== "object" || !TAB_END_HOWS.has(body.how)) return send(res, 400, { error: "bad report" });
    if (!tabEndCaps.take(tester.id)) return send(res, 429, { error: "too many" });
    const num = (v, max) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : null);
    const page = str(body.page, 300);
    log("WARNING", `beta page ended without closing (${body.how}): ${page}`, {
      event: "beta-tab-end", tester: tester.name, how: body.how, page,
      // the story part or live, line reached and parts opened (src/tabEnds.ts)
      id: str(body.id, 80) || null, line: num(body.line, 1e5), parts: num(body.parts, 1e4),
      ranS: num(body.ranS, 7 * 86400), gapS: num(body.gapS, 30 * 86400), heapMB: num(body.heapMB, 1e6),
      build: str(body.build, 40), ua: str(req.headers["user-agent"], 200),
    });
    return send(res, 200, {});
  }

  async function invitePage(req, res, message, status = 200, head = "") {
    // a replacer function: a title's "$&" would be a replacement pattern in a string
    const body = (await readFile(join(PUBLIC_DIR, "invite.html"), "utf8"))
      .replace("%MESSAGE%", message)
      .replace("%HEAD%", () => (head.includes("<title>") ? head : `<title>Hasunosora Archive · Beta</title>${head ? `\n${head}` : ""}`));
    res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...INVITE_PAGE_HEADERS });
    res.end(req.method === "HEAD" ? undefined : body);
  }

  /**
   * ?invite=<token>: a valid one signs this browser in, and redirects to the same address without the token. A
   * browser already signed in that follows someone else's dead link (forwarded in a group chat) just loses the token.
   */
  async function acceptInvite(req, res, url, signedIn) {
    const list = await testerList();
    const tester = list.byToken.get(inviteToken(url.searchParams.get("invite")));
    if (!tester && !signedIn) {
      // nothing read yet (a bucket error since the start): the link may be fine, so don't call it dead
      if (!list.until) return invitePage(req, res, MESSAGES.unavailable, 503);
      log("WARNING", "beta invite refused", { event: "beta-login", outcome: "refused" });
      return invitePage(req, res, MESSAGES.badInvite);
    }
    if (tester) log("NOTICE", `beta invite opened: ${tester.name}`, { event: "beta-login", outcome: "ok", tester: tester.name });
    const pasted = pastedPage(url.searchParams.get("invite"));
    url.searchParams.delete("invite");
    // the session holds the tester's id (signSession's "email" is just the identity it signs). One leading slash:
    // a path like "/.//host" parses to "//host", which would send the browser to another site.
    res.writeHead(302, {
      Location: pasted ?? url.pathname.replace(/^\/+/, "/") + url.search,
      ...(tester && {
        "Set-Cookie": sessionCookie(signSession(tester.id, sessionSecret, { clock, seconds: BETA_SESSION_SECONDS }), {
          name: BETA_COOKIE,
          sameSite: "Lax",
          secure: !isLocal(req),
          maxAge: BETA_SESSION_SECONDS,
        }),
      }),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      ...COMMON,
    });
    res.end();
  }

  // each page's tags (null: no such page), kept a while: signed-out requests are anyone's, so they don't each read the
  // bucket
  const previews = new Map();
  async function pageTags(object) {
    const hit = previews.get(object);
    if (hit && clock() < hit.until) return hit.tags;
    const got = await storage.get(object).catch(() => undefined);
    // a bucket error: no tags this time, and not kept
    if (got === undefined) return null;
    const tags = got ? ((await got.text()).split("</head>")[0].match(PREVIEW_TAG) ?? []).join("\n") : null;
    // (full: the oldest goes, not every page's tags at once)
    if (previews.size >= PREVIEW_MAX) previews.delete(previews.keys().next().value);
    previews.set(object, { tags, until: clock() + PREVIEW_TTL_MS });
    return tags;
  }

  /** The link-preview tags of the page a signed-out request names (its item's own page if it has one), or "". */
  async function previewTags(path, params) {
    for (const p of new Set([previewPath(path, params), path])) {
      const object = siteObject(p);
      const tags = object && previewable(object) ? await pageTags(object) : null;
      if (tags !== null) return tags;
    }
    return "";
  }

  async function serveSite(req, res, path) {
    const object = siteObject(path);
    if (!object) return send(res, 400, "Bad path");
    const got = await storage.get(object);
    if (!got) return send(res, 404, "Not found", COMMON);
    // no Content-Length: fetch() may have decoded a gzip-stored object, so the bucket's length isn't these bytes
    res.writeHead(200, {
      "Content-Type": got.headers.get("content-type") || "application/octet-stream",
      "Cache-Control": cacheControl(object),
      "X-Content-Type-Options": "nosniff",
      ...COMMON,
    });
    if (req.method === "HEAD" || !got.body) {
      await got.body?.cancel();
      return res.end();
    }
    // a read that breaks halfway ends the response (the browser sees a failed load, not a short file)
    await pipeline(Readable.fromWeb(got.body), res).catch((e) => log("WARNING", `site read broke: ${e.message}`, { event: "beta-error", object }));
  }

  async function feedback(req, res, tester) {
    const body = await readJsonBody(req, FEEDBACK_MAX_BODY);
    const text = str(body.text, 4000).trim();
    const jpeg = body.screenshot ? decodeJpeg(body.screenshot) : null;
    if (body.screenshot && !jpeg) return send(res, 400, { error: "The screenshot couldn't be read." });
    if (!text && !jpeg) return send(res, 400, { error: "Write something first." });
    if (!caps.take(tester.id)) return send(res, 429, { error: "That's a lot of reports today. Try again tomorrow." });
    const context = cleanContext(body.context);
    let id = store.newReportId();
    // its issue first (the report carries the link: the service can't rewrite a stored report), never failing the report
    const filed = issues
      ? await issues.file({ id, text, context, screenshot: Boolean(jpeg) }).catch(() => ({ url: "", attached: Promise.resolve() }))
      : { url: "", attached: Promise.resolve() };
    try {
      const report = { tester: tester.name, testerId: tester.id, text, context, createdAt: new Date(clock()).toISOString(), issueUrl: filed.url };
      [id] = await Promise.all([store.addReport(report, jpeg, id), filed.attached]);
    } catch (e) {
      caps.give(tester.id);
      // the tester sees an error and sends again: the issue for this one, whose report isn't stored, goes
      if (filed.url) await issues.withdraw(filed.url);
      throw e;
    }
    log("NOTICE", `beta feedback from ${tester.name}`, { event: "beta-feedback", id, tester: tester.name, url: context.url, screenshot: Boolean(jpeg) });
    return send(res, 200, { id });
  }

  return async function handle(req, res) {
    const url = new URL(req.url || "/", "http://x");
    const path = url.pathname;
    try {
      if (req.method === "GET" && path === "/robots.txt") return send(res, 200, ROBOTS);
      if (req.method === "GET" && path === "/_beta/invite.css") {
        res.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-cache", ...COMMON });
        return res.end(await readFile(join(PUBLIC_DIR, "invite.css")));
      }

      // the edge Worker's tester ids (it serves the build to their sessions and sends everything else here): ids only,
      // never names or invite tokens
      if (req.method === "GET" && path === "/api/edge/testers") {
        const want = Buffer.from(`Bearer ${edgeKey(sessionSecret)}`);
        const got = Buffer.from(String(req.headers.authorization || ""));
        if (got.length !== want.length || !timingSafeEqual(got, want)) return send(res, 403, { error: "forbidden" });
        const list = await testerList();
        if (!list.until) return send(res, 503, { error: "tester list unavailable" });
        return send(res, 200, { ids: [...list.byId.keys()] });
      }

      const { byId } = await testerList();
      const tester = byId.get(readSession(parseCookies(req.headers.cookie)[BETA_COOKIE], sessionSecret, byId, { clock }));
      if ((req.method === "GET" || req.method === "HEAD") && url.searchParams.has("invite")) return await acceptInvite(req, res, url, Boolean(tester));

      if (path.startsWith("/api/")) {
        if (!tester) return send(res, 401, { error: "open your invite link" });
        if (req.method === "GET" && path === "/api/me") return send(res, 200, { name: tester.name });
        if (req.method === "POST" && path === "/api/tab-end") {
          if (!sameOriginJson(req)) return send(res, 403, { error: "bad request origin" });
          return await tabEnd(req, res, tester);
        }
        if (req.method === "POST" && path === "/api/feedback") {
          if (!sameOriginJson(req)) return send(res, 403, { error: "bad request origin" });
          return await feedback(req, res, tester);
        }
        return send(res, 404, { error: "not found" });
      }

      if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
      if (tester || PUBLIC_FILE.test(path)) return await serveSite(req, res, path);
      // signed out: pages say to open the invite link, with their link preview; files get a 401
      const isPage = path.endsWith("/") || path.endsWith(".html") || !/\.[a-z0-9]+$/i.test(path);
      if (!isPage) return send(res, 401, "Open your invite link first", COMMON);
      const tags = req.method === "GET" ? await previewTags(path, url.searchParams) : "";
      return await invitePage(req, res, MESSAGES.signedOut, 200, tags);
    } catch (e) {
      if (!e.status) log("ERROR", `beta request failed: ${e.message}`, { event: "beta-error", path, error: e.message, stack: e.stack });
      if (!res.headersSent) send(res, e.status || 502, { error: e.status ? e.message : "upstream failed" });
      else res.destroy();
    }
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const getAccessToken = createMetadataAuth();
  const sessionSecret = process.env.SESSION_SECRET || "";
  if (sessionSecret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  // BETA_LOCAL_DIR: a folder instead of the bucket, for local runs (../shared/dirStorage.mjs)
  const localDir = process.env.NODE_ENV !== "production" && process.env.BETA_LOCAL_DIR;
  const storage = localDir
    ? (await import("../shared/dirStorage.mjs")).createDirStorage(localDir)
    : createStorage({ bucket: process.env.BETA_BUCKET || "hasu-archive-beta", getAccessToken });
  // a GitHub issue per report (GITHUB_TOKEN from Secret Manager: deploy.sh; none locally or before it exists)
  const issues = createIssueFiler({
    token: process.env.GITHUB_TOKEN || "",
    repo: process.env.GITHUB_REPO || "",
    parents: parseParents(process.env.BETA_FEEDBACK_PARENTS),
    log,
  });
  const handler = createBetaHandler({ sessionSecret, storage, store: createBetaStore(storage), issues });
  const port = Number(process.env.PORT) || 8080;
  http.createServer(handler).listen(port, () => log("INFO", `[hasu-beta] listening on :${port}`));
}
