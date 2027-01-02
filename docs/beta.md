# The beta lane

A copy of the site for a handful of testers, with features that aren't on `main` yet (#206). Each tester opens the
site once with their own invite link, uses it as usual, and sends feedback from a button on every page. A feature
goes to everyone (merged to `main`, so GitHub Pages) when the user says go **and** no feedback report flagged as a
blocker is still open.

Decided with the user on 2026-12-17: a standing lane rather than a one-off; a server that checks who's coming in
rather than a shared password (GitHub Pages is static, so it can't check one); an in-app feedback button; testers
managed from the admin site; deployed by a script agents run, not by GitHub Actions (which has no GCP credentials).
The first feature through it is the character viewer (#161, PR #172).

Changed on 2026-12-18 from Sign in with Google to per-tester invite links (a friend's suggestion). Google sign-in
needed a Google account per tester, each added by hand as a test user while the OAuth app is in Testing, and Google
blocks sign-in in embedded webviews ("disallowed_useragent"), which some chat apps open links in. An invite link
works in any browser. What it
gives up: a forwarded link lets in whoever gets it, until that tester is removed and added again for a new one.

## How it fits together

```
tester's browser ── https://beta.hasu-archive.com/<any page>?invite=<their token>   (since 2026-12-31, "At the edge")
   │ a tester's session: the page or file straight from the Worker's copy of the build
   │ the rest (an invite, signed out, /api/*): on to Cloud Run, as before
   ▼                                                  (https://hasu-beta-396219585185.us-central1.run.app still works)
   │ a valid token: a session cookie, and a redirect to the same address without it
   │ no cookie and no token: a page saying to open the invite link
   ▼
Cloud Run hasu-beta (services/beta/server.mjs) ── session cookie, its tester still on testers.json?
   │ yes: the file from gs://hasu-archive-beta/site/<path> (the built `beta` branch)
   │ POST /api/feedback: reports/<id>.json (+ .jpg) in the same bucket
   ▼
assets (models, lives, audio) come from the signer, as on the main site: its ALLOWED_HOSTS has hasu-beta's two URLs

hasu-admin (services/admin/) ── Testers tab edits testers.json and copies invite links; Feedback tab lists reports/
```

| Piece | Where |
| --- | --- |
| The `beta` branch | `main` plus the features being tested, merged in (merge commits, not squashes). |
| The edge | A Cloudflare Worker, `hasu-beta` (`services/beta/edge/`), at `beta.hasu-archive.com`: the build for testers' sessions, the rest on to Cloud Run ("At the edge"). |
| `hasu-beta` | Cloud Run, `us-central1`, project `hasu-archive`: `services/beta/`. 256 MiB, one instance at most, scales to zero (the first page after a quiet spell waits a second or two for it to start). |
| `gs://hasu-archive-beta` | Private (public access prevention, uniform access), `us-central1`. `site/` the build, `testers.json`, `reports/` (`services/shared/betaStore.mjs`). |
| The beta build | `VITE_BETA=1`: `__BETA__` in `vite.config.ts`. Adds `src/beta/` (the feedback button) and sends no load or read reports (they'd skew the admin's Loads and Reading for the real site). The site's own build has none of it: check with `grep -rl "Send feedback" dist` after `npm run build`. |
| Signed out | Pages get a short page saying to open the invite link (no script, nothing from other sites); other files a 401, except the manifests and icons at the root (`*.webmanifest`, `*.ico`, `*.png`), which browsers fetch without cookies. |
| Link previews | A crawler has no session, so the signed-out page carries the requested page's own link-preview tags (`<title>`, `description`, `og:*`, `twitter:*`), copied from its head in `site/`: a gacha banner's or a card's own page (`gacha/<id>.html`, `card/<series>.html`, written by the build) shows the banner or card in Discord rather than nothing, and `gacha.html?g=<id>` / `cards.html?c=<series>` get their item's page's tags. Nothing else of the page and no script. `robots.txt` allows those paths (and still disallows the rest), for the crawlers that honour it (Twitterbot; Discord's doesn't read it); pages still say `noindex`. Added 2026-12-19 (docs/gacha.md, "Shared links"). |
| Invites | `?invite=<token>` on any address, checked against `testers.json`. The cookie is `hasu_beta`: HMAC-signed with the tester's id (`services/shared/auth.mjs`'s session, shared with the admin site), HttpOnly, 90 days, **SameSite=Lax**: a link tapped in a chat app is a cross-site navigation, and a Strict cookie (the admin's) isn't sent on it, so testers would land on the signed-out page every time. An unknown token gets the signed-out page with "doesn't work anymore". Opened and refused invites are logged as `beta-login`. |

## At the edge

Since 2026-12-31 (#912) testers use **`https://beta.hasu-archive.com`**, a Cloudflare Worker (`services/beta/edge/`)
in front of Cloud Run. Measured over the 7 days before, Cloud Run alone had 88 cold starts (each first page waiting a
second or two), server time p50 123 ms and p95 549 ms, and every page and script crossed to Iowa.
- **What it serves:** the built `beta`, from the Worker's static assets, to a request with a valid `hasu_beta` cookie.
  It checks the cookie the way `auth.mjs` signs it, with the same `SESSION_SECRET`, so one cookie works on both
  addresses' servers. Headers as Cloud Run's: `no-cache` for pages, a year for `static/`, 5 minutes for the rest,
  `noindex`. The root's manifests and icons go to anyone, as on Cloud Run.
- **What it sends on to Cloud Run**, unchanged, with `X-Forwarded-Host` (so a POST's `Origin` checks out): `?invite=`
  (the cookie it sets is this host's), a signed-out page and its link previews, the 401s, `/api/*`, `/_beta/`,
  `robots.txt`. The invite logging, the feedback caps and the GitHub issues stay in `server.mjs`.
- **Taking a tester off** ends their access within a minute or so, at most about three: the Worker gets the tester ids
  from Cloud Run's `GET /api/edge/testers` (ids only; it answers only to `Bearer` HMAC-SHA256(`SESSION_SECRET`,
  "hasu-beta-edge-testers")). It uses them for a minute, fetches new ones behind requests up to 3 minutes, and after
  that waits for them. A list up to 10 minutes old is used only while Cloud Run can't answer (a failed fetch isn't
  tried again for 10 s); past that, an unexpired cookie gets the build (its `/api/*` calls still go to Cloud Run).
  Without `SESSION_SECRET` every request goes on to Cloud Run. Its cache and public-file rules are Cloud Run's
  (`services/beta/siteRules.mjs`).
- **Two builds, never mixed:** the edge's build (CI) and the bucket's (`deploy-site.sh`) are separate builds of the same
  commit, and their hashed file names differ (`__BUILD_ID__` in `vite.config.ts` is the build's time; also the short
  SHA's length, 7 in CI and 9 here, 2026-12-31). Each address serves only its own: the Worker never sends a tester's
  file request to Cloud Run, which would 404 a script its page names.
- **Deploying:** `.github/workflows/beta-edge.yml` builds and deploys the Worker on every push to `beta` (`rebuild.sh`),
  from the same commit `deploy-site.sh` uploads to the bucket. The token is the repo secret `CLOUDFLARE_WORKERS_TOKEN`
  (the user's; Workers Scripts and Workers Routes, Edit). Nothing to run by hand.
- **Previews:** a PR with base `beta` gets a Preview of its own, `https://pr-<N>-hasu-beta.hasu-archive.workers.dev` (the account's workers.dev subdomain, registered 2026-12-31),
  posted as a comment on the PR, updated with each push and deleted when the PR closes. A tester (or you) opens it with
  their invite link once (`…/?invite=<token>`: a new address is a new site to the browser). They need `preview_urls`
  in `wrangler.jsonc`, which each production deploy applies (first turned on 2026-12-31 through the API's
  `…/workers/scripts/hasu-beta/subdomain`, `previews_enabled`). Checked 2026-12-31 on a throwaway PR (#932): built,
  commented, served a tester's page and its script, the signer took its origin (a look-alike on another account got
  403), and closing the PR deleted it. With preview URLs on, every uploaded version (each production deploy and each
  Preview push) also answers at its own `<version>-hasu-beta.hasu-archive.workers.dev` while Cloudflare keeps it;
  each is the same Worker, so the same invite cookie gates it, and the code is public on GitHub anyway. The setting
  reaches production with the first rebuild after it's on `main`; until then a production deploy from an older `beta`
  would switch Previews off (turn them on again through the API, above). Previews run the PR's
  Worker and build against the real Cloud Run, tester list and feedback. The Grand Prix doesn't work on them (its
  `GP_ORIGINS` has no pattern).
- **The secret:** `SESSION_SECRET` is the Worker's secret and the Previews' base config secret, copied once from
  Secret Manager's `hasu-beta-session-key` with the Cloudflare API (a new session key needs both copied again):
  `PUT /accounts/<account>/workers/scripts/hasu-beta/secrets` and a merge-patch of `previews_base_config` on
  `/accounts/<account>/workers/workers/hasu-beta`.
- **A new address is a new site to the browser:** each tester opens their invite link once on it (the admin's **Copy
  link** gives the new address), an installed beta app is installed again from it, and its downloads are fetched again.
- **Rollback:** the run.app address keeps working as before. Taking the Worker's custom domain off (dashboard, Workers
  & Pages → hasu-beta → Domains) ends the new one; point the admin's `BETA_SITE_URL` back for invite links.
- **Not in Terraform** (`services/cloudflare/`): Wrangler owns the Worker and its custom domain, whose DNS record is
  Cloudflare's, read-only.

## Testers

Add them by name on the admin site's **Testers** tab (`testers.json`: an id, the name, a random 24-byte token and
when they were added). Their name is what their feedback reports carry. **Copy link** gives their invite link;
send it to them however you like. Opening it once lets that browser in for 90 days; a new phone or browser needs
the link again. The owners have no way in of their own: add yourself as a tester too.

A change takes effect within a few minutes: Cloud Run re-reads the list every 60 s and the edge within about three
("At the edge"; while Cloud Run can't be reached for over 10 minutes, the edge lets any unexpired cookie in), and a
session whose tester is no longer on it stops working. If a link gets passed around, remove the tester and add them again: they get a new id
(which ends every session the old link started) and a new token. The tokens sit in the private bucket and show only
on the admin site; the request logs of `hasu-beta` have them too (in the URL of the first request; the edge Worker keeps no logs, as
they would record it), which only the
project's owners can read.

To send a tester a page (e.g. `…/characters.html?who=g`, Ginko), paste it in the box above the list before **Copy
link**: the link opens that page. A tester who's already been in can be sent plain page links, on the address they
signed in on: one signed in only on the run.app address needs an invite link once for `beta.hasu-archive.com`.

## Feedback

The **Beta** tab on the left edge of every page (testers can drag it up or down; the spot is kept per device) opens
a sheet: a text box, a picture of the 3D view taken as they tapped (with a checkbox to leave it out), and a line
saying what else goes along. A report has the text, the JPEG (at most 1600 px on its long side), the page's URL, the
user agent, the viewport, the connection type, the build's commit, the last 20 errors on the page (uncaught,
unhandled rejections, `console.error`), and the tester's name and id (from the session).

- The picture is the page's biggest canvas. The beta build creates WebGL contexts with `preserveDrawingBuffer`
  (`src/beta/early.ts`) so the last frame can be read at any moment: a paused player only redraws when something
  changes, and without it the read came back black (checked 2026-12-17 on a paused live). It costs a buffer copy
  per frame, in the beta only, so a tester's frame rate runs a little under the site's: keep that in mind for
  performance reports. The alternative, each viewer rendering one frame for the button on demand, needs a hook in
  every viewer (the character page included) and was left for later. Page chrome (buttons, subtitles drawn in
  HTML) isn't in the picture.
- Limits: 30 reports per tester and 300 in all per UTC day (counted in memory, hence one instance; a restart starts
  the day's counts over), 4000 characters, 2.5 MB of JPEG.
- The Feedback tab reads the newest 1,000 reports (it says so when there are more); its blocker count is over those.
- **Each report with text is filed as a GitHub issue** (since 2026-12-23, the user's call; `services/beta/feedbackIssue.mjs`)
  as the service stores it, so the report carries its link from the start (the beta's account can't rewrite a stored
  report). It's what **Make issue** makes (below): the text, the page, the device, the build, the last 8 errors, the
  report's id; never the tester's name (the repo is public) or the picture (it can show a tester's own photo: it stays
  in the bucket, on the Feedback tab). An invite token and signed links' queries are cut out of the URLs, and the
  tester's words mention nobody and link no issue (a zero-width space after `@` and `#`); Make issue scrubs the same.
  A report whose store write fails has its issue closed (the tester sends again). Labels:
  `beta-feedback`, `needs-check` and the page's area (`character-viewer` for `characters.html`, `live` for
  `live.html`); a report on a page in `BETA_FEEDBACK_PARENTS` (`env.yaml`, e.g. `"/characters.html=464"` during the
  character viewer's re-release; cleared once #464 shipped) goes under that issue as a sub-issue, alongside the store
  write. A report with only a picture isn't filed. GitHub
  gets 8 s a request (an issue made after a timeout would get a second from Make issue, so it's long); if it
  fails the report is stored without a link (`beta-feedback-issue-failed` in the logs) and Make issue still works. The
  feedback sheet tells testers their words become a public issue. The token: a fine-grained GitHub token for
  `coolguy5530/hasu-web-reader` only, with Issues read and write and nothing else, in Secret Manager as
  `hasu-beta-github-token` (the user makes it: `printf %s "$TOKEN" | gcloud secrets create hasu-beta-github-token
  --project=hasu-archive --data-file=-`, or `gcloud secrets versions add` to replace it); `deploy.sh` mounts it as
  `GITHUB_TOKEN` when it exists, and without it nothing is filed.
- On the admin's **Feedback** tab: mark a report a blocker or resolved; **Make issue** opens a prefilled GitHub issue
  (label `beta-feedback`; the tester's name isn't in it, since the repo is public) for a report that has none; paste
  the issue's URL back so the report links to it. Agents read reports with `gcloud storage cat gs://hasu-archive-beta/reports/<id>.json` (and
  the `.jpg`).

## Crashes

A beta page that ends without closing (out of memory, a renderer crash, the browser discarding a background tab) is
reported by the next page opened in that tab: `src/beta/early.ts` keeps a marker in the tab's sessionStorage (written
every 5 s while on screen and on visibility changes, closed on `pagehide`), and a page that finds one left open posts it to
`POST /api/tab-end`. The service logs it as a WARNING `beta-tab-end` event (`how`: `killed` on screen,
`killed-hidden` in the background, `discarded`; `page`, the story part or live as `id` with the `line` reached and
`parts` opened, `ranS` seconds it ran, `gapS` from its last marker to the report, `heapMB` its JS heap (Chrome only),
`build`, `ua`, the tester's name), so it shows on the admin's **Events** tab. It's the main site's own watch
(`src/tabEnds.ts`), whose ends go out there with the story and live pages' load reports; the beta sends none, so
before 2026-12-21 a crash on it left nothing (an out-of-memory crash in the character viewer then story reader that
day). A crash with no next page in the tab (the tester closed it) goes unseen. A tab Chrome duplicated starts with
a copy of the marker: the page it names is asked over a `BroadcastChannel` first and nothing is sent if it answers.
Limits: 50 per tester and 500 in all per UTC day, 2 KB a report.

## The installed beta (since #656, 2026-12-27)

Testers can install the beta as an app of its own, beside the site's (`docs/standalone-app.md`, phase 1): "Install app" on
the beta's front page (Chrome and Edge), or Add to Home Screen (Safari).
- **Its own app:** `vite.config.ts` `betaApp` rewrites the beta build's manifests ("Hasunosora Archive Beta", "Hasu Beta")
  and icons. Those are `public/*-beta.png`, the site's icons with a BETA band. It also rewrites the Home Screen name
  (`apple-mobile-web-app-title`) and the touch icon. CI checks all three.
- **The service worker** runs there as on the site (`docs/asset-server.md`, "Offline: the service worker", "Downloads"),
  so the installed beta opens offline and plays downloads. Its precache is fetched with the tester's cookie, and a
  signed-out browser never installs it (the files answer 401).
- **Invites inside the app:** an iPhone's Home Screen app keeps its own cookies, so an invite opened in Safari doesn't
  carry over. The signed-out page has a box to paste the invite link into, a plain GET form (its CSP allows
  `form-action 'self'`). `server.mjs` `inviteToken` reads the token out of a pasted link. Offline, the worker serves the
  cached pages, and the 90-day cookie is checked again once the app is back online.
- **Updates:** a new build's worker waits for the open pages, so the app shows "New version · Reload"
  (`src/app/pwa.ts`), and Reload switches to the new build. An app left open also looks for an update when it comes
  back to the screen, at most hourly.
- **Feedback and crash reports** work as in a tab (the same pages).

## Working on the lane

**How the beta is built** (since 2026-12-23, #456, the user's call). `beta` is rebuilt, never committed to: `main`
plus the slice branches `beta-slice/<name>` listed in `services/beta/slices.txt`, merged in that order by
`services/beta/rebuild.sh`. It replaced merging `main` into a long-lived `beta`, which by 2026-12-22 conflicted in 581
files: 538 generated card JSONs (one line each, regenerated on both sides) and about 40 code files, because features
reached `main` as squashes or ports while `beta` kept their original commits, so git saw no shared history and every
later edit on either side conflicted again.

- **The slices**: `shared`, `gacha` (the card pages' held
  work, #432, #451, #459, waiting on LLLLVoices' permission; the collection; This day's badge), `calendar`, `read-on` (Read
  on and the live viewer's way back to the story), `calls-mix`, `my-camera`, and the side quests `otaku-mode`,
  `sifas-motion` and `campus-walk`; `idol-stage` (School Idol Stage, #490); `timed-comments` (the game's chat panel in the
  live viewer and timed comments, #1042, since 2027-01-01). (`character-viewer` went to `main` on
  2026-12-25, #464; `pjsk-mv`, the MV player, on 2026-12-27, without its SEKAI tab.)
- **Each file that differs from `main` belongs to one slice** (`services/beta/owners.py`): a feature's own files to its
  slice, a file several beta features change (the live viewer, the exports and screenshots, the build config, a few
  scripts) to `shared`. Slices never share a file, so merging them all into `main` can't conflict. Docs and `CLAUDE.md`
  are `main`'s (they describe beta features as beta-only), except a side quest's own docs, which stay on its slice. The
  asset version tables belong to no slice: the rebuild regenerates them.
- **`services/beta/rebuild.sh`** (run after anything changes in `main` or a slice): `origin/main`, each slice merged in,
  the asset version tables regenerated, a typecheck, then `beta` force-pushed over the `beta` it started from and
  deployed (`deploy-site.sh`). `--no-push` checks only. It stops when a slice conflicts with `main` (`main` changed a file
  the slice owns): merge `origin/main` into that slice, resolve it there, push the slice and run it again. That's the only
  sync there is, and only for files both changed.
- **The first rebuild's reference**: the old `beta` (c9982f4b, kept as the branch `beta-before-rebuild`) merged with
  `main` once, by hand (beta's copy of each file with `main`'s own later fixes re-applied: three r187, blinks, the
  character viewer's world matrices, the lost WebGL context, Hide cards, cover stills), then cut into the slices; `main`
  plus the slices rebuilt it file for file.

**Changing a beta feature.** Branch off `origin/beta`, work, and open a PR with base `beta`: its diff is just your
change. Land it with `services/beta/land.sh <PR>`, not GitHub's merge: each changed file goes to the slice that owns it
(a 3-way apply onto `beta-slice/<name>`), the PR is commented on and closed, and the beta is rebuilt and deployed. A
landing stops before pushing anything if a part doesn't apply: bring the branch up to date with `origin/beta` and land it
again. Doc changes go to `main` as their own PR (docs-only can go straight there): `land.sh` stops on a change that has
them. A new file lands in `shared` unless `owners.py` has a rule for it. `rebuild.sh` refuses to push over commits on
`beta` that no rebuild made (they'd be lost): land them in their slices first (`--replace` was for the switch only).

**Never commit, merge or push to `beta` itself**: the next rebuild drops it. A checkout of `beta` follows with
`git fetch && git reset --hard origin/beta`.

**A new feature in beta.** Add its slice on `main` (a rule in `owners.py`, a line in `slices.txt`), push its branch
(made off `main`, touching only its own files) as `beta-slice/<name>`, and rebuild. Its changes to files another slice
owns go through `land.sh` instead (a PR with base `beta`), which puts them in those slices.

A page in a feature that has its own entry (like `characters.html`) needs the beta lines its siblings have at the top
of their entry module (`src/main.tsx`): `if (__BETA__) { betaEarly(); void import("./beta")… }`.

**Asset versions on `beta`.** The lane's own bucket folders (#310, 2026-12-20): School Idol Stage's (`live/idol-stage/`),
the SIFAS dances (`live/sifas-*`), the campus walk's minigame HUD (`live/campus-hud/`, since 2026-12-30), its places from the
reference (`live/campus-mirror/`, since 2026-12-30), its day's sky and cherry sprays (`live/campus-day/`, since 2026-12-30) and
its copies of the story's courtyard and gate sets (`3d/ppadv-campus/`, since 2026-12-31):
`BETA_PREFIXES` / `BETA_FOLDERS` in `scripts/update_asset_versions.py`. They're versioned in `src/assetVersionsBeta.ts`, which
only the beta build and dev servers read (`assetPaths.ts`; `main`'s production build leaves it out, checked: 0 of its entries
in `main`'s bundle). A feature branch's own production build (CI, preview) without `VITE_BETA=1` loads them unversioned. Every branch's regeneration writes both files the same way, so nothing needs a flag. A new
beta feature with its own bucket folders adds them to those lists; when a feature goes to everyone, take its folders off them
so `main`'s file versions them (`3d/room_thumbs/` and `assets/official/` came off with the character viewer's re-release on 2026-12-25). (The first merge of this into `beta` may conflict on the generator's `PREFIXES` line, where
`beta` had added `gacha`, and in `src/assetVersions.ts`: keep `main`'s and regenerate.)
The gacha's folders came off these lists with its release to the site (PR #265, 2026-12-21): they're versioned in
`src/assetVersionsGacha.ts`, which only the gacha's pages load and register (`addAssetVersions`), so every other page's
table stays as it was; `gacha/launcher`, the front page's gacha button, is in the shared table. The collection
(`collection.html`) and the calendar (`calendar.html`) stay beta only: `vite.config.ts` builds them only with `VITE_BETA=1`,
and the gacha menu's コレクション opens the card view (`cards.html`) outside the beta.
The MVs' folders (`pjsk/mv/`, `pjsk/ui/`) came off them with the MV player's release (2026-12-27) the same way: into
`src/assetVersionsMv.ts`, registered by the player and its song list (`src/mv/versions.ts`), as their 2,545 entries
would have nearly doubled every page's table.
The campus walk's Unity web build (`campus-web/`) is in no table since 2026-12-29 (hasu-campus #165): the page reads the
build it plays from `campus-web/current.json` and versions its files by the build's id, as a build's folder is never written
again, so a campus release needs no regenerated versions and no beta deploy (docs/asset-server.md, "The campus walk's web
build"). From 2026-12-27 to then it had one version for the whole folder, `"campus-web"` in `src/assetVersionsBeta.ts`.

**The MV data is stored gzip-encoded** (2026-12-21): `pjsk/mv/<id>/{motion,face,camera,stage,penlight}/…bin`, 1.26 → 0.78 GB
in the bucket, read the same way (`fetch` → `arrayBuffer()`, decoded by the browser). Uploads encode them like a live's chunks
(`upload_assets.py`; `upload_assets_gcs.sh` before #755), and `uv run scripts/check_store.py pjsk/mv` checks the store
against the bucket. The daily ingest runs `main`'s code since 2026-12-27 (#639), so new MVs upload gzip-encoded too.

**Fixes from feedback** go through `land.sh` like any beta change, so the feature's slice has them.

**Going to everyone.** When the user says go and the Feedback tab shows no open blocker: a PR to `main` with the
feature's files (its slice's, `git checkout origin/beta-slice/<name> -- <files>`, and its part of `shared`'s), a page's
build input no longer behind `VITE_BETA`, its bucket folders taken off `update_asset_versions.py`'s beta lists ("Asset
versions on `beta`" above), and its slice taken out of `slices.txt` and `owners.py`; then rebuild.

**Nothing in beta** is fine: an empty `slices.txt` makes `beta` equal `main`, and testers see the current site.

**What's in it** (2026-12-19): the character viewer (#161, `agents/p2-161`, PR #172; merged to `main` on 2026-12-21, taken back off the site the same night for more fixes, and re-released to the main site on 2026-12-25, #464, `docs/live-viewer.md` "Character viewer"), My camera (#187, only in `beta`:
its PR was closed), the gacha button on the front page (#156), and two side quests the user put in on 2026-12-19, which
stay off `main` (CLAUDE.md, "Workflow"): **SIFAS dances** (`sifas-motion`, draft PR #4; `live.html?live=sifas-so1060`,
in the bucket for the testers since that day: paste that page into the Testers tab's box for an invite link that opens
it) and **otaku mode** (`otaku-mode`, draft PR #267; the Player (otaku mode) checkbox in any Fes×LIVE).
**Project Sekai MVs** (`pjsk-mv-spike`, draft PR #114) went in on 2026-12-19 (0d43feaf, merged on a detached HEAD): the
MV player at `live.html?mv=<id>`, listed on the front page's SEKAI tab since 2026-12-20 (below).
All 228 MVs play their dances, camera, faces, vocals, stage, effects and post effects from `pjsk/mv/` in the bucket
(every MV's stage since 35a10798, 2026-12-19) (`docs/pjsk-mv.md`). The merge kept `beta`'s
picker (no head tab) and `writePose`. **It went to the site on 2026-12-27** (`agents/sekai-mv-release`, the user's go)
without its tab, on the beta too: the front page's 「セカイにようこそ～」 stamp, which had opened the story with a Project
SEKAI cast, opens the song list (`?tab=sekai`, a view with no tab button).
**Front-page tabs** (beta 2026-12-20): their release to the site (2026-12-22, `agents/home-release`, after the gacha's
PR #265) brings the Lives and Story tabs with the Gacha and Cards links (2026-12-22: Gacha opens the gacha page's This
day section rather than a tab of its own), the phone's bar (Lives · Story · MENU · Gacha · Cards), the game's MENU
window with its gacha button and icon grid and light mode
(docs/ui.md, "Navigation" and "Light mode"). The 3D Viewer tab (with the demo and Members row, and MENU's Collection tile)
joined the site with the character viewer's re-release on 2026-12-25 (#464). Still beta only, behind `__BETA__`: the 3D Viewer tab's Walk the campus link (2026-12-27), and This
week's calendar link and mini calendar (the SEKAI tab was too until 2026-12-27, when the MVs went to the site behind the
stamp instead). The beta-only section's module isn't on `main`, so `src/Home.tsx` finds it with `import.meta.glob`
(`BETA_PARTS`) and a `main` build has none.
**The front page's whole width and Story tab** (beta 2026-12-20 to 12-22) went to the site on 2026-12-22
(`agents/front-page-release`, the user's go): the whole width with more columns, the launchers in MENU only, any concert
on the stage with its venue and story line, the labelled sliding moments, the phone's setlist sheet with the song
jackets, the header's icons, and the Story tab as the reader's own chapter menu with the reader's story timeline (the
Fes×LIVEs among the chapters, the paging arrows; `StorySelector`, `EpisodeTimeline`, `EdgeArrows`). Still beta only: Read
on (the reader's auto-continue) and the live viewer's Up next back to the story. `src/Home.tsx` is now one file for both:
merging `main` back into `beta` takes `main`'s (its `BETA_PARTS` finds the beta's sections there).

**The campus walk** (`agents/campus-walk`, `docs/campus.md`) went in on 2026-12-22: `campus.html`, made by the beta build
only, linked from the 3D Viewer tab ("Walk the campus", 2026-12-22, the user's ask; the link was lost in the slice
rebuild and came back on 2026-12-27, behind `__BETA__` in `src/Home.tsx`). **The Unity version** (`campus-full.html`,
2026-12-27, the user's go; computers only, about 300 MB) plays hasu-campus's Unity WebGL build from `campus-web/` in the
bucket, and was the beta's campus on computers from 2026-12-27 (the user: "campus-full.html will replace the campus
walk") to **2026-12-31**, when the user switched computers back to the three.js walk, its port having the places, doors,
rooms and all twenty Fes×LIVE concerts (#834): Walk the campus opens `campus.html` on every device, and the walk links the
Unity version on computers ("Unity version", top right), kept for an overlap so testers can compare. Stopping it is the
user's later call (#838); `docs/campus.md` on the slice, "The Unity version".
**Stage 30's screen movies** (#141) went in on 2026-12-20, from `main`: the play-off arena's circle and stairs rebuilt from
the broadcast (`fes-20250126-2`: KEY of Like 303 s, ジョーショーキリュー 597 s, バアドケージ 916 s, the MC 1481 s;
`fes-20250126`: AURORA FLOWER 954 s). The code is on `main` behind `__BETA__` (`venueAt` in `venueScreens.ts`), so the
site shows those screens off; going to everyone is taking that check out.

## Deploying the service

`services/beta/deploy.sh` (needs the user's OK: it changes GCP). It creates, if missing, the `hasu-beta` service
account, the bucket (granting the beta account object read and create, never overwrite or delete, and hasu-admin's
account object read/write), and the `hasu-beta-session-key` secret, lets the service read `hasu-beta-github-token`
if the user has made it (Feedback, above), then deploys from a staging folder holding `services/beta/` and
`services/shared/`. After the first deploy:

1. Redeploy the signer (`services/asset-signer/deploy.sh`) so its `ALLOWED_HOSTS` has the beta's hosts.
2. Redeploy hasu-admin (`services/admin/deploy.sh`) for its Testers and Feedback tabs (`BETA_BUCKET`,
   `BETA_SITE_URL`).
3. Run `deploy-site.sh` from `beta`.

The switch to invite links (2026-12-18) needs both services redeployed together, and the `beta` branch brought up to
date with `main` and deployed (its feedback button reads the tester's name from `/api/me`). Every Google sign-in
session ends with it; testers come back through their invite links.

## Trying it locally

Both servers can use a local folder instead of the bucket (`BETA_LOCAL_DIR`, `services/shared/dirStorage.mjs`; never
in the image). Keep the folder out of `/tmp` (CLAUDE.md, "Workflow"), e.g. `~/.cache/hasu-web-reader/beta-local`:

```sh
L=~/.cache/hasu-web-reader/beta-local
VITE_BETA=1 VITE_BETA_SHA=local VITE_BASE_PATH=/ VITE_REMOTE_ASSET_PREFIXES= \
  VITE_ASSET_BASE_URL=https://hasu-asset-signer-396219585185.us-central1.run.app npx vite build --outDir $L/site --emptyOutDir
BETA_LOCAL_DIR=$L SESSION_SECRET=$(openssl rand -hex 32) PORT=8091 node services/beta/server.mjs
BETA_LOCAL_DIR=$L BETA_SITE_URL=http://localhost:8091 ADMIN_DEV_LOGIN=1 ALLOWED_EMAILS=you@example.com GCP_ACCESS_TOKEN=unused \
  SESSION_SECRET=$(openssl rand -hex 32) PORT=8090 node services/admin/server.mjs
```

On `http://localhost:8090/#testers` (the dev sign-in button: localhost only, never with `NODE_ENV=production`), add
a tester and open their copied link; the signer already allows `localhost`, so models and lives load. Reports land
in `$L/reports/` and show on `http://localhost:8090/#feedback`. Tests: `node services/beta/server.test.mjs` (also
in CI).
