#!/usr/bin/env bash
# PreToolUse hook: one iOS simulator at a time, and a record of which one is in use. A booted simulator costs ~76% CPU
# plus the GPU even when nobody looks at it, and every session shares the Mac's battery (2026-12-19: ~55 W drawn on a
# 60 W charger, so it barely charged).
# - Refuses a Bash command that boots a simulator (`simctl boot`, `open -a Simulator`, run as a command) while another
#   device is booted, and says which one to reuse. ALLOW_SECOND_SIMULATOR=1 in the command (with the user's OK) passes.
# - A command that uses a booted device (simctl or idb with its udid, or simctl's `booted`) touches
#   ~/.cache/hasu-web-reader/keep-simulator-<udid>, so scripts/reap_idle.sh doesn't shut down a simulator in use.
# Reads the hook payload (JSON) on stdin; prints a PreToolUse deny JSON or nothing.
set -euo pipefail

payload="$(cat)"
# most Bash calls never mention a simulator: leave before starting jq or xcrun
grep -Eq 'simctl|Simulator|idb' <<<"$payload" || exit 0
[[ "$(jq -r '.tool_name // empty' <<<"$payload")" == Bash ]] || exit 0
cmd="$(jq -r '.tool_input.command // empty' <<<"$payload")"

booted="$(xcrun simctl list devices booted -j 2>/dev/null \
  | jq -r '.devices[][] | select(.state == "Booted") | "\(.udid)\t\(.name)"' 2>/dev/null || true)"
[[ -n "$booted" ]] || exit 0

# in use: name the udids the command touches (simctl's `booted` means all of them), unless it shuts them down
if ! grep -Eq 'simctl[[:space:]]+shutdown' <<<"$cmd"; then
  dir="$HOME/.cache/hasu-web-reader"
  mkdir -p "$dir"
  while IFS=$'\t' read -r udid _; do
    if grep -q "$udid" <<<"$cmd" || grep -Eq 'simctl[[:space:]]+[a-z]+[[:space:]]+(.*[[:space:]])?booted([[:space:]]|$)' <<<"$cmd"; then
      touch "$dir/keep-simulator-$udid"
    fi
  done <<<"$booted"
fi

# a boot run as a command (start of a line, or after ; & | ( , optionally behind VAR=x), not merely named in a grep or
# a commit message
run='(^|[;&|(])[[:space:]]*([A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*[[:space:]]+)*'
grep -Eq "${run}(xcrun[[:space:]]+)?simctl[[:space:]]+boot([[:space:]]|\$)|${run}open[[:space:]]+(-[a-zA-Z]+[[:space:]]+)*-a[[:space:]]+\"?Simulator" <<<"$cmd" || exit 0
grep -q 'ALLOW_SECOND_SIMULATOR=1' <<<"$cmd" && exit 0
# booting the device that's already up is harmless
while IFS=$'\t' read -r udid _; do
  grep -q "$udid" <<<"$cmd" && exit 0
done <<<"$booted"

list="$(awk -F'\t' '{ printf "%s%s (%s)", (NR > 1 ? ", " : ""), $2, $1 }' <<<"$booted")"
jq -n --arg booted "$list" '{hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny",
  permissionDecisionReason: ("A simulator is already booted: \($booted). Run one at a time (the Mac runs on a battery every session shares): reuse it (`xcrun simctl openurl <udid> <url>`; using it through simctl or idb marks it in use, so the reaper leaves it up), or, if it is yours and you are done with it, `xcrun simctl shutdown <udid>` first. If it may be another session'"'"'s, ask the user before shutting it down; with their OK, put ALLOW_SECOND_SIMULATOR=1 in the command. Shut your simulator down when your check is done (docs/dev-environment.md, \"One heavy thing at a time\").")}}'
