#!/usr/bin/env bash
# PreToolUse hook: one iOS simulator at a time. A booted simulator costs ~76% CPU plus the GPU even when nobody looks
# at it, and every session shares the Mac's battery (2026-12-19: ~55 W drawn on a 60 W charger, so it barely charged).
# Refuses a Bash command that boots a simulator (`simctl boot`, `open -a Simulator`) while another device is booted,
# and says which one to reuse. ALLOW_SECOND_SIMULATOR=1 in the command (with the user's OK) lets it through.
# Reads the hook payload (JSON) on stdin; prints a PreToolUse deny JSON or nothing.
set -euo pipefail

payload="$(cat)"
[[ "$(jq -r '.tool_name // empty' <<<"$payload")" == Bash ]] || exit 0
cmd="$(jq -r '.tool_input.command // empty' <<<"$payload")"
grep -Eq 'simctl[[:space:]]+boot([[:space:]]|$)|open[[:space:]]+(-[a-zA-Z]+[[:space:]]+)*-a[[:space:]]+"?Simulator' <<<"$cmd" || exit 0
grep -q 'ALLOW_SECOND_SIMULATOR=1' <<<"$cmd" && exit 0

booted="$(xcrun simctl list devices booted -j 2>/dev/null \
  | jq -r '[.devices[][] | select(.state == "Booted")] | map("\(.name) (\(.udid))") | join(", ")' 2>/dev/null || true)"
[[ -n "$booted" ]] || exit 0
# booting the device that's already up is harmless
while IFS= read -r udid; do
  grep -q "$udid" <<<"$cmd" && exit 0
done < <(xcrun simctl list devices booted -j | jq -r '.devices[][] | select(.state == "Booted") | .udid')

jq -n --arg booted "$booted" '{hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny",
  permissionDecisionReason: ("A simulator is already booted: \($booted). Run one at a time (the Mac runs on a battery every session shares): reuse it (`xcrun simctl openurl <udid> <url>`), or, if it is yours and you are done with it, `xcrun simctl shutdown <udid>` first. If it may be another session'"'"'s, ask the user before shutting it down; with their OK, put ALLOW_SECOND_SIMULATOR=1 in the command. Shut your simulator down when your check is done (docs/dev-environment.md).")}}'
