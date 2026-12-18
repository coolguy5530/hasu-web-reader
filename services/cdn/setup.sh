#!/usr/bin/env bash
# Cloud CDN in front of the asset bucket (project hasu-archive): backend bucket, signed request key,
# cache-fill IAM, static IP, Google-managed certificate, HTTPS load balancer and HTTP->HTTPS redirect.
# Safe to re-run: missing pieces are created, the cache settings and IAM are re-applied. See
# docs/asset-server.md, "Cloud CDN". The signing key is generated once and only ever written to Secret
# Manager; this script never prints it.
set -euo pipefail

PROJECT="${GCP_PROJECT:-hasu-archive}"
BUCKET="${HASU_ASSET_BUCKET:-hasu-archive-assets}"
NAME="hasu-assets-cdn"
KEY_NAME="${CDN_KEY_NAME:-hasu-cdn-key-1}"
KEY_SECRET="${CDN_KEY_SECRET:-hasu-cdn-signing-key}"
g() { gcloud "$@" --project="$PROJECT"; }
exists() { g "$@" >/dev/null 2>&1; }

g services enable compute.googleapis.com

# 1. the backend bucket: everything here is versioned (?v=) and the same for every viewer, so cache it all
#    for 7 days, keyed on path + v only (Expires/KeyName/Signature never split the cache)
CACHE=(--enable-cdn --cache-mode=FORCE_CACHE_ALL --default-ttl=604800 --client-ttl=604800
  --signed-url-cache-max-age=604800 --serve-while-stale=86400
  --negative-caching-policy=404=60,410=60 --cache-key-query-string-whitelist=v
  # lets the pages' Resource Timing size the files (load reports, docs/monitoring.md); since 2026-12-18
  --custom-response-header="Timing-Allow-Origin: *")
if exists compute backend-buckets describe "$NAME"; then
  g compute backend-buckets update "$NAME" "${CACHE[@]}" >/dev/null
else
  # create needs negative caching switched on beside its policy; update refuses both together
  g compute backend-buckets create "$NAME" --gcs-bucket-name="$BUCKET" --negative-caching "${CACHE[@]}" \
    --description="Cloud CDN in front of ${BUCKET} (signed URLs)" >/dev/null
fi
echo "backend bucket: ${NAME}"

# 2. the signed request key (16 random bytes, base64url), once; the signer reads it as CDN_SIGNING_KEY
if ! g compute backend-buckets describe "$NAME" --format='value(cdnPolicy.signedUrlKeyNames)' | tr ';' '\n' | grep -qx "$KEY_NAME"; then
  (
    umask 077
    dir="$(mktemp -d)"
    trap 'rm -rf "$dir"' EXIT
    head -c 16 /dev/urandom | base64 | tr +/ -_ | tr -d '\n' > "$dir/k"
    if exists secrets describe "$KEY_SECRET"; then
      g secrets versions add "$KEY_SECRET" --data-file="$dir/k" >/dev/null
    else
      g secrets create "$KEY_SECRET" --replication-policy=automatic --data-file="$dir/k" >/dev/null
    fi
    g compute backend-buckets add-signed-url-key "$NAME" --key-name="$KEY_NAME" --key-file="$dir/k" >/dev/null
  )
  echo "signing key: ${KEY_NAME} (new; redeploy the signer to pick it up)"
else
  echo "signing key: ${KEY_NAME}"
fi

# 3. Cloud CDN's own account fills the cache from the private bucket (it exists once a key has been added)
number="$(g projects describe "$PROJECT" --format='value(projectNumber)')"
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" \
  --member="serviceAccount:service-${number}@cloud-cdn-fill.iam.gserviceaccount.com" \
  --role=roles/storage.objectViewer --format=none

# 4. the IP and its Google hostname (reverse DNS, a.b.c.d -> d.c.b.a.bc.googleusercontent.com). Never release
#    the IP: the hostname, and so every link the signer has handed out, belongs to it.
exists compute addresses describe "${NAME}-ip" --global || g compute addresses create "${NAME}-ip" --global --ip-version=IPV4 >/dev/null
ip="$(g compute addresses describe "${NAME}-ip" --global --format='value(address)')"
host="$(echo "$ip" | awk -F. '{print $4"."$3"."$2"."$1".bc.googleusercontent.com"}')"
echo "ip: ${ip}, host: ${host}"

# 5. HTTPS: URL map -> backend bucket, managed certificate, proxy, forwarding rule
exists compute url-maps describe "$NAME" || g compute url-maps create "$NAME" --default-backend-bucket="$NAME" >/dev/null
exists compute ssl-certificates describe "${NAME}-cert" --global ||
  g compute ssl-certificates create "${NAME}-cert" --global --domains="$host" >/dev/null
exists compute target-https-proxies describe "${NAME}-https" ||
  g compute target-https-proxies create "${NAME}-https" --url-map="$NAME" --ssl-certificates="${NAME}-cert" >/dev/null
exists compute forwarding-rules describe "${NAME}-https" --global ||
  g compute forwarding-rules create "${NAME}-https" --global --load-balancing-scheme=EXTERNAL_MANAGED \
    --address="${NAME}-ip" --target-https-proxy="${NAME}-https" --ports=443 >/dev/null

# 6. HTTP only redirects to HTTPS
if ! exists compute url-maps describe "${NAME}-redirect"; then
  printf 'name: %s\ndefaultUrlRedirect:\n  httpsRedirect: true\n  redirectResponseCode: MOVED_PERMANENTLY_DEFAULT\n' "${NAME}-redirect" |
    g compute url-maps import "${NAME}-redirect" --global --source=/dev/stdin --quiet >/dev/null
fi
exists compute target-http-proxies describe "${NAME}-http" ||
  g compute target-http-proxies create "${NAME}-http" --url-map="${NAME}-redirect" >/dev/null
exists compute forwarding-rules describe "${NAME}-http" --global ||
  g compute forwarding-rules create "${NAME}-http" --global --load-balancing-scheme=EXTERNAL_MANAGED \
    --address="${NAME}-ip" --target-http-proxy="${NAME}-http" --ports=80 >/dev/null

echo "certificate: $(g compute ssl-certificates describe "${NAME}-cert" --global --format='value(managed.status)')"
echo "CDN_BASE_URL: https://${host}"
