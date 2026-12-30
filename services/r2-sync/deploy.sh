#!/usr/bin/env bash
# Deploy the GCS -> R2 mirror (sync.py, #753) as the Cloud Run job hasu-r2-sync in project hasu-archive, and the hourly
# Cloud Scheduler trigger that runs it over everything (NO_SCHEDULE=1 leaves the trigger out, e.g. while the first full
# copy runs). Safe to re-run. docs/asset-server.md, "Cloudflare R2".
#
# The R2 keys (an Object Read & Write token on the bucket) live in Secret Manager; a missing secret is created from
# ~/.config/hasu/r2-access-key-id and r2-secret-access-key. Run a job by hand:
#   gcloud run jobs execute hasu-r2-sync --project=hasu-archive --region=us-central1 --wait [--args=--dirs=live/x]
set -euo pipefail

PROJECT="${GCP_PROJECT:-hasu-archive}"
REGION="${GCP_REGION:-us-central1}"
JOB="${R2_SYNC_JOB:-hasu-r2-sync}"
BUCKET="${HASU_ASSET_BUCKET:-hasu-archive-assets}"
SA_NAME="hasu-r2-sync"
SA_EMAIL="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
KEY_ID_SECRET="hasu-r2-access-key-id"
KEY_SECRET="hasu-r2-secret-access-key"
DIR="$(cd "$(dirname "$0")" && pwd)"

if ! gcloud iam service-accounts describe "$SA_EMAIL" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_NAME" --project="$PROJECT" --display-name="Hasu GCS to R2 mirror"
fi
# read the asset bucket (never write it); the R2 keys
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --project="$PROJECT" \
  --member="serviceAccount:${SA_EMAIL}" --role="roles/storage.objectViewer" >/dev/null
for pair in "${KEY_ID_SECRET}:r2-access-key-id" "${KEY_SECRET}:r2-secret-access-key"; do
  secret="${pair%%:*}" file="$HOME/.config/hasu/${pair#*:}"
  if ! gcloud secrets describe "$secret" --project="$PROJECT" >/dev/null 2>&1; then
    [ -s "$file" ] || { echo "no secret $secret and no $file to create it from" >&2; exit 1; }
    tr -d '[:space:]' < "$file" | gcloud secrets create "$secret" --project="$PROJECT" --replication-policy=automatic --data-file=- >/dev/null
    echo "created secret $secret from $file"
  fi
  gcloud secrets add-iam-policy-binding "$secret" --project="$PROJECT" \
    --member="serviceAccount:${SA_EMAIL}" --role="roles/secretmanager.secretAccessor" >/dev/null
done

# 2 vCPU / 4 GiB: 32 copies at once, two big files (up to 137 MiB) held in memory at a time; a first full copy (53 GB,
# 160k objects) fits well inside the 6 h timeout
gcloud run jobs deploy "$JOB" \
  --project="$PROJECT" \
  --region="$REGION" \
  --source="$DIR" \
  --service-account="$SA_EMAIL" \
  --cpu=2 \
  --memory=4Gi \
  --tasks=1 \
  --max-retries=0 \
  --task-timeout=6h \
  --set-env-vars="GCP_PROJECT=${PROJECT},GCS_BUCKET=${BUCKET}" \
  --set-secrets="R2_ACCESS_KEY_ID=${KEY_ID_SECRET}:latest,R2_SECRET_ACCESS_KEY=${KEY_SECRET}:latest"

[ "${NO_SCHEDULE:-}" = "1" ] && { echo "NO_SCHEDULE=1: no hourly trigger"; exit 0; }

# hourly over everything: catches what reached the bucket without update_asset_versions.py (a direct cp, the campus walk's
# builds) and deletions
gcloud services enable cloudscheduler.googleapis.com --project="$PROJECT"
gcloud run jobs add-iam-policy-binding "$JOB" --project="$PROJECT" --region="$REGION" \
  --member="serviceAccount:${SA_EMAIL}" --role="roles/run.invoker" >/dev/null
RUN_URI="https://run.googleapis.com/v2/projects/${PROJECT}/locations/${REGION}/jobs/${JOB}:run"
if gcloud scheduler jobs describe "$JOB-hourly" --project="$PROJECT" --location="$REGION" >/dev/null 2>&1; then
  verb=update
else
  verb=create
fi
gcloud scheduler jobs "$verb" http "$JOB-hourly" --project="$PROJECT" --location="$REGION" \
  --schedule="17 * * * *" --time-zone="Etc/UTC" --http-method=POST --uri="$RUN_URI" \
  --oauth-service-account-email="$SA_EMAIL" --oauth-token-scope="https://www.googleapis.com/auth/cloud-platform" >/dev/null
echo "hourly trigger $JOB-hourly: $verb"
