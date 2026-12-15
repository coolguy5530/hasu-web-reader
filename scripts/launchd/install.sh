#!/bin/zsh
# Install (or reinstall) the daily launchd job for scripts/pjsk_series.ts, pointing at this checkout:
# render and upload up to $PJSK_SERIES_MAX (default 6, YouTube's default API quota) parts at 03:00;
# launchd runs a missed time on wake. Run it with YOUTUBE_UPLOADER_DIR set (scripts/pjsk_series.ts).
#   scripts/launchd/install.sh            install / update
#   scripts/launchd/install.sh remove     uninstall
# Run now: launchctl kickstart gui/$(id -u)/com.hasu-web-reader.pjsk-series
# Logs:    .inspect-tmp/pjsk-series/logs/<date>.log
set -eu
LABEL=com.hasu-web-reader.pjsk-series
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
RUNNER="${0:A:h}/run_pjsk_series.sh"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
if [[ "${1:-}" == remove ]]; then
  rm -f "$PLIST"
  echo "removed $LABEL"
  exit 0
fi
mkdir -p "${PLIST:h}"
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$RUNNER</string></array>
  <key>EnvironmentVariables</key><dict><key>PJSK_SERIES_MAX</key><string>${PJSK_SERIES_MAX:-6}</string><key>YOUTUBE_UPLOADER_DIR</key><string>${YOUTUBE_UPLOADER_DIR:-}</string></dict>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>0</integer></dict>
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
PLIST
plutil -lint "$PLIST" >/dev/null
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "installed $LABEL -> $RUNNER (daily 03:00)"
