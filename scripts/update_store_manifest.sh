#!/usr/bin/env bash
# List the story assets in the R2 bucket (scripts/r2.py) into data_cache/asset_store_manifest.txt (one path per line,
# relative to the bucket root, sorted). build_scenarios.py checks voice clips, icons, motions, props and BGM against it,
# so the compiled JSON doesn't depend on what happens to be cached in public/assets/. Re-run after uploading assets.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
OUT="$DIR/../data_cache/asset_store_manifest.txt"

for prefix in story/voice/ story/stills/ story/movies/ assets/charaicon/ 3d/motions/ 3d/ppadv/ 3d/tears/ bgm/; do
  uv run "$DIR/r2.py" ls "$prefix"
done | LC_ALL=C sort > "$OUT"
echo "$(wc -l < "$OUT" | tr -d ' ') paths -> $OUT"

# asset URLs carry their directory's version: refresh it too (commit the src/assetVersions*.ts tables, and deploy)
uv run "$DIR/update_asset_versions.py"
