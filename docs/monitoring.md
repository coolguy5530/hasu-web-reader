# Monitoring hasu-web-reader

Two things watch the deployed site, both in project `hasu-archive` (since 2026-12-15; before that
`future-name-201021`, see `docs/asset-server.md`):

- **`hasu-admin`**, a private site at `https://hasu-admin-396219585185.us-central1.run.app`
  (`services/admin/`), for looking at things: which lives people open, how long real visits take to
  load, how far people read, how the character viewer's backgrounds are used, how School Idol Stage's lives end, the
  signer's traffic, p95 latency and
  instances, bucket sizes, and service logs. Its writes are the
  beta lane's tester list and feedback reports (`docs/beta.md`) and the review of viewers' karaoke fixes.
- **Cloud Monitoring** (`services/monitoring/setup.sh`): log-based metrics, the `hasu-web-reader`
  dashboard, and alerts for being told when something breaks.

Both read the signer's request and service logs (Cloud Run writes one per request), the load reports
browsers send it (below), and Cloud Monitoring metrics.

## The admin site (`services/admin/`)

| Tab | Shows | From |
| --- | --- | --- |
| Overview | lives opened per day and the most opened lives (localhost traffic left out); opened-from host breakdown; the signer's requests by status class, p95 latency and instances; bucket sizes | signer request logs (Logging API), Cloud Run and Cloud Storage metrics (Monitoring API) |
| Loads | per page (story reader, choreo viewer): time to the first line / frame at p50 and p95, visits, the share that left before it, that were backgrounded while loading, with an audio stall, with ASTC; a chart over time (every visit a dot by device, p50 / p95 per 1–24 h bucket) with the merged PRs as lines: hover or tap one for its title and a link, filter them by title or `#number` (docs-only PRs hidden unless asked for), or list them; by device and connection, by browser cache (first visit or JS cached), per part / live, and where the time goes per asset kind (median busy time, when the last one arrived, bytes); pages that ended without closing (killed on screen, killed in the background, discarded) per 100 visits, by device, OS and browser, with how long a killed page had run, the parts opened and its JS heap (Chrome), where they happened and the latest ones | the signer's `load-report` and `tab-end` events (Logging API); PRs merged into `main`, from GitHub's public API (`pulls?state=closed`, no token: 60 requests an hour per IP; read at most every 10 minutes, a failure included, 8 s timeout) |
| Reading | per story part: readers (a part opened in a page load), how many started at line 1, the median furthest line as a share of the part, how many read to the end, the median time, and a bar per tenth of the part: the share of line-1 starters still reading there; overall and by device | the signer's `read-report` events (Logging API) |
| Gacha | the gacha simulator's loads and waits (#156), per site (the live site, the beta: the report's host): page loads, pulls, cards drawn, devices; per load kind (code, catalog data, the animation's data and textures, pack and card art, gift items, banners, top stills and movies, UR movies, BGM, sound effects, voices, UI) how many, the data, the time at p50 / p95, how many failed and how many were cut off (a movie left before it played, a page closed mid-load); per wait the loading pill covered (before a pull, a card or UR movie mid-pull, the BGM's download (before the first tap too, since 2026-12-19), the top screen, the result's art) how many, how often the pill showed (over 200 ms), p50 / p95 and how many were left mid-way, overall and by device | the signer's `gacha-report` events (Logging API): one per page load, cumulative (`s` a random tag per page load, `n` counting up; the admin keeps the last), sent when the page is hidden or closed by `src/gacha/telemetry.ts`; durations and sizes from Resource Timing, merged as histograms (100 ms … 10 s bins) |
| Viewer | the character viewer (since 2026-12-20, "Viewer reports"), over 1–30 days: visits, the median time open, by device and by site; per background kind (Story, Room, Transparent, None, Your picture) the picks in total, per visit and the share of visits that picked it; the share of visits that uploaded their own picture; each failure with its count and the share of visits it hit; crashes, the latest 30 with their messages and times | the signer's `viewer-report` events (Logging API) |
| Stage | School Idol Stage (beta only, #543), over 1–30 days: runs (a Play to how it ended), how many started, the share of finished ones cleared, the load time (Play to the Start button) at p50 / p95, the runs that didn't load or were killed, and those with a script error or a lost WebGL context; how runs ended (didn't load, left while loading, never started, hidden and not heard from again, left mid-live, quit, started over, cleared, missed, reloaded, killed on screen or in the background, discarded); by device: runs, started, cleared, load p50 / p95, over runs played 10 s or more the median frame rate, share of slow frames (over 50 ms) and runs with a frame over 250 ms, reloaded and killed; the most played stages (per mode) and songs and the cards most decks had (the game's ids); the latest 30 failures with their message, stage, song, song time and device. Ids only for now (#579) | the signer's `stage-report` events (Logging API) |
| Events | the signer's warnings and errors (or everything, which has its `karaoke-fix` events) over 1–30 days, each expandable to its full JSON, plus every sign-in on this site and the beta's events (`beta-login`, `beta-feedback`, `beta-feedback-issue` / `beta-feedback-issue-failed`: a report filed as a GitHub issue or not, `docs/beta.md`, "Feedback", `beta-error`, `beta-tab-end`: a beta page that ended without closing, `docs/beta.md`, "Crashes"; tester edits are `admin-beta-testers`, fix reviews `admin-karaoke-fix`); load, read and gacha reports are left out (they're the Loads, Reading and Gacha tabs'), and so are viewer and stage reports where nothing failed (the ones with a failure, a crash, a killed page or a script error are WARNINGs and show) | Logging API |
| Feedback | the beta's in-app reports, newest first (not resolved / open blockers / everything): who sent it, text, screenshot, page link, device, build, recent errors; mark one a blocker or resolved, **Make issue** opens a prefilled GitHub issue (label `beta-feedback`, no tester name: the repo is public), then paste its URL back; a report with text is filed as an issue by the beta itself since 2026-12-23 and shows its link | `reports/` in `gs://hasu-archive-beta` (`services/shared/betaStore.mjs`) |
| Karaoke | viewers' fixes to the Fes×LIVE karaoke (#113; `docs/live-viewer.md`, "Fixes from viewers"), grouped by line (to review / accepted, not applied / everything): the line as it is (text, singers, when its first mora starts, **Play as it is**), and per report the change, the note, device and build, and **Preview** (the viewer at that moment with the fix applied, on `KARAOKE_PREVIEW_URL`, the main site); **Accept** (a timing fix's time can be adjusted first; the other new reports of that kind on the line become `merged`), **Reject**, **Reopen**. Applied by `scripts/karaoke_fixes.py`, which marks them `applied` | `karaoke/` in `gs://hasu-archive-fixes` (`services/shared/fixStore.mjs`) |
| Testers | who's let in to the beta: add someone by name, **Copy link** for their invite link (to the site's root, or to a page pasted in the box above), remove them; takes effect within a few minutes (docs/beta.md, "Testers") | `testers.json` in `gs://hasu-archive-beta`; the links point at `BETA_SITE_URL` (`services/admin/env.yaml`) |
| Grand Prix | the Live Grand Prix's seasons, newest first, each day's board (every player with their best Pt. on each series, the highest first; the boards are read again after a minute); players hidden but on no board listed apart; **Test events** (schedule a Grand Prix to run early from a first day you pick, move each one's clock to see its later days and results, take it off the banner or delete it; `admin-gp-events` in the logs; `GP_URL` for the service's `/schedule`) and the **anniversaries** the beta runs; **Hide** leaves a player off every ranking within 15 seconds (their runs stay), **Show** puts them back (`admin-gp-hidden` in the logs) | `days/*/*.json`, `moderation.json` and `events.json` in `gs://hasu-archive-gp` (`services/shared/gpStore.mjs`; `GP_BUCKET`, or `GP_LOCAL_DIR` for local runs) |

