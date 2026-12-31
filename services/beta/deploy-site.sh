#!/usr/bin/env bash
# Build the `beta` branch and upload it to the beta bucket's site/, which hasu-beta serves (docs/beta.md). Run it
# from a checkout of `beta` (or a detached one at origin/beta: services/beta/rebuild.sh's) with nothing uncommitted and
# in step with origin/beta, after every push to `beta`.
# Testers get the new build on their next page load (pages aren't cached; the hashed JS is). The edge's copy at
# beta.hasu-archive.com (services/beta/edge/) is built and deployed from the same commit by .github/workflows/beta-edge.yml
# on the push to `beta`; this one serves Cloud Run's address, its signed-out pages' link previews, and the edge's fallback.
set -euo pipefail

PROJECT="${GCP_PROJECT:-hasu-archive}"
BUCKET="${BETA_BUCKET:-hasu-archive-beta}"
SIGNER="${BETA_ASSET_BASE_URL:-https://hasu-asset-signer-396219585185.us-central1.run.app}"

die() { echo "deploy-site.sh: $*" >&2; exit 1; }
cd "$(git rev-parse --show-toplevel)"
git fetch -q origin beta
case "$(git rev-parse --abbrev-ref HEAD)" in beta | HEAD) ;; *) die "check out the beta branch (or origin/beta detached) first" ;; esac
[ -z "$(git status --porcelain --untracked-files=no)" ] || die "commit or drop the uncommitted changes first"
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/beta)" ] || die "HEAD isn't origin/beta: push or pull first"
# the same 12 characters in every checkout (`--short` picks a length by the repo's size: 9 here, 7 in CI's shallow clone),
# so this build and beta-edge.yml's name their files alike
SHA="$(git rev-parse HEAD | cut -c1-12)"

[ -d node_modules ] || npm ci
rm -rf dist
# every asset from the signer (an empty VITE_REMOTE_ASSET_PREFIXES overrides a .env.local's), served at the root
VITE_BETA=1 VITE_BETA_SHA="$SHA" VITE_BASE_PATH=/ VITE_ASSET_BASE_URL="$SIGNER" VITE_REMOTE_ASSET_PREFIXES="" npm run build
test -f dist/index.html && test -f dist/data/catalog.json || die "the build is missing index.html or data/"

# the new hashed files first, then the pages that point at them, so no page ever names a file not uploaded yet;
# the second pass also deletes what the new build no longer has
gcloud storage rsync dist "gs://${BUCKET}/site" --project="$PROJECT" --recursive --exclude='.*\.html$'
gcloud storage rsync dist "gs://${BUCKET}/site" --project="$PROJECT" --recursive --delete-unmatched-destination-objects

URL="$(gcloud run services describe hasu-beta --project="$PROJECT" --region=us-central1 --format='value(status.url)' 2>/dev/null || true)"
echo "Deployed beta ${SHA} to gs://${BUCKET}/site${URL:+ (${URL})}"
