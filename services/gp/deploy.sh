#!/usr/bin/env bash
# Deploy hasu-gp, the Live Grand Prix service (server.mjs, docs/grand-prix.md), to Cloud Run (project hasu-archive), from a checkout of
# the `beta` branch: the service replays runs on the page's own engine and data (src/stage/, public/data/idol-stage/), so it must be the
# build the beta serves. Redeploy it after a beta rebuild that changes either.
set -euo pipefail

PROJECT="${GCP_PROJECT:-hasu-archive}"
REGION="${GCP_REGION:-us-central1}"
SERVICE="${CLOUD_RUN_SERVICE:-hasu-gp}"
BUCKET="${GP_BUCKET:-hasu-archive-gp}"
SECRET_NAME="${SESSION_SECRET_NAME:-hasu-gp-session-key}"
SA_NAME="hasu-gp"
SA_EMAIL="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "${DIR}/../.." && pwd)"

if [ "$(git -C "$ROOT" rev-parse HEAD)" != "$(git -C "$ROOT" rev-parse origin/beta)" ]; then
  echo "This checkout isn't origin/beta: deploy from the beta the site serves (git fetch; git checkout origin/beta)." >&2
  [ "${GP_DEPLOY_ANY:-}" = 1 ] || exit 1
fi

if ! gcloud iam service-accounts describe "$SA_EMAIL" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_NAME" --project="$PROJECT" --display-name="Hasu Live Grand Prix"
fi

# private: no public access, one IAM policy for the whole bucket; the service reads, writes and deletes (a player's "delete my data")
if ! gcloud storage buckets describe "gs://${BUCKET}" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://${BUCKET}" --project="$PROJECT" --location="$REGION" \
    --uniform-bucket-level-access --public-access-prevention
fi
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --project="$PROJECT" \
  --member="serviceAccount:${SA_EMAIL}" --role="roles/storage.objectUser" >/dev/null
# the admin site's Grand Prix tab hides players (moderation.json) and reads the boards
if gcloud iam service-accounts describe "hasu-admin@${PROJECT}.iam.gserviceaccount.com" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --project="$PROJECT" \
    --member="serviceAccount:hasu-admin@${PROJECT}.iam.gserviceaccount.com" --role="roles/storage.objectUser" >/dev/null
fi

# the players' tokens' HMAC key: made once; rotating it (a new version) signs everyone out
if ! gcloud secrets describe "$SECRET_NAME" --project="$PROJECT" >/dev/null 2>&1; then
  openssl rand -hex 32 | gcloud secrets create "$SECRET_NAME" --project="$PROJECT" --replication-policy=automatic --data-file=- >/dev/null
fi
gcloud secrets add-iam-policy-binding "$SECRET_NAME" --project="$PROJECT" \
  --member="serviceAccount:${SA_EMAIL}" --role="roles/secretmanager.secretAccessor" >/dev/null

# the build context: the server, the page's engine bundled into one file, the page's data, and ../shared
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/gp/data/chart"
cp "${DIR}/server.mjs" "${DIR}/store.mjs" "${DIR}/Dockerfile" "$STAGE/gp/"
mv "$STAGE/gp/Dockerfile" "$STAGE/Dockerfile"
(cd "$ROOT" && npx esbuild services/gp/engine.ts --bundle --format=esm --platform=node --outfile="$STAGE/gp/engine.mjs" --log-level=warning)
for f in cards songs sections grandprix; do cp "${ROOT}/public/data/idol-stage/${f}.json" "$STAGE/gp/data/"; done
cp "${ROOT}"/public/data/idol-stage/chart/*.json "$STAGE/gp/data/chart/"
cp -R "${DIR}/../shared" "$STAGE/shared"

# --allow-unauthenticated: the beta's pages call it from players' browsers (CORS: GP_ORIGINS), signed in with Discord. One instance: the
# rate limits are counted in memory and each player's runs are taken one at a time.
gcloud run deploy "$SERVICE" \
  --project="$PROJECT" \
  --region="$REGION" \
  --source="$STAGE" \
  --service-account="$SA_EMAIL" \
  --allow-unauthenticated \
  --cpu=1 \
  --memory=512Mi \
  --concurrency=40 \
  --max-instances=1 \
  --env-vars-file="${DIR}/env.yaml" \
  --set-secrets="SESSION_SECRET=${SECRET_NAME}:latest"
