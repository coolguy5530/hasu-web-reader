#!/bin/bash
# Runs scripts/reap_idle.sh every 15 min as a launchd agent of this Mac's user (docs/dev-environment.md, "One heavy
# thing at a time"). It runs a copy in ~/.cache/hasu-web-reader/, so a checkout switching branches doesn't change it:
# re-run this after the script changes. --uninstall removes it.
set -euo pipefail

label=com.hasu-web-reader.reaper
dir="$HOME/.cache/hasu-web-reader"
dest="$dir/reap_idle.sh"
plist="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"

launchctl bootout "$domain/$label" 2>/dev/null || true
# bootout returns before the job is gone, and a bootstrap meanwhile fails ("5: Input/output error")
for _ in $(seq 1 20); do
  launchctl print "$domain/$label" >/dev/null 2>&1 || break
  sleep 0.5
done
if [[ "${1:-}" == --uninstall ]]; then
  rm -f "$plist" "$dest"
  echo "removed $label"
  exit 0
fi

mkdir -p "$dir" "$(dirname "$plist")"
cp "$(dirname "$0")/reap_idle.sh" "$dest"
chmod +x "$dest"
cat > "$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$dest</string></array>
  <key>StartInterval</key><integer>900</integer>
  <key>RunAtLoad</key><true/>
  <key>LowPriorityIO</key><true/>
  <key>Nice</key><integer>10</integer>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>$dir/reaper.err</string>
</dict>
</plist>
EOF
for try in 1 2 3; do
  launchctl bootstrap "$domain" "$plist" && break
  ((try < 3)) || exit 1
  sleep 2
done
echo "installed $label: $dest every 15 min, log $dir/reaper.log"
