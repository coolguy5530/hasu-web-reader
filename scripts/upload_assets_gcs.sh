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
# unchanged JSON still bumps its directory's version (gzip timestamps), costing re-downloads.
#
# GLBs are stored Brotli-encoded (Content-Encoding: br, quality 11; scripts/glb_brotli.py stages them,
# #196): an ASTC costume downloads ~21% smaller than as gzip, and Brotli has no timestamp, so an unchanged
# GLB keeps its MD5. A live's motion, lip and sub-bone chunks are stored gzip-encoded (#302, 2026-12-20: 57% smaller;
# glb_brotli.py stages them the same way every time, so unchanged chunks keep their MD5 and aren't sent again; gzip rather
# than Brotli so `gcloud storage cp` still hands the Python tools plain chunks). JSON, KTX2 (the MV stages' raw ASTC, ~17% gzipped) and School Idol Stage's Spine files (.skel 70% smaller, .atlas) are stored gzip-encoded too (by gcloud,
# with a timestamp). Browsers decompress all of it transparently; `gcloud storage cp` only gzip, so run `uv run scripts/glb_brotli.py decode <files>` on GLBs
# downloaded from the bucket.
# The bucket is private (the signer hands out signed URLs) with CORS for GET/HEAD from any origin.
set -euo pipefail

BUCKET="${HASU_ASSET_BUCKET:-gs://hasu-archive-assets}"
CACHE_CONTROL="${HASU_ASSET_CACHE_CONTROL:-public, max-age=604800}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)/public/assets"
# The shared local store is the main checkout's public/assets (CLAUDE.md, "Workflow"). Uploads from a
# worktree are copied there too, so it doesn't fall behind the bucket and need a re-download.
MAIN="$(git -C "$(dirname "$0")" worktree list --porcelain | sed -n '1s/^worktree //p' || true)"
STORE="$MAIN/public/assets"

# Brotli copies of the GLBs, gzip copies of a live's chunks and links to the other files, uploaded with their own metadata (gcloud storage cp
# can't filter a recursive copy by extension)
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/hasu-upload.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT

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
  rm -rf "$STAGE/glb" "$STAGE/rest" "$STAGE/gz"
  uv run "$(dirname "$0")/glb_brotli.py" stage "$src" "$STAGE/glb" "$STAGE/rest" "$STAGE/gz"
  name="$(basename "$src")"
  # (rsync --checksums-only for a folder: Brotli output is deterministic, so unchanged GLBs match the bucket's MD5
  # and aren't sent again)
  glb_meta=(--content-encoding=br --content-type=model/gltf-binary --cache-control="$CACHE_CONTROL, no-transform")
  if [ -d "$STAGE/glb/$name" ]; then
    gcloud storage rsync --recursive --checksums-only "$STAGE/glb/$name" "$dest/$name" "${glb_meta[@]}"
  elif [ -e "$STAGE/glb/$name" ]; then
    gcloud storage cp "$STAGE/glb/$name" "$dest/" "${glb_meta[@]}"
  fi
  # a live's chunks, gzipped the same way every time (glb_brotli.py gzip_chunk): unchanged ones match and aren't sent
  gz_meta=(--content-encoding=gzip --cache-control="$CACHE_CONTROL")
  if [ -d "$STAGE/gz/$name" ]; then
    gcloud storage rsync --recursive --checksums-only "$STAGE/gz/$name" "$dest/$name" "${gz_meta[@]}"
  elif [ -e "$STAGE/gz/$name" ]; then
    gcloud storage cp "$STAGE/gz/$name" "$dest/" "${gz_meta[@]}"
  fi
  # a costume's split (export_astc_split.py) that the export no longer has: the viewers load it before _astc.glb, so
  # a stale one in the bucket would show the old model
  # (a folder: every split under it; an _astc.glb on its own: its split)
  if [ -d "$src" ]; then
    split_patterns=("$BUCKET/$rel/**_astc_lo.glb" "$BUCKET/$rel/**_astc_mip0.glb" "$BUCKET/$rel/**_astc_lo256.glb" "$BUCKET/$rel/**_astc_top256.glb")
  elif [[ "$rel" == *_astc.glb ]]; then
    split_patterns=("$BUCKET/${rel%_astc.glb}_astc_lo.glb" "$BUCKET/${rel%_astc.glb}_astc_mip0.glb"
      "$BUCKET/${rel%_astc.glb}_astc_lo256.glb" "$BUCKET/${rel%_astc.glb}_astc_top256.glb")
  else
    split_patterns=()
  fi
  if [ ${#split_patterns[@]} -gt 0 ]; then
    { gcloud storage ls "${split_patterns[@]}" 2>/dev/null || true; } | while read -r obj; do
      [ -e "$ROOT/${obj#"$BUCKET/"}" ] && continue
      echo "    removing $obj (not in the export)"
      gcloud storage rm "$obj" --quiet || echo "WARNING: couldn't remove $obj; remove it yourself" >&2
    done
  fi
  if [ -e "$STAGE/rest/$name" ]; then
    gcloud storage cp --recursive "$STAGE/rest/$name" "$dest/" \
      --gzip-local=json,ktx2,skel,atlas \
      --cache-control="$CACHE_CONTROL"
  fi
  # Python's mimetypes (used by gcloud) guesses video/webm for the voice/SE clips, which are audio-only
  # Opus. (GLBs get theirs as they're uploaded, above.)
  if [ -d "$src" ]; then
    if gcloud storage ls "$BUCKET/$rel/**.webm" >/dev/null 2>&1; then
      gcloud storage objects update "$BUCKET/$rel/**.webm" --content-type=audio/webm >/dev/null
    fi
  elif [ "${rel##*.}" = "webm" ]; then
    gcloud storage objects update "$BUCKET/$rel" --content-type=audio/webm >/dev/null
  fi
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
echo "Commit src/assetVersions.ts and src/assetVersionsBeta.ts (the folders you changed) and deploy, so browsers fetch the new files instead of cached ones."
