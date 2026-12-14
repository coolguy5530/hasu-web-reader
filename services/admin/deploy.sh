#!/usr/bin/env bash
# Deploy hasu-admin, the private monitoring site (server.mjs), to Cloud Run (project future-name-201021).
# Its service account is read-only: logs and metrics only, with no access to GCS buckets.
set -euo pipefail

PROJECT="${GCP_PROJECT:-future-name-201021}"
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

for role in roles/logging.viewer roles/monitoring.viewer; do
  gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:${SA_EMAIL}" --role="$role" --condition=None >/dev/null
done

# who may sign in, comma-separated: ADMIN_ALLOWED_EMAILS, else what the deployed service has now (the
# addresses aren't kept in the repo); taking an address off ends its sessions at the next deploy
ALLOWED_EMAILS="${ADMIN_ALLOWED_EMAILS:-$(gcloud run services describe "$SERVICE" --project="$PROJECT" --region="$REGION" \
  --format=json 2>/dev/null | python3 -I -c 'import json,sys; print(next((e.get("value","") for e in json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0].get("env",[]) if e["name"]=="ALLOWED_EMAILS"), ""))' 2>/dev/null)}"
if [ -z "$ALLOWED_EMAILS" ]; then
  echo "Set ADMIN_ALLOWED_EMAILS (comma-separated) for the first deploy" >&2
  exit 1
fi
ENV_FILE="$(mktemp)"
trap 'rm -f "$ENV_FILE"' EXIT
{ cat "${DIR}/env.yaml"; printf 'ALLOWED_EMAILS: "%s"\n' "$ALLOWED_EMAILS"; } > "$ENV_FILE"

# --allow-unauthenticated: the site does its own sign-in (Sign in with Google + ALLOWED_EMAILS), so
# it works from a phone; every /api route checks the session
gcloud run deploy "$SERVICE" \
  --project="$PROJECT" \
  --region="$REGION" \
  --source="$DIR" \
  --service-account="$SA_EMAIL" \
  --allow-unauthenticated \
  --cpu=1 \
  --memory=256Mi \
  --concurrency=40 \
  --max-instances=1 \
  --env-vars-file="$ENV_FILE" \
  --set-secrets="SESSION_SECRET=${SECRET_NAME}:latest"
