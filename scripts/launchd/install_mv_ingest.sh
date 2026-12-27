#!/usr/bin/env bash
# Install (or reinstall) the daily Project SEKAI MV ingest as a launchd agent (com.hasu-web-reader.mv-ingest.plist):
# makes its detached worktree on origin/main if it's missing (or moves an older one there), links the local store into it,
# and loads the agent.
# Uninstall: launchctl bootout gui/$(id -u)/com.hasu-web-reader.mv-ingest; rm ~/Library/LaunchAgents/com.hasu-web-reader.mv-ingest.plist
set -euo pipefail
repo="$HOME/github/hasu-web-reader"
wt="$repo/.claude/worktrees/mv-ingest"
git -C "$repo" fetch -q origin
if [ ! -d "$wt" ]; then
  git -C "$repo" worktree add --detach "$wt" origin/main
else
  # (a worktree made before 2026-12-27 runs pjsk-mv-spike, whose ingest updates itself to that branch: move it to main once;
  # the version tables an upload regenerated are the only changes the job makes there)
  tables=$(git -C "$wt" ls-files -- 'src/assetVersions*.ts')
  [ -z "$tables" ] || git -C "$wt" checkout -q HEAD -- $tables
  git -C "$wt" checkout -q --detach origin/main
fi
[ -e "$wt/public/assets" ] || ln -s "$repo/public/assets" "$wt/public/assets"
plist="$HOME/Library/LaunchAgents/com.hasu-web-reader.mv-ingest.plist"
mkdir -p "$HOME/Library/Logs/hasu-web-reader"
# launchd's own output beside the job's logs (the plist's /tmp placeholder: launchd doesn't expand ~)
sed -e "s#/tmp/hasu-mv-ingest.launchd.log#$HOME/Library/Logs/hasu-web-reader/mv-ingest.launchd.log#g" -e "s#__HOME__#$HOME#g" \
  "$(dirname "$0")/com.hasu-web-reader.mv-ingest.plist" > "$plist"
launchctl bootout "gui/$(id -u)/com.hasu-web-reader.mv-ingest" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "installed: runs daily at 04:30 (logs in ~/Library/Logs/hasu-web-reader/)"
echo "run it now: launchctl kickstart gui/$(id -u)/com.hasu-web-reader.mv-ingest"
