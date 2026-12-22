#!/usr/bin/env bash
# The private bucket for viewers' karaoke fixes (#113; docs/live-viewer.md, "Fixes from viewers"), in project
# hasu-archive: made if missing, then the two services' access to it. Needs the user's OK (it creates a GCP resource
# and changes IAM). Safe to re-run. Then redeploy the signer and hasu-admin (their deploy.sh grant the same, once the
# bucket exists).
#   hasu-asset-signer  storage.objectCreator: adds reports (POST /karaoke-fix), can't read, overwrite or delete them
#   hasu-admin         storage.objectUser: lists reports and records the review (Karaoke tab)
# scripts/karaoke_fixes.py reads and marks them with the user's own gcloud account (a project owner).
set -euo pipefail

PROJECT="${GCP_PROJECT:-hasu-archive}"
REGION="${GCP_REGION:-us-central1}"
BUCKET="${FIXES_BUCKET:-hasu-archive-fixes}"

if ! gcloud storage buckets describe "gs://${BUCKET}" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://${BUCKET}" --project="$PROJECT" --location="$REGION" \
    --uniform-bucket-level-access --public-access-prevention
fi
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --project="$PROJECT" \
  --member="serviceAccount:hasu-asset-signer@${PROJECT}.iam.gserviceaccount.com" --role="roles/storage.objectCreator" >/dev/null
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --project="$PROJECT" \
  --member="serviceAccount:hasu-admin@${PROJECT}.iam.gserviceaccount.com" --role="roles/storage.objectUser" >/dev/null
echo "gs://${BUCKET} ready"
