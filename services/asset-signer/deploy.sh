#!/usr/bin/env bash
# Deploy the asset redirect service to Cloud Run (project hasu-archive): it sends pages to the files on R2's public
# domain (R2_BASE_URL in env.yaml; docs/asset-server.md, "Cloudflare R2").
set -euo pipefail

PROJECT="${GCP_PROJECT:-hasu-archive}"
REGION="${GCP_REGION:-us-central1}"
SERVICE="${CLOUD_RUN_SERVICE:-hasu-asset-signer}"
SECRET_NAME="${DEV_KEY_SECRET:-hasu-dev-access-key}"
SA_NAME="hasu-asset-signer"
SA_EMAIL="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
DIR="$(cd "$(dirname "$0")" && pwd)"

if ! gcloud iam service-accounts describe "$SA_EMAIL" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_NAME" \
    --project="$PROJECT" \
    --display-name="Hasu Web Reader GCS V4 URL Signer"
fi

# Least-privilege: the fixes bucket below and the dev-key secret (the assets are public on R2: nothing to sign or read).

# viewers' karaoke fixes (karaokeFix.mjs, docs/live-viewer.md): create objects in their bucket, never read, overwrite
# or delete them (the admin site reviews them); skipped until the bucket exists (services/fixes/setup.sh)
FIXES_BUCKET="${FIXES_BUCKET:-hasu-archive-fixes}"
if gcloud storage buckets describe "gs://${FIXES_BUCKET}" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud storage buckets add-iam-policy-binding "gs://${FIXES_BUCKET}" \
    --project="$PROJECT" \
    --member="serviceAccount:${SA_EMAIL}" \
    --role="roles/storage.objectCreator" >/dev/null
fi

gcloud secrets add-iam-policy-binding "$SECRET_NAME" \
  --project="$PROJECT" \
  --member="serviceAccount:${SA_EMAIL}" \
  --role="roles/secretmanager.secretAccessor" >/dev/null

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
# Don't drop a prefix the running signer serves (2026-12-21: a deploy from main dropped gacha/ and PUBLIC_PREFIXES, which
# only the beta lane's branch had, and the beta's gacha got 403s): every ALLOWED_PREFIXES / PUBLIC_PREFIXES entry of the
# live revision has to be in this env.yaml. ALLOW_PREFIX_DROP=1 deploys anyway (a prefix removed on purpose).
live_env="$(gcloud run services describe "$SERVICE" --project="$PROJECT" --region="$REGION" \
  --format='value(spec.template.spec.containers[0].env)' 2>/dev/null || true)"
for var in ALLOWED_PREFIXES PUBLIC_PREFIXES; do
  live="$(printf '%s' "$live_env" | tr ';' '\n' | sed -nE "s/.*'name': '${var}', 'value': '([^']*)'.*/\1/p" | head -1)"
  [ -n "$live" ] || continue
  want="$(sed -nE "s/^${var}: \"([^\"]*)\"/\1/p" "$ENV_FILE")"
  for p in $(printf '%s' "$live" | tr ',' ' '); do
    case ",${want}," in
      *",${p},"*) ;;
      *)
        if [ "${ALLOW_PREFIX_DROP:-}" = "1" ]; then
          echo "warning: ${var} drops ${p} (ALLOW_PREFIX_DROP=1)" >&2
        else
          echo "refusing to deploy: the live signer's ${var} has ${p}, this env.yaml doesn't (deploy from a checkout that has it, or ALLOW_PREFIX_DROP=1)" >&2
          exit 1
        fi
        ;;
    esac
  done
done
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
  --set-secrets="DEV_ACCESS_KEY=${SECRET_NAME}:latest"
