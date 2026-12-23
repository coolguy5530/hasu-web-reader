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
tester's browser ── https://hasu-beta-396219585185.us-central1.run.app/<any page>?invite=<their token>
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
| `hasu-beta` | Cloud Run, `us-central1`, project `hasu-archive`: `services/beta/`. 256 MiB, one instance at most, scales to zero (the first page after a quiet spell waits a second or two for it to start). |
| `gs://hasu-archive-beta` | Private (public access prevention, uniform access), `us-central1`. `site/` the build, `testers.json`, `reports/` (`services/shared/betaStore.mjs`). |
| The beta build | `VITE_BETA=1`: `__BETA__` in `vite.config.ts`. Adds `src/beta/` (the feedback button) and sends no load or read reports (they'd skew the admin's Loads and Reading for the real site). The site's own build has none of it: check with `grep -rl "Send feedback" dist` after `npm run build`. |
| Signed out | Pages get a short page saying to open the invite link (no script, nothing from other sites); other files a 401, except the manifests and icons at the root (`*.webmanifest`, `*.ico`, `*.png`), which browsers fetch without cookies. |
| Link previews | A crawler has no session, so the signed-out page carries the requested page's own link-preview tags (`<title>`, `description`, `og:*`, `twitter:*`), copied from its head in `site/`: a gacha banner's or a card's own page (`gacha/<id>.html`, `card/<series>.html`, written by the build) shows the banner or card in Discord rather than nothing, and `gacha.html?g=<id>` / `cards.html?c=<series>` get their item's page's tags. Nothing else of the page and no script. `robots.txt` allows those paths (and still disallows the rest), for the crawlers that honour it (Twitterbot; Discord's doesn't read it); pages still say `noindex`. Added 2026-12-19 (docs/gacha.md, "Shared links"). |
| Invites | `?invite=<token>` on any address, checked against `testers.json`. The cookie is `hasu_beta`: HMAC-signed with the tester's id (`services/shared/auth.mjs`'s session, shared with the admin site), HttpOnly, 90 days, **SameSite=Lax**: a link tapped in a chat app is a cross-site navigation, and a Strict cookie (the admin's) isn't sent on it, so testers would land on the signed-out page every time. An unknown token gets the signed-out page with "doesn't work anymore". Opened and refused invites are logged as `beta-login`. |

## Testers

Add them by name on the admin site's **Testers** tab (`testers.json`: an id, the name, a random 24-byte token and
when they were added). Their name is what their feedback reports carry. **Copy link** gives their invite link;
send it to them however you like. Opening it once lets that browser in for 90 days; a new phone or browser needs
the link again. The owners have no way in of their own: add yourself as a tester too.

A change takes effect within a minute: the beta re-reads the list every 60 s, and a session whose tester is no
longer on it stops working. If a link gets passed around, remove the tester and add them again: they get a new id
(which ends every session the old link started) and a new token. The tokens sit in the private bucket and show only
on the admin site; the request logs of `hasu-beta` have them too (in the URL of the first request), which only the
project's owners can read.

