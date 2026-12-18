# The beta lane

A copy of the site for a handful of testers, with features that aren't on `main` yet (#206). Testers sign in with
Google, use the site as usual, and send feedback from a button on every page. A feature goes to everyone (merged to
`main`, so GitHub Pages) when the user says go **and** no feedback report flagged as a blocker is still open.

Decided with the user on 2026-12-17: a standing lane rather than a one-off; real Google sign-in rather than a shared
password (GitHub Pages is static, so it can't check one); an in-app feedback button; testers managed from the admin
site; deployed by a script agents run, not by GitHub Actions (which has no GCP credentials). The first feature
through it is the character viewer (#161, PR #172).

## How it fits together

```
tester's browser ── https://hasu-beta-396219585185.us-central1.run.app/<any page>
   │ signed out: a sign-in page at that same address (Sign in with Google); signed in, it reloads into the page
   ▼
Cloud Run hasu-beta (services/beta/server.mjs) ── session cookie, then owner or on testers.json?
   │ yes: the file from gs://hasu-archive-beta/site/<path> (the built `beta` branch)
   │ POST /api/feedback: reports/<id>.json (+ .jpg) in the same bucket
   ▼
assets (models, lives, audio) come from the signer, as on the main site: its ALLOWED_HOSTS has hasu-beta's two URLs

hasu-admin (services/admin/) ── Testers tab edits testers.json; Feedback tab lists reports/
```

| Piece | Where |
| --- | --- |
| The `beta` branch | `main` plus the features being tested, merged in (merge commits, not squashes). |
| `hasu-beta` | Cloud Run, `us-central1`, project `hasu-archive`: `services/beta/`. 256 MiB, one instance at most, scales to zero (the first page after a quiet spell waits a second or two for it to start). |
| `gs://hasu-archive-beta` | Private (public access prevention, uniform access), `us-central1`. `site/` the build, `testers.json`, `reports/` (`services/shared/betaStore.mjs`). |
| The beta build | `VITE_BETA=1`: `__BETA__` in `vite.config.ts`. Adds `src/beta/` (the feedback button) and sends no load or read reports (they'd skew the admin's Loads and Reading for the real site). The site's own build has none of it: check with `grep -rl "Send feedback" dist` after `npm run build`. |
| Signed out | Pages get the sign-in page; other files a 401, except the manifests and icons at the root (`*.webmanifest`, `*.ico`, `*.png`), which browsers fetch without cookies. |
| Sign-in | `services/shared/auth.mjs`, shared with the admin site, and the same OAuth client. The cookie is `hasu_beta`, 7 days, **SameSite=Lax**: a link tapped in a chat app is a cross-site navigation, and a Strict cookie (the admin's) isn't sent on it, so testers would see the sign-in page every time. |

## Testers

Add or remove them on the admin site's **Testers** tab (`testers.json`); a change takes effect within a minute (the
beta re-reads the list every 60 s, and a session whose email is no longer on it stops working). The owners
(`OWNER_EMAILS` on the service, from `BETA_OWNER_EMAILS` or else hasu-admin's `ALLOWED_EMAILS` at deploy time, not in the
repo) are always let in. While the OAuth app is in Testing (`docs/monitoring.md`), a tester's Google account
also has to be one of its test users in the Google Auth Platform console, or Google refuses before our server sees them.

Send a tester the link to the page you want them to look at (e.g. `…/characters.html?who=g`, Ginko); it survives the
sign-in.

## Feedback

The **Beta** tab on the left edge of every page (testers can drag it up or down; the spot is kept per device) opens
a sheet: a text box, a picture of the 3D view taken as they tapped (with a checkbox to leave it out), and a line
saying what else goes along. A report has the text, the JPEG (at most 1600 px on its long side), the page's URL, the
user agent, the viewport, the connection type, the build's commit, the last 20 errors on the page (uncaught,
unhandled rejections, `console.error`), and the tester's email (from the session).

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
- On the admin's **Feedback** tab: mark a report a blocker or resolved; **Make issue** opens a prefilled GitHub issue
  (label `beta-feedback`; the tester's email isn't in it, since the repo is public); paste the issue's URL back so the
  report links to it. Agents read reports with `gcloud storage cat gs://hasu-archive-beta/reports/<id>.json` (and
  the `.jpg`).

## Working on the lane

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

**Fixes from feedback** go on the feature branch (then merge it into `beta` again and deploy), so the PR to `main` has
them.

**Going to everyone.** When the user says go and the Feedback tab shows no open blocker: merge the feature's PR into
`main` the usual way (CLAUDE.md, "Workflow"), then merge `main` back into `beta`.

**Nothing in beta** is fine: `beta` then equals `main`, and testers see the current site.

## Deploying the service

`services/beta/deploy.sh` (needs the user's OK: it changes GCP). It creates, if missing, the `hasu-beta` service
account, the bucket (granting the beta account object read and create, never overwrite or delete, and hasu-admin's
account object read/write), and the `hasu-beta-session-key` secret, then deploys from a staging folder holding
`services/beta/` and `services/shared/`. The first deploy needs `BETA_OWNER_EMAILS` unless hasu-admin already has
`ALLOWED_EMAILS`. After the first deploy:

1. The user adds the beta's URLs to the OAuth client's Authorized JavaScript origins (`docs/monitoring.md`, "The
   OAuth client"); Google has no API for it.
2. Redeploy the signer (`services/asset-signer/deploy.sh`) so its `ALLOWED_HOSTS` has the beta's hosts.
3. Redeploy hasu-admin (`services/admin/deploy.sh`) for its Testers and Feedback tabs (`BETA_BUCKET`).
4. Run `deploy-site.sh` from `beta`.

## Trying it locally

Both servers can use a local folder instead of the bucket (`BETA_LOCAL_DIR`, `services/shared/dirStorage.mjs`; never
in the image). Keep the folder out of `/tmp` (CLAUDE.md, "Workflow"), e.g. `~/.cache/hasu-web-reader/beta-local`:

```sh
L=~/.cache/hasu-web-reader/beta-local
VITE_BETA=1 VITE_BETA_SHA=local VITE_BASE_PATH=/ VITE_REMOTE_ASSET_PREFIXES= \
  VITE_ASSET_BASE_URL=https://hasu-asset-signer-396219585185.us-central1.run.app npx vite build --outDir $L/site --emptyOutDir
echo '{"emails":["friend@example.com"]}' > $L/testers.json
BETA_LOCAL_DIR=$L BETA_DEV_LOGIN=1 OWNER_EMAILS=you@example.com SESSION_SECRET=$(openssl rand -hex 32) PORT=8091 node services/beta/server.mjs
BETA_LOCAL_DIR=$L ADMIN_DEV_LOGIN=1 ALLOWED_EMAILS=you@example.com GCP_ACCESS_TOKEN=unused SESSION_SECRET=$(openssl rand -hex 32) PORT=8090 node services/admin/server.mjs
```

`http://localhost:8091/` shows the sign-in page with a dev button (localhost only, never with `NODE_ENV=production`);
the signer already allows `localhost`, so models and lives load. Reports land in `$L/reports/` and show on
`http://localhost:8090/#feedback`. Tests: `node services/beta/server.test.mjs` (also in CI).
