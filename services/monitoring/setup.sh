#!/usr/bin/env bash
# Cloud Monitoring for hasu-web-reader (project hasu-archive): log-based metrics, a log exclusion, the
# "hasu-web-reader" dashboard and an email alert. Safe to re-run: everything is created or updated
# in place by name. See docs/monitoring.md.
#
#   services/monitoring/setup.sh [alert-email]     (default: the gcloud account)
set -euo pipefail

PROJECT="${GCP_PROJECT:-hasu-archive}"
EMAIL="${1:-$(gcloud config get account 2>/dev/null)}"
DIR="$(cd "$(dirname "$0")" && pwd)"
API="https://monitoring.googleapis.com/v3/projects/${PROJECT}"
TOKEN="$(gcloud auth print-access-token)"
call() { curl -sS --fail-with-body -H "Authorization: Bearer ${TOKEN}" -H "Content-Type: application/json" "$@"; }

# 1. log-based metrics (counters on the signer's logs)
for f in "$DIR"/metrics/*.yaml; do
  name="$(basename "$f" .yaml)"
  if gcloud logging metrics describe "$name" --project="$PROJECT" >/dev/null 2>&1; then
    gcloud logging metrics update "$name" --project="$PROJECT" --config-from-file="$f" >/dev/null
  else
    gcloud logging metrics create "$name" --project="$PROJECT" --config-from-file="$f" >/dev/null
  fi
  echo "metric: ${name}"
done

# 1b. Cloud Run's request log line for a load, read, viewer, gacha or stage report, or a viewer's karaoke fix, carries the
# visitor's IP and user agent, which the report itself leaves out: keep those lines out of the _Default log bucket. The
# reports' own events (jsonPayload.event="load-report" / "read-report" / "viewer-report" / "gacha-report" /
# "stage-report" / "karaoke-fix", stdout lines) aren't request logs and stay.
EXCLUSION="hasu-load-report-requests"
EXCLUSION_FILTER="resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"hasu-asset-signer\" AND logName=\"projects/${PROJECT}/logs/run.googleapis.com%2Frequests\" AND httpRequest.requestMethod=\"POST\" AND httpRequest.requestUrl=~\"/((load|read|viewer|gacha|stage)-report|karaoke-fix)\""
if gcloud logging sinks describe _Default --project="$PROJECT" --format='value(exclusions[].name)' | tr ';' '\n' | grep -qx "$EXCLUSION"; then
  gcloud logging sinks update _Default --project="$PROJECT" --update-exclusion="name=${EXCLUSION},filter=${EXCLUSION_FILTER}" >/dev/null
else
  gcloud logging sinks update _Default --project="$PROJECT" --add-exclusion="name=${EXCLUSION},filter=${EXCLUSION_FILTER}" >/dev/null
fi
echo "log exclusion: ${EXCLUSION}"

# 2. the email channel the alerts go to
channel="$(call "${API}/notificationChannels?filter=type%3D%22email%22" | python3 -c '
import json, sys
email = sys.argv[1]
print(next((c["name"] for c in json.load(sys.stdin).get("notificationChannels", []) if c["labels"].get("email_address") == email), ""))' "$EMAIL")"
if [[ -z "$channel" ]]; then
  channel="$(call -X POST "${API}/notificationChannels" \
    -d "{\"type\": \"email\", \"displayName\": \"${EMAIL}\", \"labels\": {\"email_address\": \"${EMAIL}\"}}" \
    | python3 -c 'import json, sys; print(json.load(sys.stdin)["name"])')"
fi
echo "alerts go to: ${EMAIL} (${channel})"

# 3. alert policies, matched by display name
existing="$(call "${API}/alertPolicies" | python3 -c '
import json, sys
for p in json.load(sys.stdin).get("alertPolicies", []): print(p["displayName"] + "\t" + p["name"])')"
for f in "$DIR"/policies/*.json; do
  body="$(sed "s#\${CHANNEL}#${channel}#" "$f")"
  title="$(printf '%s' "$body" | python3 -c 'import json, sys; print(json.load(sys.stdin)["displayName"])')"
  name="$(printf '%s\n' "$existing" | awk -F'\t' -v t="$title" '$1 == t {print $2}')"
  if [[ -n "$name" ]]; then
    call -X PATCH "https://monitoring.googleapis.com/v3/${name}" -d "$body" >/dev/null
  else
    call -X POST "${API}/alertPolicies" -d "$body" >/dev/null
  fi
  echo "alert: ${title}"
done

# 4. the dashboard, replaced by display name
old="$(gcloud monitoring dashboards list --project="$PROJECT" --filter='displayName="hasu-web-reader"' --format='value(name)')"
for d in $old; do gcloud monitoring dashboards delete "$d" --project="$PROJECT" --quiet >/dev/null; done
gcloud monitoring dashboards create --project="$PROJECT" --config-from-file="$DIR/dashboard.json" >/dev/null
echo "dashboard: https://console.cloud.google.com/monitoring/dashboards?project=${PROJECT}"
