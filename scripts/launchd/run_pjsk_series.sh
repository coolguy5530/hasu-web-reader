#!/bin/zsh
# launchd entry point for scripts/pjsk_series.ts (see com.hasu-web-reader.pjsk-series.plist):
# a fixed PATH (launchd starts with almost none), the checkout as cwd, one log per run.
set -u
REPO="${0:A:h:h:h}"
export PATH="$HOME/Library/Application Support/fnm/aliases/default/bin:$HOME/.local/bin:$HOME/google-cloud-sdk/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
LOGS="$REPO/.inspect-tmp/pjsk-series/logs"
mkdir -p "$LOGS"
cd "$REPO" || exit 1
exec node --experimental-strip-types scripts/pjsk_series.ts --max "${PJSK_SERIES_MAX:-6}" "$@" >> "$LOGS/$(date +%Y-%m-%d).log" 2>&1
