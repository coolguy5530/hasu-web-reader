# No state is kept (main.tf): every run imports these afresh. A new resource needs no import block; once it exists in
# Cloudflare (after its first apply), add one here, or the next plan tries to create it again.

import {
  to = cloudflare_r2_bucket.assets
  id = "${local.account_id}/${local.bucket}/default"
}

import {
  to = cloudflare_r2_custom_domain.assets
  id = "${local.account_id}/${local.bucket}/assets.hasu-archive.com"
}

import {
  to = cloudflare_zone_setting.always_use_https
  id = "${local.zone_id}/always_use_https"
}

import {
  to = cloudflare_zone_setting.min_tls_version
  id = "${local.zone_id}/min_tls_version"
}

import {
  to = cloudflare_zone_setting.ssl
  id = "${local.zone_id}/ssl"
}

import {
  to = cloudflare_zone_dnssec.zone
  id = local.zone_id
}

import {
  to = cloudflare_tiered_cache.zone
  id = local.zone_id
}

import {
  to = cloudflare_dns_record.null_mx
  id = "${local.zone_id}/fd85792bcf370d18423f1e7339f6ff20"
}

import {
  to = cloudflare_dns_record.spf
  id = "${local.zone_id}/a0aa2152e4729fcfc8ff42f55131d90e"
}

import {
  to = cloudflare_dns_record.dmarc
  id = "${local.zone_id}/79e7f22e82eed17d9f0ae8a7bbf95cc5"
}

import {
  to = cloudflare_ruleset.cache
  id = "zones/${local.zone_id}/fd664b3be6184e85b34eee903367df2e"
}

import {
  to = cloudflare_ruleset.response_headers
  id = "zones/${local.zone_id}/e427d019d56f4d12ada321a4c6444e5d"
}

import {
  to = cloudflare_ruleset.waf
  id = "zones/${local.zone_id}/ffa82a5cea1f40aba7ef0f69e7ed37d2"
}

import {
  to = cloudflare_ruleset.rate_limit
  id = "zones/${local.zone_id}/53f4d9cfedae4ee28abba1e28eb4d270"
}