The overview, Loads, Reading, Gacha, Viewer and Stage are cached for 2 minutes. Lives opened counts the signer's requests for
`live/<id>/index.json`, i.e. viewer loads, split by the page's host (that file stays on the signer when pages load
everything else straight from R2 (the CDN until 2026-12-30) through `/sign-prefixes`, docs/asset-server.md, so this count and
`hasu_live_opens` don't change; the signer's request count and instances on the dashboard drop instead, to about one
`/sign-prefixes` an hour per visitor plus unversioned files and live opens). Loads reads up to the newest 5,000
reports in the window (it says so when it hits that; a few `entries.list` pages, as the Logging API allows 60
reads a minute per project). Past that, `hasu_load_time` on the dashboard still has every visit's time.

**Sign-in.** The page uses Sign in with Google (Google Identity Services). The server checks the ID
token itself (`services/shared/auth.mjs`; the beta site uses only its session cookie): RS256 against Google's published keys, audience = `GOOGLE_CLIENT_ID`,
issuer, expiry, a verified email on `ALLOWED_EMAILS`. It then sets its own session cookie (HMAC-signed
with `SESSION_SECRET`, HttpOnly, Secure, SameSite=Strict, 7 days). Every `/api` route checks the
session and that its email is still on the allowlist, so removing an address and redeploying ends its
sessions. Rotating the secret (`gcloud secrets versions add hasu-admin-session-key`, then redeploy)
signs everyone out. Sign-in / logout POSTs must be JSON from the site's own origin. Sign-ins (and
refused ones) are logged as `admin-login`.

