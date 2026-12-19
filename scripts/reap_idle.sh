#!/bin/bash
# Stops what sessions leave drawing power with nobody using it (docs/dev-environment.md, "One heavy thing at a time"):
# - a headless Chrome the repo's scripts or Playwright started (a live-capture-*, costume-thumbs-* or playwright_*
#   profile, or DevTools
#   over a pipe, which nothing can reach once its script is gone) whose script is gone (its parent is launchd), older
#   than 20 min, with no DevTools client connected: on 2026-12-19 one a killed capture left drew ~36% CPU for 15 h. A
#   Chrome someone started by hand with their own profile is left alone;
# - an iOS simulator nobody has used for 2 h (~76% CPU plus the GPU while booted, looked at or not): booted that long,
#   and ~/.cache/hasu-web-reader/keep-simulator-<udid> not touched in that time (.claude/hooks/one-simulator.sh touches
#   it whenever a session runs simctl or idb on it); and the idb_companion of a device that isn't booted any more.
# launchd runs it every 15 min (scripts/install_reaper.sh); --dry-run only says what it would do. Logs to
# ~/.cache/hasu-web-reader/reaper.log.
set -uo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin

DIR="$HOME/.cache/hasu-web-reader"
LOG="$DIR/reaper.log"
CHROME_MIN=${REAP_CHROME_MIN:-20}
SIM_MIN=${REAP_SIM_MIN:-120}
dry=0
[[ "${1:-}" == --dry-run ]] && dry=1
mkdir -p "$DIR"

log() { printf '%s %s\n' "$(date '+%F %T')" "$*" | tee -a "$LOG"; }
act() { # act <description> <command...>
  local what="$1"; shift
  if ((dry)); then log "would $what"; else log "$what"; "$@" >/dev/null 2>&1; fi
}
# minutes since a pid started (ps etime is [[dd-]hh:]mm:ss)
age_min() {
  ps -o etime= -p "$1" 2>/dev/null | awk '{ n = split($1, a, /[-:]/); s = 0; m = (n == 4) ? a[1] * 86400 + a[2] * 3600 + a[3] * 60 + a[4] : (n == 3) ? a[1] * 3600 + a[2] * 60 + a[3] : a[1] * 60 + a[2]; print int(m / 60) }'
}

# headless Chrome: the main process only (its helpers go with it)
ps -Ao pid=,ppid=,args= | awk '$2 == 1 && $0 ~ /Google Chrome\.app\/Contents\/MacOS\/Google Chrome / && $0 ~ /--headless/ { print $1 }' |
while read -r pid; do
  age=$(age_min "$pid"); [[ -n "$age" ]] && ((age >= CHROME_MIN)) || continue
  # a DevTools client still connected to one of its listening ports means someone drives it
  ports=$(lsof -nP -a -p "$pid" -iTCP -sTCP:LISTEN 2>/dev/null | awk 'NR > 1 { sub(/.*:/, "", $9); print $9 }')
  busy=0
  for port in $ports; do
    lsof -nP -iTCP:"$port" -sTCP:ESTABLISHED 2>/dev/null | awk -v p="$pid" 'NR > 1 && $2 != p' | grep -q . && busy=1
  done
  ((busy)) && continue
  args=$(ps -o args= -p "$pid")
  profile=$(grep -oE -- '--user-data-dir=[^ ]+' <<<"$args" | head -1)
  grep -q -- '--remote-debugging-pipe' <<<"$args" || grep -Eq '/(live-capture-|costume-thumbs-|playwright_)[^/ ]*$' <<<"$profile" || continue
  act "kill headless Chrome $pid (orphaned, ${age} min, ${profile#--user-data-dir=})" kill "$pid"
done

# simulators: launchd_sim runs once per booted device, so its age is the device's time up
booted=$(xcrun simctl list devices booted 2>/dev/null | grep -oE '\(([0-9A-F-]{36})\) \(Booted\)' | grep -oE '[0-9A-F-]{36}')
for udid in $booted; do
  pid=$(pgrep -f "launchd_sim .*$udid" | head -1)
  [[ -n "$pid" ]] || continue
  age=$(age_min "$pid"); [[ -n "$age" ]] && ((age >= SIM_MIN)) || continue
  keep="$DIR/keep-simulator-$udid"
  [[ -f "$keep" ]] && [[ -n "$(find "$keep" -mmin -"$SIM_MIN" 2>/dev/null)" ]] && continue
  name=$(xcrun simctl list devices booted | grep "$udid" | sed -E 's/^ *//; s/ \([0-9A-F-]{36}\).*//')
  act "shut down simulator $name ($udid, booted ${age} min)" xcrun simctl shutdown "$udid"
done
ps -Ao pid=,args= | awk '/[i]db_companion --udid/ { for (i = 1; i <= NF; i++) if ($i == "--udid") print $1, $(i + 1) }' |
while read -r pid udid; do
  xcrun simctl list devices booted 2>/dev/null | grep -q "$udid" && continue
  act "kill idb_companion $pid (its simulator $udid isn't booted)" kill "$pid"
done
exit 0
