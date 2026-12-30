#!/usr/bin/env bash
# Deploy hasu-admin, the private monitoring site (server.mjs), to Cloud Run (project hasu-archive).
# Its service account reads logs and metrics, and reads/writes objects in the beta bucket only (its Testers and
# Feedback tabs, docs/beta.md) and the karaoke fixes bucket (Karaoke tab); it has no access to the asset buckets.
set -euo pipefail

PROJECT="${GCP_PROJECT:-hasu-archive}"
REGION="${GCP_REGION:-us-central1}"
SERVICE="${CLOUD_RUN_SERVICE:-hasu-admin}"
SECRET_NAME="${SESSION_SECRET_NAME:-hasu-admin-session-key}"
SA_NAME="hasu-admin"
SA_EMAIL="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
DIR="$(cd "$(dirname "$0")" && pwd)"

if ! gcloud iam service-accounts describe "$SA_EMAIL" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_NAME" --project="$PROJECT" --display-name="Hasu admin site (read-only)"
fi

# the session cookie's HMAC key: made once; rotating it (a new version) signs everyone out
if ! gcloud secrets describe "$SECRET_NAME" --project="$PROJECT" >/dev/null 2>&1; then
  openssl rand -hex 32 | gcloud secrets create "$SECRET_NAME" --project="$PROJECT" --replication-policy=automatic --data-file=- >/dev/null
fi
gcloud secrets add-iam-policy-binding "$SECRET_NAME" --project="$PROJECT" \
  --member="serviceAccount:${SA_EMAIL}" --role="roles/secretmanager.secretAccessor" >/dev/null
# the read-only Cloudflare analytics token (the Overview's R2 panels; services/cf-watch/deploy.sh makes the secret):
# without it the admin deploys anyway, minus those panels
CF_SECRET="hasu-cf-analytics-token"
SECRETS="SESSION_SECRET=${SECRET_NAME}:latest"
if gcloud secrets describe "$CF_SECRET" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud secrets add-iam-policy-binding "$CF_SECRET" --project="$PROJECT" \
    --member="serviceAccount:${SA_EMAIL}" --role="roles/secretmanager.secretAccessor" >/dev/null
  SECRETS="${SECRETS},CF_ANALYTICS_TOKEN=${CF_SECRET}:latest"
else
  echo "warning: no secret $CF_SECRET (services/cf-watch/deploy.sh makes it): no R2 panels" >&2
fi

for role in roles/logging.viewer roles/monitoring.viewer; do
  gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:${SA_EMAIL}" --role="$role" --condition=None >/dev/null
done

# the beta bucket (made by services/beta/deploy.sh): edit testers.json and reports; skipped until it exists
BETA_BUCKET="${BETA_BUCKET:-hasu-archive-beta}"
if gcloud storage buckets describe "gs://${BETA_BUCKET}" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud storage buckets add-iam-policy-binding "gs://${BETA_BUCKET}" --project="$PROJECT" \
    --member="serviceAccount:${SA_EMAIL}" --role="roles/storage.objectUser" >/dev/null
fi

# viewers' karaoke fixes (services/fixes/setup.sh makes the bucket): the Karaoke tab lists and reviews them
FIXES_BUCKET="${FIXES_BUCKET:-hasu-archive-fixes}"
if gcloud storage buckets describe "gs://${FIXES_BUCKET}" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud storage buckets add-iam-policy-binding "gs://${FIXES_BUCKET}" --project="$PROJECT" \
    --member="serviceAccount:${SA_EMAIL}" --role="roles/storage.objectUser" >/dev/null
fi

# who may sign in, comma-separated: ADMIN_ALLOWED_EMAILS, else what the deployed service has now (the
# addresses aren't kept in the repo); taking an address off ends its sessions at the next deploy
ALLOWED_EMAILS="${ADMIN_ALLOWED_EMAILS:-$(gcloud run services describe "$SERVICE" --project="$PROJECT" --region="$REGION" \
  --format=json 2>/dev/null | python3 -I -c 'import json,sys; print(next((e.get("value","") for e in json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0].get("env",[]) if e["name"]=="ALLOWED_EMAILS"), ""))' 2>/dev/null)}"
if [ -z "$ALLOWED_EMAILS" ]; then
  echo "Set ADMIN_ALLOWED_EMAILS (comma-separated) for the first deploy" >&2
  exit 1
fi
ENV_FILE="$(mktemp)"
# the build context: this folder and ../shared (auth and GCP helpers, also used by services/beta/)
STAGE="$(mktemp -d)"
trap 'rm -rf "$ENV_FILE" "$STAGE"' EXIT
{ cat "${DIR}/env.yaml"; printf 'ALLOWED_EMAILS: "%s"\n' "$ALLOWED_EMAILS"; } > "$ENV_FILE"
cp -R "$DIR" "$STAGE/admin"
cp -R "${DIR}/../shared" "$STAGE/shared"
cp "${DIR}/Dockerfile" "$STAGE/Dockerfile"

# --allow-unauthenticated: the site does its own sign-in (Sign in with Google + ALLOWED_EMAILS), so
# it works from a phone; every /api route checks the session
gcloud run deploy "$SERVICE" \
  --project="$PROJECT" \
  --region="$REGION" \
  --source="$STAGE" \
  --service-account="$SA_EMAIL" \
  --allow-unauthenticated \
  --cpu=1 \
  --memory=256Mi \
  --concurrency=40 \
  --max-instances=1 \
  --env-vars-file="$ENV_FILE" \
  --set-secrets="$SECRETS"