**The OAuth client** `396219585185-kdlgiidrc8cp8vqfdhl81o3918l4oqc0.apps.googleusercontent.com`
(made by hand on 2026-12-15: Google has no API for standard OAuth clients). It's a Web application
client named "Hasu Admin" under *Google Auth Platform → Clients* in `hasu-archive`, with Authorized
JavaScript origins `https://hasu-admin-396219585185.us-central1.run.app`,
`https://hasu-admin-57nolsptda-uc.a.run.app` (Cloud Run's two URLs) and `http://localhost:8090`
(local runs), and no redirect URIs. Its ID is public and lives in `services/admin/env.yaml`
(`GOOGLE_CLIENT_ID`). The beta site's URLs, `https://hasu-beta-396219585185.us-central1.run.app`,
`https://hasu-beta-57nolsptda-uc.a.run.app` and `http://localhost:8091`, were added to the origins on 2026-12-17,
when the beta signed in with Google too; it uses invite links instead (`docs/beta.md`), so they can go.

The project's branding is "Hasunosora Archive Admin" with audience External, in Testing (a personal
account can't pick Internal). Only test users can sign in, and the allowlist is what keeps others out
anyway: the server refuses any email not on `ALLOWED_EMAILS`. Only the default `openid email profile`
scopes are used, so publishing wouldn't need Google's verification.

**Deploying:** `services/admin/deploy.sh`. It creates the `hasu-admin` service account and the
`hasu-admin-session-key` secret if they're missing, and grants the account only:
`logging.viewer` and `monitoring.viewer` on the project, access to its secret, and `storage.objectUser` on
`gs://hasu-archive-beta` once that bucket exists (`services/beta/deploy.sh` makes it and grants this too) and on
`gs://hasu-archive-fixes` once that exists (`services/fixes/setup.sh`); no other GCS or Firestore access. The image is built from a staging folder with `services/shared/` beside `admin/`. `ALLOWED_EMAILS` isn't in the repo: it comes from `ADMIN_ALLOWED_EMAILS`, or else is
carried over from the deployed service (the first deploy needs the variable). Cloud Run: 256 MiB, max 1 instance, scales to zero, public ingress (the site
does its own sign-in so it works from a phone).

**Local run:** `node services/admin/server.mjs` with `GCP_ACCESS_TOKEN=$(gcloud auth print-access-token)`,
`SESSION_SECRET=$(openssl rand -hex 32)`, `ALLOWED_EMAILS=<you>`, `PORT=8090` and `ADMIN_DEV_LOGIN=1`
(a "Dev sign-in" button that skips Google; it only exists when `NODE_ENV` isn't `production`, which
the image sets, and only on localhost). Behind this Mac's sandbox proxy, add `NODE_USE_ENV_PROXY=1`. For the
Feedback and Testers tabs without the bucket, `BETA_LOCAL_DIR=<folder>` reads and writes a local folder instead,
and `BETA_SITE_URL=http://localhost:8091` points the invite links at a local beta (`docs/beta.md`, "Trying it locally").
For the Karaoke tab, `FIXES_LOCAL_DIR=<folder>` (the one a local signer writes to) and
`KARAOKE_PREVIEW_URL=http://localhost:5173/` (`docs/live-viewer.md`, "Fixes from viewers").
Tests: `node services/admin/server.test.mjs`.

## Load reports (#197)

Live since 2026-12-18 01:32 UTC (signer revision `hasu-asset-signer-00008-qtg`, admin `hasu-admin-00003-5ml`); the
first real reports came in within minutes. The one with id `deploy-check` was the rollout's test.

Once per visit to the story reader (`?story=`, `?script=` and the other reader links) or a live
(`live.html?live=`), `src/loadReport.ts` sends one JSON beacon (`navigator.sendBeacon`, a text/plain string,
so no CORS preflight) to the signer's `POST /load-report` (`services/asset-signer/loadReport.mjs`). It goes
30 s after the first line or frame, when the page is hidden after it, or when the page is closed. Outcomes:
`shown`; `hidden`, shown but the page spent part of the load in the background (people switch apps and come
back; its time includes the wait, so it's counted but kept out of p50/p95); `left`, closed (`pagehide`) before the
first line or frame, with the time it was open. A tab the phone discards in the background sends nothing. Pages opened in a background tab and
pages without a signer (`VITE_ASSET_BASE_URL` unset) send nothing; localhost doesn't either unless built with
`VITE_LOAD_REPORT_LOCAL=1`, and the signer drops reports from localhost origins anyway
(`LOAD_REPORT_IGNORED_HOSTS`, default `localhost,127.0.0.1`).

"First line" is the story's loading cover lifting (`firstTurnReady`: the line's stage is ready, or the opening
starts); "first frame" is the choreo viewer's first-load gate lifting (`timedOut: true` when it gave up after 20 s
rather than everything arriving). Times are ms from navigation start, so they include the HTML and JS.

The signer keeps only known fields of known shapes (anything else is dropped) and writes one INFO line:

