#!/usr/bin/env bash
# Upload the docs' generated images/videos to docs/media/ in the R2 bucket (scripts/r2.py; #962, gs://hasu-archive-docs
# until 2026-12-31). They're renders of game models, so they live in a bucket rather than git:
#   docs/media/motion-proof.mp4  ->  https://assets.hasu-archive.com/docs/media/motion-proof.mp4
# Docs and PRs link them at that URL (the zone's WAF lets GitHub's image proxy fetch /docs/). docs/media/ is only where
# render_motion_preview.py / crash_course_figures.py write their output; delete it after uploading.
#
# Usage:  scripts/upload_docs_media.sh                      # everything under docs/media/
#         scripts/upload_docs_media.sh motion-proof.mp4 crash-course/skeleton.png
set -euo pipefail

CACHE_CONTROL="${HASU_ASSET_CACHE_CONTROL:-public, max-age=3600}"
DIR="$(cd "$(dirname "$0")" && pwd)"
SRC="$DIR/../docs/media"

cd "$SRC"
if [ $# -eq 0 ]; then
  files=()
  while IFS= read -r f; do files+=("${f#./}"); done < <(find . -type f ! -name '.DS_Store' | sort)
  set -- "${files[@]}"
fi

for rel in "$@"; do
  [ -f "$rel" ] || { echo "not found: $SRC/$rel" >&2; exit 1; }
done
# one process for them all; prints each public URL (files R2 already has, by MD5, aren't sent again)
uv run "$DIR/r2.py" put --prefix docs/media/ --cache-control="$CACHE_CONTROL" "$@"
