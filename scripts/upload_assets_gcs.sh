#!/usr/bin/env bash
# Upload cached assets from public/assets/ to the reader's GCS bucket, mirroring paths:
#   public/assets/3d/costume/x/x.glb  ->  gs://hasu-archive-assets/3d/costume/x/x.glb
#
# Usage:  scripts/upload_assets_gcs.sh <path-under-public/assets> [...]
#   e.g.  scripts/upload_assets_gcs.sh 3d            # every 3D asset currently cached
#         scripts/upload_assets_gcs.sh 3d/costume    # just the costume models
#
# Env:
#   HASU_ASSET_BUCKET         destination bucket (default gs://hasu-archive-assets)
#   HASU_ASSET_CACHE_CONTROL  Cache-Control header (default "public, max-age=604800": 7 days, safe
#                             because asset URLs are versioned; see update_asset_versions.py).
#
# Run from a worktree, it also copies what it uploaded into the main checkout's public/assets (the
# shared local store), so that copy matches the bucket without downloading anything.
#
# Afterwards it refreshes src/assetVersions.ts (scripts/update_asset_versions.py): asset URLs carry
# their directory's version, so commit and deploy that file for browsers to pick up the new files at
# once (otherwise they can keep the old ones for up to 6 days). Upload only what changed: re-uploading
# unchanged GLB/JSON still bumps their directory's version (gzip timestamps), costing re-downloads.
#
# GLB/JSON/KTX2 are stored gzip-encoded (GLBs shrink to ~60%, the MV stages' raw ASTC KTX2s to ~17%); browsers decompress
# transparently.
# The bucket is private (the signer hands out signed URLs) with CORS for GET/HEAD from any origin.
set -euo pipefail

BUCKET="${HASU_ASSET_BUCKET:-gs://hasu-archive-assets}"
CACHE_CONTROL="${HASU_ASSET_CACHE_CONTROL:-public, max-age=604800}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)/public/assets"
# The shared local store is the main checkout's public/assets (CLAUDE.md, "Workflow"). Uploads from a
# worktree are copied there too, so it doesn't fall behind the bucket and need a re-download.
MAIN="$(git -C "$(dirname "$0")" worktree list --porcelain | sed -n '1s/^worktree //p' || true)"
STORE="$MAIN/public/assets"

if [ $# -eq 0 ]; then
  echo "usage: $0 <path-under-public/assets> [...]" >&2
  exit 1
fi

for rel in "$@"; do
  rel="${rel%/}"
  src="$ROOT/$rel"
  if [ ! -e "$src" ]; then
    echo "not found: $src" >&2
    exit 1
  fi
  parent="$(dirname "$rel")"
  dest="$BUCKET"
  [ "$parent" != "." ] && dest="$BUCKET/$parent"
  echo "==> $rel  ->  $BUCKET/$rel"
  gcloud storage cp --recursive "$src" "$dest/" \
    --gzip-local=glb,json,ktx2 \
    --cache-control="$CACHE_CONTROL"
  # Python's mimetypes (used by gcloud) doesn't know .glb, and guesses video/webm for the
  # voice/SE clips, which are audio-only Opus.
  for ext_type in "glb:model/gltf-binary" "webm:audio/webm"; do
    ext="${ext_type%%:*}"
    ctype="${ext_type#*:}"
    if [ -d "$src" ]; then
      if gcloud storage ls "$BUCKET/$rel/**.$ext" >/dev/null 2>&1; then
        gcloud storage objects update "$BUCKET/$rel/**.$ext" --content-type="$ctype" >/dev/null
      fi
    elif [ "${rel##*.}" = "$ext" ]; then
      gcloud storage objects update "$BUCKET/$rel" --content-type="$ctype" >/dev/null
    fi
  done
  # Best effort: a failed copy mustn't stop the remaining uploads or the assetVersions refresh. Only
  # for the production bucket (a trial upload elsewhere shouldn't replace the store's copy). cp -c
  # clones on APFS (no extra disk) and -L copies a symlink's target, as gcloud uploaded it.
  if [ "$BUCKET" = "gs://hasu-archive-assets" ] && [ -n "$MAIN" ] && [ -d "$STORE" ] \
      && [ "$(cd -P "$ROOT" && pwd)" != "$(cd -P "$STORE" && pwd)" ]; then
    echo "    copying to the local store: $STORE/$rel"
    { mkdir -p "$STORE/$parent" && cp -cRLp "$src" "$STORE/$parent/"; } \
      || echo "WARNING: not copied to the local store; copy $src to $STORE/$rel yourself" >&2
  fi
done

uv run "$(dirname "$0")/update_asset_versions.py"
echo "Commit src/assetVersions.ts and deploy, so browsers fetch the new files instead of cached ones."
