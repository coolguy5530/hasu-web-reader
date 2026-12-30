#!/usr/bin/env bash
# Deploy the signed-URL redirect service to Cloud Run (project hasu-archive). SIGNING_MODE in env.yaml picks the
# links: r2 (R2's public domain, R2_BASE_URL; live since 2026-12-30), cdn (Cloud CDN, the rollback) or gcs (GCS V4);
# flipping it without a rebuild is in docs/asset-server.md, "Cloudflare R2".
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
# Don't move production off the links it's on by deploying an old env.yaml (2026-12-30: the switch to R2 was made with
# gcloud, and a checkout from before it, such as beta until its next rebuild, still says cdn, which would put the Google
# egress bill back on). ALLOW_MODE_CHANGE=1 deploys a different SIGNING_MODE on purpose.
live_mode="$(printf '%s' "$live_env" | tr ';' '\n' | sed -nE "s/.*'name': 'SIGNING_MODE', 'value': '([^']*)'.*/\1/p" | head -1)"
want_mode="$(sed -nE 's/^SIGNING_MODE: "([^"]*)"/\1/p' "$ENV_FILE")"
if [ -n "$live_mode" ] && [ "$live_mode" != "${want_mode:-gcs}" ]; then
  if [ "${ALLOW_MODE_CHANGE:-}" = "1" ]; then
    echo "warning: SIGNING_MODE ${live_mode} -> ${want_mode:-gcs} (ALLOW_MODE_CHANGE=1)" >&2
  else
    echo "refusing to deploy: the live signer's SIGNING_MODE is ${live_mode}, this env.yaml says ${want_mode:-gcs} (deploy from an up-to-date checkout, or ALLOW_MODE_CHANGE=1)" >&2
    exit 1
  fi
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
