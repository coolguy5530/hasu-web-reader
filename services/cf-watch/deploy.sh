#!/usr/bin/env bash
# Deploy hasu-cf-watch (watch.mjs, #753) as a Cloud Run job in project hasu-archive and its hourly Cloud Scheduler
# trigger (:10, so the hour's analytics have landed). Safe to re-run. The read-only Cloudflare analytics token lives in
# Secret Manager (hasu-cf-analytics-token), made from ~/.config/hasu/cloudflare-analytics-token if missing; the admin
# site reads the same secret (services/admin/deploy.sh). docs/monitoring.md, "Cloudflare".
set -euo pipefail

PROJECT="${GCP_PROJECT:-hasu-archive}"
REGION="${GCP_REGION:-us-central1}"
JOB="hasu-cf-watch"
SA_NAME="hasu-cf-watch"
SA_EMAIL="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
SECRET="hasu-cf-analytics-token"
DIR="$(cd "$(dirname "$0")" && pwd)"

if ! gcloud iam service-accounts describe "$SA_EMAIL" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_NAME" --project="$PROJECT" --display-name="Hasu Cloudflare traffic watch"
fi
if ! gcloud secrets describe "$SECRET" --project="$PROJECT" >/dev/null 2>&1; then
  file="$HOME/.config/hasu/cloudflare-analytics-token"
  [ -s "$file" ] || { echo "no secret $SECRET and no $file to create it from" >&2; exit 1; }
  tr -d '[:space:]' < "$file" | gcloud secrets create "$SECRET" --project="$PROJECT" --replication-policy=automatic --data-file=- >/dev/null
  echo "created secret $SECRET from $file"
fi
# only the token: the job reads Cloudflare and writes its log, nothing in GCP
gcloud secrets add-iam-policy-binding "$SECRET" --project="$PROJECT" \
  --member="serviceAccount:${SA_EMAIL}" --role="roles/secretmanager.secretAccessor" >/dev/null

# the build context: this folder and ../shared/cloudflare.mjs
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/cf-watch" "$STAGE/shared"
cp "$DIR/watch.mjs" "$STAGE/cf-watch/"
cp "$DIR/../shared/cloudflare.mjs" "$STAGE/shared/"
cp "$DIR/Dockerfile" "$STAGE/Dockerfile"

gcloud run jobs deploy "$JOB" \
  --project="$PROJECT" \
  --region="$REGION" \
  --source="$STAGE" \
  --service-account="$SA_EMAIL" \
  --cpu=1 \
  --memory=512Mi \
  --tasks=1 \
  --max-retries=0 \
  --task-timeout=5m \
  --set-env-vars="CF_ZONE_ID=a6aa40772cd23375cdcda0c3866defaa,CF_ACCOUNT_ID=657159fc022e92ebe71bbdd3cb483b8c" \
  --set-secrets="CF_ANALYTICS_TOKEN=${SECRET}:latest"

gcloud services enable cloudscheduler.googleapis.com --project="$PROJECT"
gcloud run jobs add-iam-policy-binding "$JOB" --project="$PROJECT" --region="$REGION" \
  --member="serviceAccount:${SA_EMAIL}" --role="roles/run.invoker" >/dev/null
RUN_URI="https://run.googleapis.com/v2/projects/${PROJECT}/locations/${REGION}/jobs/${JOB}:run"
if gcloud scheduler jobs describe "$JOB-hourly" --project="$PROJECT" --location="$REGION" >/dev/null 2>&1; then verb=update; else verb=create; fi
gcloud scheduler jobs "$verb" http "$JOB-hourly" --project="$PROJECT" --location="$REGION" \
  --schedule="10 * * * *" --time-zone="Etc/UTC" --http-method=POST --uri="$RUN_URI" \
  --oauth-service-account-email="$SA_EMAIL" --oauth-token-scope="https://www.googleapis.com/auth/cloud-platform" >/dev/null
echo "hourly trigger $JOB-hourly: $verb"