| Field | What |
| --- | --- |
| `event`, `site` | `load-report`; the page's host (from `Origin`) |
| `page`, `id`, `outcome`, `ms` | `story` / `live`; the part slug or live id; `shown` / `hidden` / `left`; ms to the first line/frame, or until left |
| `timedOut` | live only: the gate timed out |
| `ttfb` | the HTML's time to first byte |
| `bytesFrom` | `timing`: the bucket's bytes are Resource Timing's; `length`: the fetch tap's Content-Length (below) |
| `kinds.<kind>` | `js`, `data`, `costume`, `motion`, `audio`, `video`, `stage`, `image`, `other` (by bucket path, `assetKind`): requests started before the first line/frame: `n`, `ms` (time any was downloading), `end` (when the last arrived), `bytes` |
| `astc` | the costumes loaded as ASTC |
| `device`, `os` | `phone` / `tablet` / `desktop` (coarse pointer and the screen's short side < 600 px); `ios` / `android` / `mac` / `windows` / `linux` / `other` |
| `vw`, `vh`, `dpr` | viewport in CSS px, device pixel ratio |
| `net`, `mem` | `navigator.connection.effectiveType` (Chrome/Android; `unknown` elsewhere), `navigator.deviceMemory` (Chrome) |
| `nav`, `browser` | how this page was opened (`navigate` / `reload` / `back_forward` / `prerender`); the browser's family (`safari` / `chrome` / `firefox` / `edge` / `samsung` / `other`, from the user agent; every iOS browser is WebKit). Since 2026-12-18 |
| `ends` | how many earlier pages in the tab ended without closing; each is its own `tab-end` event ("Tab ends") |
| `stalls`, `stallMs`, `netStalls` | until the report: `waiting` events of a playing, audible media element (not a seek's), their total time, and `stalled` events. Every `<audio>`/`<video>` that calls `play()` is watched, the mixer's detached ones included. Web Audio underruns aren't measured (no portable API) |

**Bytes.** Resource Timing can't size the bucket's responses: `storage.googleapis.com` sends no
`Timing-Allow-Origin` (checked 2026-12-17 on a signed GET; GCS's CORS config can't add one, only a load
balancer in front could), so for the signer → GCS redirect Chrome reports `transferSize`, `encodedBodySize`,
`decodedBodySize` and all the sub-timings as 0 and only `startTime` and `duration` are real. So `loadReport.ts`
wraps `fetch` and adds each cross-origin response's `Content-Length` (CORS-safelisted). That counts browser-cache
hits too (a response can't tell), counts a download when its headers arrive (finished or not), and misses what
doesn't use fetch: `TextureLoader` images and `<audio>` (the live's `audio.m4a`, the story's voices and BGM). The
Since the switch to R2 (2026-12-30 08:40 UTC, `SIGNING_MODE=r2`, #753) the files come from `assets.hasu-archive.com`,
where a Cloudflare Transform Rule adds `Timing-Allow-Origin: *` (`docs/asset-server.md`, "Cloudflare R2"); from the CDN
cutover (#204) until then they came from the CDN's load balancer, whose backend bucket added it (since 2026-12-18; the
CDN was retired on 2026-12-31). The signer's
302 sends it too, since every hop of a redirect must. So the bucket's entries carry real sizes and the report uses
them instead of the tap (`bytesFrom: "timing"`: cache hits 0, everything counted, `<audio>` included). Reports still
say `length` for a while from browsers holding a day-cached 302 to storage.googleapis.com (2026-12-18 03–04 UTC:
10 of 40 were `timing`). site's own JS and data are same-origin, so their `transferSize` is real; it counts only when it's above the body's
size (a 304 revalidation's headers and cache hits count 0), and the Loads tab's "browser cache" split uses that.

**Privacy.** The event has no IP, user agent, URL or id: the coarse classes above only. Cloud Run's own request
log line for the POST does carry the IP and user agent (as it does for every asset request), so `setup.sh` adds the
`_Default` sink exclusion `hasu-load-report-requests`, which keeps those lines out of the log bucket (the event,
a stdout line, isn't affected). Created 2026-12-18 01:30 UTC; it took about 5 minutes to apply (request lines until ~01:34 were stored,
none after; they expire with the bucket's 30-day retention). Not sampled: a visit is ~1 KB of log. Each signer instance logs at most 120 reports
a minute, load, read and viewer reports together (5 instances max), which bounds what a flood of forged reports could cost.

## Tab ends

Live since 2026-12-18 07:45 UTC: signer revision `hasu-asset-signer-00010-d6b` (deployed first, 07:12, so the site's
first reports kept their ends), the site (#223), and the metric `hasu_tab_ends` with its dashboard tile. The Loads tab's
panel goes live with hasu-admin's next deploy, which also carries #226's beta tabs. The `tab-end` with id
`deploy-check` was the rollout's test.

How often the browser kills or discards a page instead of the reader closing it (#211: iPhone Safari killed the
story reader's tab over its memory limit and reloaded it, which looked like the site starting over). A page that ends
normally (closed, reloaded, navigated away, into the back-forward cache) fires `pagehide`; a killed one doesn't, and
its tab's sessionStorage outlives it. So the story reader and the choreo viewer keep a marker there while they run
(`src/tabEnds.ts`: the part or live, the story line, parts opened, whether the page is on screen, the JS heap on
Chrome; written every 5 s while visible and on every line and visibility change), and the next page in the tab that
finds it not closed counts an end. Checked 2026-12-18 end to end against a local stand-in for the signer: Safari in
the iOS simulator with the reader's WebContent process killed reloads the page itself (`nav: back_forward`) and its
report carried `{how: killed, id: 105-ep6-part6, line: 20, ranS: 35, gapS: 4}`; Chrome after a renderer crash and
Reload carried the same with `heapMB`. A normal reload or navigation counts nothing.

| `how` | What |
| --- | --- |
| `killed` | the page was on screen: a process killed for memory (iPhone Safari reloads it at once, so `gapS` is a few seconds) or a crash ("Aw, Snap!" and Reload) |
| `killed-hidden` | the page was in the background: the system reclaiming the tab or the browser app, or the user quitting the browser with the tab open (it comes back when the reader returns; `gapS` is how long that took) |
| `discarded` | `document.wasDiscarded` on the next page: Chrome or Edge dropped the tab to save memory and reloaded it on return. Not seen in a test (no way to force it headless) |

A tab Chrome duplicates (or `window.open` opens) starts with a copy of the marker; each page tags its own and answers a
`BroadcastChannel` question from the next page, so a copy of a page still running counts nothing (checked 2026-12-18:
a reader opened with `window.open` from a running one counted no end, and its own crash afterwards one). A page restored
from the back-forward cache doesn't count the time it sat there in `ranS`. `ranS` and `gapS` are to the last write, so
they're good to about 5 s.

Ends wait in sessionStorage (at most 5) until a load report goes out (sendBeacon queued it), so a tab killed again
before its report still counts the first; one the signer drops after that (over its rate cap, or an old signer
without the fields: deploy the signer before the site) is lost. Per-100 rates count only visits from clients that
report ends (load reports with a `browser`). Not counted: a tab closed after a kill without loading the page again, ends
in browsers without sessionStorage, and Firefox's tab unloading if it fires `pagehide` (unchecked). The signer logs
each end as a `tab-end` INFO event (`how`, `page`, `id`, `line`, `parts`, `ranS`: seconds the page ran, `gapS`: from
its last sign of life to the next page, `heapMB`, plus the reporting visit's `device`, `os`, `browser`, `nav`), which
the log-based counter `hasu_tab_ends` counts and the Loads tab sums per 100 visits.

## Read reports

Live since 2026-12-18 04:53 UTC (signer `hasu-asset-signer-00009-bmz`, admin `hasu-admin-00004-7gn`, which also
brought the Loads tab's PR markers); the first real reports came at 04:55. The request-log exclusion was widened to
`/read-report` at 04:52 and took effect within 6 minutes (only the rollout's own two test lines, at 04:53:55, were stored).

How far people get through each story part: `src/readReport.ts` (one call in `App.tsx` per line shown) sends
`POST /read-report` (`services/asset-signer/loadReport.mjs`, same origin check, localhost rule and 4 KB cap as the
load reports, and the same 120 a minute per instance, shared with them) for the part open, each time the page is hidden or closed and when
another part opens, with the totals so far. The signer logs a `read-report` event:

| Field | What |
| --- | --- |
| `s` | 8 random characters made per page load (in memory only, never stored on the device): tells one page load's reports apart, so the admin keeps the last one per part |
| `n` | counts the sends for this part in this page load (the admin keeps the highest) |
| `part`, `lines` | the part's slug and its number of lines |
| `start`, `max`, `last` | the line it opened at, the furthest line reached, the last line shown (1-based, clamped to `lines`) |
| `secs` | seconds spent on the part with the page in front |
| `device`, `os` | as in the load reports |

A part counts as read to the end when `max` reaches `lines`. A part opened again in the same page load carries on
its totals (same `s`, `n` counting on). Reports go out only when a line was reached since the
last one, so a page hidden and shown again without reading adds nothing. A phone that discards a backgrounded tab
has already sent at the hide.

## Viewer reports

Live since 2026-12-21 00:13 UTC (#317: signer `hasu-asset-signer-00017-56c`, admin `hasu-admin-00011-k7t`); the
request-log exclusion was widened to `/viewer-report` at 00:06, and the rollout's test POST at 00:14:20 left no request
line in the log bucket.

How people use the character viewer's backgrounds and what fails there (asked for 2026-12-20). The viewer (on the
`agents/p2-161` branch, deployed to the beta, `docs/beta.md`) sends one JSON beacon per page visit, when the page is
hidden or closed, plus one at once when the page crashes, to the signer's `POST /viewer-report`
(`services/asset-signer/loadReport.mjs`: the same origin check, localhost rule, 4 KB cap and the 120 a minute per
instance shared with the load and read reports). Both of the beta's hosts are on the signer's `ALLOWED_HOSTS`. The
signer keeps only these fields (unknown keys dropped, every count a whole number from 0 to 1000) and logs a
`viewer-report` event, INFO, or WARNING when any failure count is above 0 or `crash` is set (so those show on the
Events tab too; at most 20 WARNINGs a minute per instance, past that INFO, so a flood of forged failure reports can't
push the signer's own warnings out of the Events tab's newest 300). The kinds are listed once in
`services/shared/viewerReport.mjs`, for the signer and the admin site:

| Field | What |
| --- | --- |
| `event`, `site` | `viewer-report`; the page's host (from `Origin`) |
| `page` | `characters` (anything else is dropped) |
| `device` | `phone` / `tablet` / `desktop`, as in the load reports |
| `secs` | seconds the page was open (at most 7 days) |
| `bg.story`, `bg.room`, `bg.transparent`, `bg.none`, `bg.own` | background changes the user made, by kind (`own`: "Your picture") |
| `ownUploads` | "Your picture" files picked |
| `fails.background`, `fails.room`, `fails.ownOpen`, `fails.ownStore`, `fails.sceneSave`, `fails.sceneLoad` | a background or a room that didn't load; their own picture that couldn't be opened or kept; a scene that couldn't be saved or opened |
| `crash` | the error's message, or null: the client sends no URL or stack; the signer keeps the first line, replaces anything URL-like with `<url>`, a path with `<path>` and a picture's file name with `<file>`, and cuts it to 200 characters |

The Viewer tab counts a report with `crash: null` as a visit and one with a crash as a crash only (the extra report),
so a page that crashes and is then closed counts once in each; a crash report's counts aren't added (the closing
report has them), so a page killed right after a crash loses its picks and failures. A page killed before it could
report counts nothing. The report has no per-page tag (as the read reports' `s`), so a client that sent one at every
hide would count one visit several times: the viewer sends one per visit.
The test report from the rollout has `crash: "deploy-check: a test report, not a crash"`.

## Stage reports

Live in the signer since 2026-12-26 00:16 UTC (#560: signer `hasu-asset-signer-00021-c2r`, admin `hasu-admin-00014-hb8`); the
rollout's test report has `s: "deploych"`. The page's half (#561) is on `beta-slice/idol-stage` since 00:40 and reaches
testers with the next beta rebuild (that day's was held up by a `beta-slice/gacha` conflict with `main`'s #569).

How School Idol Stage's lives go and where they fail (the card game, beta only: `docs/school-idol-stage.md`). The page
(`src/stage/telemetry.ts` on `beta-slice/idol-stage`) sends JSON beacons to the signer's `POST /stage-report`
(`services/asset-signer/loadReport.mjs`: the same origin check, localhost rule, 4 KB cap and 120 a minute per instance
shared with the load, read, viewer and gacha reports). Unlike the load reports they go out from the beta, where the game
is. The outcomes and kinds are listed once in `services/shared/stageReport.mjs`, for the signer and the admin site.

**A run** is one Play (or Start over, or Start again from the result, or Try again after a failed load) to how it ended.
Its report goes out again as it goes on, cumulative, with `n` counting up: when it fails to load, when the countdown
starts, each time the page is hidden, and when it ends. `s` is a random tag made per run, so the Stage tab keeps each
run's last report. While a run is on (loading, at the Start button, playing) the tab's sessionStorage keeps a marker (the
run's report so far, written at each step, every 5 s while it plays and on visibility changes, closed by `pagehide`), and
the next stage page in the tab tells how it ended. A phone's memory limit hits hardest while a live loads, so a kill or a
reload then is told too, with `phase` saying where the run was:

| `outcome` | What |
| --- | --- |
| `load-failed` | `step`: `stages` (the stage lists; no run yet, only `mode`), `chart` (the song's chart), `set` (the stage or deck uses something the engine doesn't port, which the page refuses rather than skips), `live` (the picture or sound); `error` has the message |
| `left-loading`, `not-started` | gone back, or the page closed, while it loaded / at the Start button |
| `playing` | started, and nothing after: the last report was the countdown's or a hide's (the page closed in the background, or killed with no stage page after it in the tab) |
| `left` | Back, or the page closed, mid-live |
| `retired`, `restarted` | Quit / Start over in the live's menu |
| `cleared`, `missed` | the result, at or over the first target / under it; `stars` the targets reached |
| `reloaded` | the page reloaded: its `pagehide` sent how it was left, and the next page (a `reload` within 5 minutes) says why |
| `killed`, `killed-hidden`, `discarded` | the page ended without closing, on screen (a crash, out of memory: iPhone Safari reloads it at once) or in the background, or the browser dropped the tab (`document.wasDiscarded`). A copy of a tab (duplicated, `window.open`) asks over a `BroadcastChannel` first, as the tab ends do |

The signer keeps only these fields (unknown keys dropped) and logs a `stage-report` event, INFO, or WARNING for
`load-failed`, `killed`, `killed-hidden` and `discarded`, and for a run's last word (any outcome but `playing`, which a run
sends at its start and each hide) when it had a script error or lost its WebGL context, so a run warns once (`stageWarns`
in `services/shared/stageReport.mjs`). Those show on the Events tab too, within the 20 WARNINGs a minute per instance:

| Field | What |
| --- | --- |
| `event`, `site`, `page` | `stage-report`; the page's host (from `Origin`); `stage` |
| `s`, `n` | the run's tag (8 characters) and its report's number |
| `phase` | where the run was: `loading`, `ready` (the Start button) or `live`. A run counts as started only with an outcome that says so and `live` |
| `mode`, `stage`, `song` | the mode (`standard` / `learning` / `dream` / `daily` / `grade` / `challenge`), the game's stage and song ids |
| `deck`, `ace`, `support`, `lent` | the deck's cards (each slot's main and side cards, 0 for none, at most 40), the エースカード, the support card, whether it was one the game lends (or the page's Strongest cards) |
| `again` | a run after the first of the same Play (Start over, Start again, Try again): no `loadMs` |
| `loadMs` | ms from Play (chart included) to the Start button, or to the failure; none when the page was hidden while it loaded (the wait isn't load time) |
| `t`, `songS` | song seconds reached, the song's length |
| `secs`, `frames`, `slow`, `long` | while the live plays: seconds, frames drawn, frames over 50 ms, frames over 250 ms |
| `skipped`, `stars` | the skip button was used; targets reached |
| `errors`, `error` | uncaught errors (the page's own scripts: not an extension's, nor another origin's opaque `Script error.`) and rejections during the run, and the first one's message (first line, URLs and paths cut out, 200 characters, as the viewer reports' crashes) |
| `glLost` | the canvas's WebGL context was lost (sent at once) |
| `device`, `os`, `browser`, `net`, `nav` | as in the load reports |

**Privacy.** As the other reports: no IP, user agent, URL or id of the player. The deck is the game's card ids; it can
tell one player's runs of the same deck apart from others', nothing about who they are. Cloud Run's request lines for
the POST are kept out of the log bucket by the same exclusion (`services/monitoring/setup.sh`).

Not counted: a run killed with no stage page after it in the tab (it stays `playing`; the beta's own `beta-tab-end`
still has the page, `docs/beta.md`, "Crashes"), errors outside a run (the stage list's own), and frames while the live's menu is
open.

## The Live Grand Prix service's logs

`hasu-gp` (`services/gp/`, `docs/grand-prix.md`) logs JSON lines: `gp_signed_in` (player id), `gp_run_started` (player, season, stage,
song), `gp_run_finished` (with its LOVE, Pt. and whether it's the day's best), `gp_rehearsal`, `gp_user_deleted`, and as warnings
`gp_run_differs` (the page's LOVE wasn't the replay's: a stale page, or a forged one) and errors `gp_error`. The admin site's Grand Prix
tab (above) leaves a player off the rankings.

## Cloud Monitoring (`services/monitoring/`)

`services/monitoring/setup.sh [email]` creates or updates everything by name (safe to re-run):

- The log-based metric `hasu_live_opens` (labels `live`, `site` = the page's host). It counts from
  when it was created (2026-12-15 in `hasu-archive`; the old project's counts stay there).
- The log-based distribution metric `hasu_load_time` (ms, from the load reports' `ms`; labels `page`,
  `outcome`, `device`, `net`).
- The log-based counter `hasu_tab_ends` (the `tab-end` events, "Tab ends"; labels `how`, `page`, `device`, `os`,
  `browser`), on the dashboard per day by `how` and `browser`.
- The log-based counters `hasu_cf_alerts` (hasu-cf-watch's `cf-watch-alert` lines, "Cloudflare" below; label
  `reason`; on the dashboard per hour), `hasu_cf_watch_runs` (its `cf-watch` lines, one per run that read Cloudflare)
  and `hasu_r2_sync_errors` (runs of the `campus-web/` mirror, `hasu-campus-sync`, that ended with errors).
- The `_Default` sink exclusion `hasu-load-report-requests` (Cloud Run's request lines for `POST /load-report`,
  `POST /read-report`, `POST /viewer-report` (since 2026-12-20), `POST /gacha-report` (since 2026-12-21; the gacha's
  reports had been arriving since 2026-12-19 without it, so their request lines from then are in `_Default` until it
  ages them out), `POST /stage-report` (since 2026-12-26 00:20 UTC; only the rollout's two test lines, 00:17, were stored) and `POST /karaoke-fix`; see "Load reports").
- The dashboard **hasu-web-reader** (`dashboard.json`): lives opened per day, signer requests, p95
  latency and instances, hasu bucket sizes, the daily p50 / p95 time to the first line / frame, the GCS asset bucket's
  bytes sent per day by request method (near zero since #755: the site's files come from R2), and a text tile pointing to
  the R2 numbers, beside hasu-cf-watch's alerts per hour. (The Cloud CDN's three tiles, 2026-12-17 to 2026-12-31, went
  with it.)
- Alerts, emailed to the given address (default: the gcloud account):

| Alert | Fires when |
| --- | --- |
| hasu signer: 5xx errors | more than 20 5xx responses in 5 minutes (tested 2026-12-15 with a `--no-traffic` revision whose signing account didn't exist: 29 502s, email arrived) |
| hasu R2: traffic alert | hasu-cf-watch flagged the last hour (since 2026-12-30, "Cloudflare" below): 20 or more 5xx from Cloudflare or R2, browsers (`Mozilla/` user agents) blocked by the WAF from 5 or more addresses (one crawler faking a browser into the rate limit is one), R2 reads (Class B) at 300,000 or more, writes and lists (Class A) at 100,000 or more (a full mirror copy is 160k), or the job couldn't read Cloudflare (a blank token included); or no run logged for 3 hours. Blocks of non-browsers are the rules working and never alert |
| hasu R2: mirror run failed | a run of `hasu-campus-sync` (hourly, `campus-web/` only since #755) ended with errors: files that didn't reach R2, or deletes over `--max-deletes` |
| hasu assets: GCS bucket sent over 20 GiB in 24 h | `gs://hasu-archive-assets` sends more than 20 GiB over a rolling 24 hours (about $2.40): since #755 nothing should read it from outside Google Cloud but a tool pulling source material, or a checkout from before #755. Until 2026-12-31 "over 500 GiB" with a CDN condition (2026-12-12 sent about 790 GiB, $85). Since 2026-12-17 |

Edit the files in `metrics/`, `policies/` or `dashboard.json` and re-run the script; the dashboard
is replaced, policies are patched. The share metric and alerts went with the share API (removed
2026-12-14); they were never set up in `hasu-archive` and were deleted from the old project on 2026-12-15.

## Cloudflare (#753)

Since 2026-12-30 08:40 UTC the assets come from R2 behind Cloudflare (`assets.hasu-archive.com`, `docs/asset-server.md`,
"Cloudflare R2"). Cloud Monitoring can't see Cloudflare, so two things read its GraphQL Analytics API
(`services/shared/cloudflare.mjs`) with a read-only token (Zone Analytics Read on `hasu-archive.com`, Account Analytics
Read; secret `hasu-cf-analytics-token`, made by `services/cf-watch/deploy.sh` from `~/.config/hasu/cloudflare-analytics-token`):

- **The admin's Overview** shows, for the window picked: requests, bytes sent, the share of bytes from Cloudflare's cache,
  5xx errors, requests blocked (and how many of them browsers), R2's reads and writes; requests per day (from cache or
  not); user agents by family ("Safari on iPhone"); blocks by rule and by user agent. Read live, cached 2 minutes with
  the rest; without the token (a local run) the panels don't show.
- **hasu-cf-watch**, a Cloud Run job (`services/cf-watch/`, its own account with only the secret) run at :10 every hour
  by Cloud Scheduler (`hasu-cf-watch-hourly`): the last full hour as one `cf-watch` log line (requests, hits, misses,
  bytes, 5xx, blocks by rule, R2 Class A/B), and a WARNING `cf-watch-alert` line per limit crossed
  (`WATCH_LIMITS` in `cloudflare.mjs`), which `hasu_cf_alerts` counts and "hasu R2: traffic alert" emails.

What the Free plan gives (each dataset's `settings` in the API, read 2026-12-30): `httpRequestsAdaptiveGroups` (grouped
requests: cache status, status, user agent, country, the WAF's `securityAction` / `securitySource`; kept 31 days, at most
30 per query), `httpRequests1dGroups` (daily totals, a year), `httpRequests1hGroups` (hourly, 3 days),
`firewallEventsAdaptive` (each security event, 31 days; its grouped form is off on Free), and per account
`r2OperationsAdaptiveGroups` / `r2StorageAdaptiveGroups` (90 days). So nothing has to be stored here. Blocks are counted
from the request dataset (`securityAction: "block"`), grouped only by source so no row limit cuts them (and browsers'
by the same with `userAgent_like: "Mozilla/%"`; their distinct addresses are counted, never returned), by source: `firewallCustom` (the not-a-browser rule),
`ratelimit`, `firewallManaged` (Cloudflare's own free managed rules). The adaptive datasets sample big windows; the
daily totals don't. The user agent rankings keep their top 500 (blocked: 50) rows; the totals beside them don't depend
on that. "From Cloudflare's cache" counts `hit`, `stale`, `updating` and `revalidated`, as the daily totals'
`cachedRequests` do.

For a one-off crawler check like the Cloud CDN's request logs allowed: the same API grouped by `clientIP`, `userAgent`
and `clientCountryName` (all on the Free plan, checked 2026-12-30; `clientAsn` isn't), or the zone's Security events
page. Keep IPs out of issues and the repo (they're public).

## Not covered yet

- **Spend.** Billing data isn't exported, so neither the site nor the dashboard shows cost. The only cost
  signal is the budget "hasu-archive: $50/month" (since 2026-12-15, scoped to this project; the user picked the
  amount, about 25% above the ~$40/month pace of December 2026, measured in the old project with `archive/` and
  `dump/` already stored): emails at 50%, 90%, every 100% from 100% to 3000% (since 2026-12-29, the user's
  ask), and when the month's forecast passes 100%. It alerts only; nothing stops spending. Turning on billing export to
  BigQuery would let the site chart spend, from that day on.
- **December 2026 ran far over that pace**: the budget's 700% alert ($350) came on 2026-12-31 08:05, so about $350–400
  (billing lags about a day). On 2026-12-29 it was estimated from usage, not the bill, at $550–650, too high (bucket
  `network/sent_bytes_count`, the load balancer's `response_bytes_count` by `cache_result`, Cloud Run, at the prices in
  `docs/asset-server.md`, "Cloud CDN"). About 3.5 TiB went straight from the buckets, most of it Dec 8–17, before the
  CDN; the CDN served 1.7 TiB from Dec 18. In late December the CDN served 80–380 GB a day, about $15–20 a day. The
  bucket's sent bytes include the CDN's fills (free); what it sends beyond them is GCS-link egress, about 30 GB a day
  since the CDN (#752).
- **After the move off GCS** (2026-12-30/31, #753, #755), measured from usage on 2026-12-31: the CDN fell to under 1 GB
  per 6 h (old tabs), the bucket's remaining reads were the mirror's, in-region and free. What GCP still costs: Cloud
  Run, the source material in Coldline (~557 GB, about $4 a month), `campus-web/` (a few GB, Standard) and
  `gs://hasu-archive-docs`'s public downloads (2–4 GB a day of docs images, about $10 a month; moved to R2 the same day,
  #962, so only links from outside the repo and GitHub still reach it). Roughly $5–10 a month, inside the $50 budget; R2 bills separately (storage ~$1 a month, reads and writes within the free tier).