To send a tester a page (e.g. `…/characters.html?who=g`), paste it in the box above the list before **Copy
link**: the link opens that page. A tester who's already been in can be sent plain page links.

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
  `live.html`); a report on a page in `BETA_FEEDBACK_PARENTS` (`env.yaml`: the character viewer's re-release, #464)
  goes under that issue as a sub-issue, alongside the store write. A report with only a picture isn't filed. GitHub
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

## Working on the lane

> **Paused for a migration (2026-12-23, #456; the user said go): do not merge, push or commit to `beta`.** Put beta
> work on its feature branch (kept up to date with `main`) and leave it there. `beta` is being rebuilt as `main` plus
> a list of feature branches by `services/beta/rebuild.sh`, and then force-pushed: a checkout of `beta` has to reset to
> `origin/beta` afterwards. Side quests (SIFAS motion, otaku mode, the Project SEKAI MVs, the campus walk) stay branches;
> beta-only pages ride `main` switched off. This notice goes when the new workflow below replaces it.

**Putting a feature in beta.** Its branch stays open as a PR to `main` (don't merge it there). Bring `beta` up to
date with `main`, merge the feature branch into it, push, deploy:

```sh
git fetch origin
git switch beta && git merge --ff-only origin/beta
git merge origin/main            # keep beta in step with the site
git merge origin/<feature-branch>
git push origin beta
services/beta/deploy-site.sh     # build and upload; refuses unless HEAD is origin/beta and clean
```

A page in the feature that has its own entry (like `characters.html`) needs the beta lines its siblings have at the top
of their entry module (`src/main.tsx`): `if (__BETA__) { betaEarly(); void import("./beta")… }`.

**Asset versions on `beta`.** The lane's own bucket folders (#310, 2026-12-20): the MVs (`pjsk/mv/`, `pjsk/ui/`),
SIFAS dances (`live/sifas-*`) and the character viewer's and front page's (`3d/room_thumbs/`, `assets/official/`):
`BETA_PREFIXES` / `BETA_FOLDERS` in `scripts/update_asset_versions.py`. They're versioned in `src/assetVersionsBeta.ts`, which
only the beta build and dev servers read (`assetPaths.ts`; `main`'s production build leaves it out, checked: 0 of its entries
in `main`'s bundle). A feature branch's own production build (CI, preview) without `VITE_BETA=1` loads them unversioned. Every branch's regeneration writes both files the same way, so nothing needs a flag. A new
beta feature with its own bucket folders adds them to those lists; when a feature goes to everyone, take its folders off them
so `main`'s file versions them. (The first merge of this into `beta` may conflict on the generator's `PREFIXES` line, where
`beta` had added `gacha`, and in `src/assetVersions.ts`: keep `main`'s and regenerate.)
The gacha's folders came off these lists with its release to the site (PR #265, 2026-12-21): they're versioned in
`src/assetVersionsGacha.ts`, which only the gacha's pages load and register (`addAssetVersions`), so every other page's
table stays as it was; `gacha/launcher`, the front page's gacha button, is in the shared table. The collection
(`collection.html`) and the calendar (`calendar.html`) stay beta only: `vite.config.ts` builds them only with `VITE_BETA=1`,
and the gacha menu's コレクション opens the card view (`cards.html`) outside the beta.

**The MV data is stored gzip-encoded** (2026-12-21): `pjsk/mv/<id>/{motion,face,camera,stage}/…bin`, 1.26 → 0.78 GB in the
bucket, read the same way (`fetch` → `arrayBuffer()`, decoded by the browser). Uploads stage them like a live's chunks
(`upload_assets_gcs.sh`), and `uv run scripts/gzip_live_chunks.py --only pjsk/mv --dry-run` checks the store against the
bucket. Testers have had the smaller files since 2026-12-21 (beta 914d8a09 updated only `beta`'s own `src/assetVersions.ts`
`pjsk/mv` lines, as `beta` hadn't merged #318 yet; when it does, that file must drop its `pjsk/mv` lines, which are read first
and would shadow `src/assetVersionsBeta.ts`: regenerate both after merging `main`). `pjsk-mv-spike`, which the daily ingest
runs, has `main`'s upload scripts since f54afe46 (2026-12-21), so new MVs upload gzip-encoded too.

**Fixes from feedback** go on the feature branch (then merge it into `beta` again and deploy), so the PR to `main` has
them.

**Going to everyone.** When the user says go and the Feedback tab shows no open blocker: merge the feature's PR into
`main` the usual way (CLAUDE.md, "Workflow"), with its bucket folders taken off `update_asset_versions.py`'s beta lists
("Asset versions on `beta`" above), then merge `main` back into `beta`.

**Nothing in beta** is fine: `beta` then equals `main`, and testers see the current site.

**What's in it** (2026-12-19): the character viewer (#161, `agents/p2-161`, PR #172; merged to `main` on 2026-12-21, then taken back off the site the same night for more fixes: only the beta
build makes its page and shows its front-page row, `docs/live-viewer.md` "Character viewer"), My camera (#187, only in `beta`:
its PR was closed), the gacha button on the front page (#156), and two side quests the user put in on 2026-12-19, which
stay off `main` (CLAUDE.md, "Workflow"): **SIFAS dances** (`sifas-motion`, draft PR #4; `live.html?live=sifas-so1060`,
in the bucket for the testers since that day: paste that page into the Testers tab's box for an invite link that opens
it) and **otaku mode** (`otaku-mode`, draft PR #267; the Player (otaku mode) checkbox in any Fes×LIVE).
**Project Sekai MVs** (`pjsk-mv-spike`, draft PR #114) went in on 2026-12-19 (0d43feaf, merged on a detached HEAD): the
MV player at `live.html?mv=<id>` (not linked from any page yet; paste e.g. `live.html?mv=474` into the Testers tab's box).
All 228 MVs play their dances, camera, faces, vocals, stage, effects and post effects from `pjsk/mv/` in the bucket
(every MV's stage since 35a10798, 2026-12-19) (`docs/pjsk-mv.md` on that branch). The merge kept `beta`'s
picker (no head tab) and `writePose`.
**Front-page tabs** (beta 2026-12-20): their release to the site (2026-12-22, `agents/home-release`, after the gacha's
PR #265) brings the Lives and Story tabs with the Gacha and Cards links (2026-12-22: Gacha opens the gacha page's This
day section rather than a tab of its own), the phone's bar (Lives · Story · MENU · Gacha · Cards), the game's MENU
window with its gacha button and icon grid (its コレクション opens `cards.html` outside the beta) and light mode
(docs/ui.md, "Navigation" and "Light mode"). Still beta only, behind `__BETA__`: the 3D Viewer and SEKAI tabs, the
Members row, the 3D Viewer demo, and This week's calendar link and mini calendar. The beta-only sections' modules aren't
on `main`, so `src/Home.tsx` finds them with `import.meta.glob` (`BETA_PARTS`) and a `main` build has none.
**The front page's whole width and Story tab** (beta 2026-12-20 to 12-22) went to the site on 2026-12-22
(`agents/front-page-release`, the user's go): the whole width with more columns, the launchers in MENU only, any concert
on the stage with its venue and story line, the labelled sliding moments, the phone's setlist sheet with the song
jackets, the header's icons, and the Story tab as the reader's own chapter menu with the reader's story timeline (the
Fes×LIVEs among the chapters, the paging arrows; `StorySelector`, `EpisodeTimeline`, `EdgeArrows`). Still beta only: Read
on (the reader's auto-continue) and the live viewer's Up next back to the story. `src/Home.tsx` is now one file for both:
merging `main` back into `beta` takes `main`'s (its `BETA_PARTS` finds the beta's sections there).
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
