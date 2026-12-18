# Monitoring hasu-web-reader

Two things watch the deployed site, both in project `hasu-archive` (since 2026-12-15; before that
`future-name-201021`, see `docs/asset-server.md`):

- **`hasu-admin`**, a private read-only site at `https://hasu-admin-396219585185.us-central1.run.app`
  (`services/admin/`), for looking at things: which lives people open, the signer's traffic,
  p95 latency and instances, bucket sizes, and service logs.
- **Cloud Monitoring** (`services/monitoring/setup.sh`): log-based metrics, the `hasu-web-reader`
  dashboard, and alerts for being told when something breaks.

Both read the signer's request and service logs (Cloud Run writes one per request) and Cloud
Monitoring metrics.

## The admin site (`services/admin/`)

| Tab | Shows | From |
| --- | --- | --- |
| Overview | lives opened per day and the most opened lives (localhost traffic left out); opened-from host breakdown; the signer's requests by status class, p95 latency and instances; bucket sizes | signer request logs (Logging API), Cloud Run and Cloud Storage metrics (Monitoring API) |
| Events | the signer's warnings and errors (or everything) over 1–30 days, each expandable to its full JSON, plus every sign-in on this site | Logging API |

The overview is cached for 2 minutes. Lives opened counts the signer's requests for
`live/<id>/index.json`, i.e. viewer loads, split by the page's host.

**Sign-in.** The page uses Sign in with Google (Google Identity Services). The server checks the ID
token itself (`auth.mjs`): RS256 against Google's published keys, audience = `GOOGLE_CLIENT_ID`,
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
(`GOOGLE_CLIENT_ID`).

The project's branding is "Hasunosora Archive Admin" with audience External, in Testing (a personal
account can't pick Internal). Only test users can sign in, and the allowlist is what keeps others out
anyway: the server refuses any email not on `ALLOWED_EMAILS`. Only the default `openid email profile`
scopes are used, so publishing wouldn't need Google's verification.

**Deploying:** `services/admin/deploy.sh`. It creates the `hasu-admin` service account and the
`hasu-admin-session-key` secret if they're missing, and grants the account only:
`logging.viewer` and `monitoring.viewer` on the project and access to its secret (no GCS or
Firestore access). `ALLOWED_EMAILS` isn't in the repo: it comes from `ADMIN_ALLOWED_EMAILS`, or else is
carried over from the deployed service (the first deploy needs the variable). Cloud Run: 256 MiB, max 1 instance, scales to zero, public ingress (the site
does its own sign-in so it works from a phone).

**Local run:** `node services/admin/server.mjs` with `GCP_ACCESS_TOKEN=$(gcloud auth print-access-token)`,
`SESSION_SECRET=$(openssl rand -hex 32)`, `ALLOWED_EMAILS=<you>`, `PORT=8090` and `ADMIN_DEV_LOGIN=1`
(a "Dev sign-in" button that skips Google; it only exists when `NODE_ENV` isn't `production`, which
the image sets, and only on localhost). Behind this Mac's sandbox proxy, add `NODE_USE_ENV_PROXY=1`.
Tests: `node services/admin/server.test.mjs`.

## Cloud Monitoring (`services/monitoring/`)

`services/monitoring/setup.sh [email]` creates or updates everything by name (safe to re-run):

- The log-based metric `hasu_live_opens` (labels `live`, `site` = the page's host). It counts from
  when it was created (2026-12-15 in `hasu-archive`; the old project's counts stay there).
- The dashboard **hasu-web-reader** (`dashboard.json`): lives opened per day, signer requests, p95
  latency and instances, hasu bucket sizes, and (since 2026-12-17) the Cloud CDN: asset bytes sent per day from
  the bucket vs the CDN by cache result, CDN requests by cache result (`HIT`/`MISS`; byte hit ratio = `HIT` bytes
  over all CDN bytes), origin fill bytes and 403s.
- Alerts, emailed to the given address (default: the gcloud account):

| Alert | Fires when |
| --- | --- |
| hasu signer: 5xx errors | more than 20 5xx responses in 5 minutes (tested 2026-12-15 with a `--no-traffic` revision whose signing account didn't exist: 29 502s, email arrived) |
| hasu CDN: 403s | the CDN load balancer (`hasu-assets-cdn`) refused more than 500 requests in 5 minutes (a real signing failure is every request, ~1,900 per 5 minutes at December's pace; scanners probing the public IP stay well under): usually a key the backend bucket doesn't have (rollback: `SIGNING_MODE=gcs`, `docs/asset-server.md`) |
| hasu assets: over 500 GiB sent in 24 h | the bucket's sent bytes or the CDN's response bytes pass 500 GiB over a rolling 24 hours (about $45–60). 2026-12-12 sent about 790 GiB ($85); Dec 13–15 340–500 GiB a day. Since 2026-12-17 |

Edit the files in `metrics/`, `policies/` or `dashboard.json` and re-run the script; the dashboard
is replaced, policies are patched. The share metric and alerts went with the share API (removed
2026-12-14); they were never set up in `hasu-archive` and were deleted from the old project on 2026-12-15.

## Not covered yet

- **Spend.** Billing data isn't exported, so neither the site nor the dashboard shows cost. The only cost
  signal is the budget "hasu-archive: $50/month" (since 2026-12-15, scoped to this project; the user picked the
  amount, about 25% above the ~$40/month pace of December 2026, measured in the old project with `archive/` and
  `dump/` already stored): emails at 50%, 90% and 100%, and when the month's forecast passes
  100%. It alerts only; nothing stops spending. Turning on billing export to BigQuery would let the site chart
  spend, from that day on.
