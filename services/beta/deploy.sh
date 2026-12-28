#!/usr/bin/env bash
# Deploy hasu-beta, the testers' copy of the site (server.mjs, docs/beta.md), to Cloud Run (project hasu-archive).
# This deploys the server; deploy-site.sh uploads the site it serves. Its service account reads the beta bucket
# and can only add objects to it (reports), never overwrite or delete them.
set -euo pipefail

PROJECT="${GCP_PROJECT:-hasu-archive}"
REGION="${GCP_REGION:-us-central1}"
SERVICE="${CLOUD_RUN_SERVICE:-hasu-beta}"
BUCKET="${BETA_BUCKET:-hasu-archive-beta}"
SECRET_NAME="${SESSION_SECRET_NAME:-hasu-beta-session-key}"
# a fine-grained GitHub token that may only write this repo's issues (docs/beta.md, "Feedback"), made by the user:
# without it, reports aren't filed as issues
GITHUB_SECRET="${GITHUB_TOKEN_SECRET_NAME:-hasu-beta-github-token}"
SA_NAME="hasu-beta"
SA_EMAIL="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
DIR="$(cd "$(dirname "$0")" && pwd)"

if ! gcloud iam service-accounts describe "$SA_EMAIL" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_NAME" --project="$PROJECT" --display-name="Hasu beta site"
fi

# private: no public access, one IAM policy for the whole bucket
if ! gcloud storage buckets describe "gs://${BUCKET}" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://${BUCKET}" --project="$PROJECT" --location="$REGION" \
    --uniform-bucket-level-access --public-access-prevention
fi
for role in roles/storage.objectViewer roles/storage.objectCreator; do
  gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --project="$PROJECT" \
    --member="serviceAccount:${SA_EMAIL}" --role="$role" >/dev/null
done

# the session cookie's HMAC key: made once; rotating it (a new version) signs every tester out
if ! gcloud secrets describe "$SECRET_NAME" --project="$PROJECT" >/dev/null 2>&1; then
  openssl rand -hex 32 | gcloud secrets create "$SECRET_NAME" --project="$PROJECT" --replication-policy=automatic --data-file=- >/dev/null
fi
gcloud secrets add-iam-policy-binding "$SECRET_NAME" --project="$PROJECT" \
  --member="serviceAccount:${SA_EMAIL}" --role="roles/secretmanager.secretAccessor" >/dev/null

SECRETS="SESSION_SECRET=${SECRET_NAME}:latest"
if gcloud secrets describe "$GITHUB_SECRET" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud secrets add-iam-policy-binding "$GITHUB_SECRET" --project="$PROJECT" \
    --member="serviceAccount:${SA_EMAIL}" --role="roles/secretmanager.secretAccessor" >/dev/null
  SECRETS="${SECRETS},GITHUB_TOKEN=${GITHUB_SECRET}:latest"
else
  echo "No ${GITHUB_SECRET} secret: feedback reports won't be filed as GitHub issues (docs/beta.md, \"Feedback\")."
fi

# the build context: this folder and ../shared (session and GCP helpers, also used by services/admin/)
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp -R "$DIR" "$STAGE/beta"
cp -R "${DIR}/../shared" "$STAGE/shared"
cp "${DIR}/Dockerfile" "$STAGE/Dockerfile"

# --allow-unauthenticated: the site lets testers in itself (their invite links), so a link opens on a phone. One
# instance: the feedback caps are counted in memory. --env-vars-file replaces every variable, so the OWNER_EMAILS and
# GOOGLE_CLIENT_ID earlier deploys set go away.
gcloud run deploy "$SERVICE" \
  --project="$PROJECT" \
  --region="$REGION" \
  --source="$STAGE" \
  --service-account="$SA_EMAIL" \
  --allow-unauthenticated \
  --cpu=1 \
  --memory=256Mi \
  --concurrency=80 \
  --max-instances=1 \
  --env-vars-file="${DIR}/env.yaml" \
  --set-secrets="$SECRETS"

# the admin site edits the tester list and reports in this bucket: give its account access now the bucket exists
if gcloud iam service-accounts describe "hasu-admin@${PROJECT}.iam.gserviceaccount.com" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --project="$PROJECT" \
    --member="serviceAccount:hasu-admin@${PROJECT}.iam.gserviceaccount.com" --role="roles/storage.objectUser" >/dev/null
fi
