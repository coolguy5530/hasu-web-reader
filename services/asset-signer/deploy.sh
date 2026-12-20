#!/usr/bin/env bash
# Deploy the signed-URL redirect service to Cloud Run (project hasu-archive). SIGNING_MODE in env.yaml
# picks GCS V4 or Cloud CDN links; flipping it without a rebuild is in docs/asset-server.md.
set -euo pipefail

PROJECT="${GCP_PROJECT:-hasu-archive}"
REGION="${GCP_REGION:-us-central1}"
SERVICE="${CLOUD_RUN_SERVICE:-hasu-asset-signer}"
BUCKET="${HASU_ASSET_BUCKET:-hasu-archive-assets}"
SECRET_NAME="${DEV_KEY_SECRET:-hasu-dev-access-key}"
CDN_KEY_SECRET="${CDN_KEY_SECRET:-hasu-cdn-signing-key}"
SA_NAME="hasu-asset-signer"
SA_EMAIL="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
DIR="$(cd "$(dirname "$0")" && pwd)"

if ! gcloud iam service-accounts describe "$SA_EMAIL" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_NAME" \
    --project="$PROJECT" \
    --display-name="Hasu Web Reader GCS V4 URL Signer"
fi

# Least-privilege: read-only object access on the asset bucket, self signBlob, the dev-key and CDN-key secrets.
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" \
  --project="$PROJECT" \
  --member="serviceAccount:${SA_EMAIL}" \
  --role="roles/storage.objectViewer" >/dev/null

gcloud iam service-accounts add-iam-policy-binding "$SA_EMAIL" \
  --project="$PROJECT" \
  --member="serviceAccount:${SA_EMAIL}" \
  --role="roles/iam.serviceAccountTokenCreator" >/dev/null

# viewers' karaoke fixes (karaokeFix.mjs, docs/live-viewer.md): create objects in their bucket, never read, overwrite
# or delete them (the admin site reviews them); skipped until the bucket exists (services/fixes/setup.sh)
FIXES_BUCKET="${FIXES_BUCKET:-hasu-archive-fixes}"
if gcloud storage buckets describe "gs://${FIXES_BUCKET}" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud storage buckets add-iam-policy-binding "gs://${FIXES_BUCKET}" \
    --project="$PROJECT" \
    --member="serviceAccount:${SA_EMAIL}" \
    --role="roles/storage.objectCreator" >/dev/null
fi

for secret in "$SECRET_NAME" "$CDN_KEY_SECRET"; do
  gcloud secrets add-iam-policy-binding "$secret" \
    --project="$PROJECT" \
    --member="serviceAccount:${SA_EMAIL}" \
    --role="roles/secretmanager.secretAccessor" >/dev/null
done

# EXTRA_ALLOWED_HOSTS (comma-separated) is appended to env.yaml's ALLOWED_HOSTS for this deploy only,
# e.g. a host that must keep working during a move but shouldn't be in the repo
ENV_FILE="$(mktemp)"
# the build context: this folder and ../shared (the fixes store and GCS helper, also used by services/admin/)
STAGE="$(mktemp -d)"
trap 'rm -rf "$ENV_FILE" "$STAGE"' EXIT
if [ -n "${EXTRA_ALLOWED_HOSTS:-}" ]; then
  sed -E "s/^(ALLOWED_HOSTS: \"[^\"]*)\"/\1,${EXTRA_ALLOWED_HOSTS}\"/" "${DIR}/env.yaml" > "$ENV_FILE"
else
  cp "${DIR}/env.yaml" "$ENV_FILE"
fi
cp -R "$DIR" "$STAGE/asset-signer"
cp -R "${DIR}/../shared" "$STAGE/shared"
cp "${DIR}/Dockerfile" "$STAGE/Dockerfile"

gcloud run deploy "$SERVICE" \
  --project="$PROJECT" \
  --region="$REGION" \
  --source="$STAGE" \
  --service-account="$SA_EMAIL" \
  --allow-unauthenticated \
  --cpu=1 \
  --memory=512Mi \
  --concurrency=250 \
  --max-instances=5 \
  --env-vars-file="$ENV_FILE" \
  --set-secrets="DEV_ACCESS_KEY=${SECRET_NAME}:latest,CDN_SIGNING_KEY=${CDN_KEY_SECRET}:latest"
