#!/usr/bin/env bash
# PostToolUse hook: after an agent writes to the asset bucket, redeploys the signer, or edits the
# code that serves/loads assets, remind it to bring docs/asset-server.md up to date; after a write to
# the old project's deleted buckets, or of a served folder to GCS (R2 is its only copy since #755), tell it
# to redo the write where the site reads it.
# Reads the hook payload (JSON) on stdin; prints a PostToolUse additionalContext JSON or nothing.
set -euo pipefail

payload="$(cat)"
tool="$(jq -r '.tool_name // empty' <<<"$payload")"
reason=""

case "$tool" in
  Bash)
    cmd="$(jq -r '.tool_input.command // empty' <<<"$payload")"
    # the scripts run as a command (start of a line or after ; & | ( , optionally behind VAR=x or
    # bash/sh), not merely named as a path in git diff, grep, etc.
    run='(^|[;&|(])[[:space:]]*([A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*[[:space:]]+)*((bash|sh|uv run)[[:space:]]+)?[^[:space:];&|]*'
    # the old project's buckets have been frozen since the move to hasu-archive (2026-12-15); a checkout
    # from before the move still writes to them
    old='gs://hasu-web-reader-(assets|docs)'
    if grep -Eq "gcloud storage (rm|objects update)[^;&|]*${old}" <<<"$cmd" \
      || grep -Eq "gcloud storage (cp|mv|rsync)[^;&|]*[[:space:]]${old}[^[:space:];&|]*/?[[:space:]]*(\$|[;&|])" <<<"$cmd" \
      || grep -Eq "HASU_(ASSET|DOCS)_BUCKET=${old}" <<<"$cmd"; then
      jq -n '{hookSpecificOutput: {hookEventName: "PostToolUse", additionalContext: "You just wrote to an old-project bucket (gs://hasu-web-reader-assets or -docs). They were frozen at the move to project hasu-archive on 2026-12-15 and deleted on 2026-12-23: redo the write with `uv run scripts/upload_assets.py` (site assets, R2) or `scripts/upload_docs_media.sh` (docs media, R2), and if this checkout still defaults to the old buckets, rebase it onto origin/main first (docs/asset-server.md)."}}'
      exit 0
    fi
    # docs media moved to R2 on 2026-12-31 (#962); gs://hasu-archive-docs is an empty private placeholder since 2027-01-01.
    # Only a write into it (the bucket as the last argument), not a download from it
    if grep -Eq "gcloud storage (cp|mv|rsync)[^;&|]*[[:space:]]gs://hasu-archive-docs[^[:space:];&|]*/?[[:space:]]*(\$|[;&|])" <<<"$cmd"; then
      jq -n '{hookSpecificOutput: {hookEventName: "PostToolUse", additionalContext: "You just wrote to gs://hasu-archive-docs. Since #962 docs and PR media live in docs/media/ in the R2 bucket, linked as https://assets.hasu-archive.com/docs/media/<file>; that bucket is a private placeholder nobody reads: upload with scripts/upload_docs_media.sh (rebase onto origin/main first if this checkout still writes GCS) and link the new URL."}}'
      exit 0
    fi
    # the served folders live on R2 only since #755 (2026-12-31); a checkout from before it uploads them to GCS, where
    # nothing reads them any more (campus-web/ aside: hasu-campus uploads it to GCS, and hasu-campus-sync copies it, #961)
    served='gs://hasu-archive-assets/(3d|assets|bgm|gacha|live|pjsk|sound|story)(/|[[:space:]]|$)'
    if grep -Eq "${run}upload_assets_gcs\.sh" <<<"$cmd" \
      || grep -Eq "gcloud storage (cp|mv|rsync)[^;&|]*[[:space:]]${served}" <<<"$cmd"; then
      jq -n '{hookSpecificOutput: {hookEventName: "PostToolUse", additionalContext: "You just wrote a served folder to gs://hasu-archive-assets. Since #755 (2026-12-31) the site'"'"'s folders live only in the R2 bucket and nothing copies GCS there any more: redo the upload with `uv run scripts/upload_assets.py <path>` (scripts/r2.py for anything else), and if this checkout still has upload_assets_gcs.sh, rebase it onto origin/main first (docs/asset-server.md, \"Cloudflare R2\"). GCS keeps only the private archive/, dump/ and tools/, and campus-web/ (hasu-campus uploads it there)."}}'
      exit 0
    fi
    if grep -Eq "${run}(upload_assets\.py|r2\.py (rm|put)|update_store_manifest\.sh|asset-signer/deploy\.sh)" <<<"$cmd" \
      || grep -Eq 'gcloud run (deploy|services update)' <<<"$cmd"; then
      reason="ran an asset upload / signer deploy script"
    elif grep -Eq 'gcloud storage (rm|objects update|buckets update|buckets add-iam-policy-binding|buckets remove-iam-policy-binding)[^;&|]*gs://hasu-archive-assets' <<<"$cmd"; then
      reason="changed objects or settings in gs://hasu-archive-assets"
    # cp/mv/rsync whose destination (last argument of a command segment) is the bucket
    elif grep -Eq 'gcloud storage (cp|mv|rsync)[^;&|]*[[:space:]]gs://hasu-archive-assets[^[:space:];&|]*/?[[:space:]]*($|[;&|])' <<<"$cmd"; then
      reason="uploaded to gs://hasu-archive-assets"
    fi
    ;;
  Edit|Write|MultiEdit)
    file="$(jq -r '.tool_input.file_path // .tool_response.filePath // empty' <<<"$payload")"
    if grep -Eq '(services/asset-signer/|src/remoteAssets\.ts$|scripts/(update_store_manifest|upload_docs_media)\.sh$|scripts/(cache_episode_assets|update_asset_versions|upload_assets|r2)\.py$|\.github/workflows/deploy-pages\.yml$)' <<<"$file"; then
      reason="edited ${file##*/hasu-web-reader/}"
    fi
    ;;
esac

[ -z "$reason" ] && exit 0

jq -n --arg r "$reason" '{
  hookSpecificOutput: {
    hookEventName: "PostToolUse",
    additionalContext: ("You just " + $r + ". docs/asset-server.md documents the asset bucket, the signer and how the app loads assets. Before finishing, check whether this change makes it out of date (new or removed top-level folders or folder layouts, object counts/sizes, signer env/prefixes/hosts, IAM, scripts, env vars) and update it if so; see its \"Keeping this doc current\" section. Skip this if nothing it describes changed.")
  }
}'
