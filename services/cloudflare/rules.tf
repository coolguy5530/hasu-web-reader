# The zone's rulesets, each its phase's entry point. A ruleset is written whole, so a rule missing here is deleted on
# the next apply: add rules here, not with curl. `ref` keeps each rule's id across writes.

locals {
  # A 4xx at the edge for 60 s, never a 5xx.
  error_ttls = [
    { status_code_range = { from = 400, to = 499 }, value = 60 },
    { status_code_range = { from = 500 }, value = -1 },
  ]
}

# Later rules win.
resource "cloudflare_ruleset" "cache" {
  zone_id = local.zone_id
  kind    = "zone"
  name    = "default"
  phase   = "http_request_cache_settings"

  rules = [
    {
      ref         = "5bc92072cf6a494184c6c439f461ff40"
      description = "assets: cache everything 7 days (as the GCP CDN), a 404 for 60 s, never a 5xx (#753)"
      expression  = "(http.host eq \"assets.hasu-archive.com\")"
      action      = "set_cache_settings"
      enabled     = true
      action_parameters = {
        cache       = true
        browser_ttl = { mode = "respect_origin" }
        edge_ttl = {
          mode            = "override_origin"
          default         = 604800
          status_code_ttl = local.error_ttls
        }
        serve_stale = { disable_stale_while_updating = false }
      }
    },
    {
      ref         = "69815694e5584589ba06f64212bd9085"
      description = "assets without ?v= (unversioned pages, the signer's redirects): an hour at the edge and in browsers (#753)"
      expression  = "(http.host eq \"assets.hasu-archive.com\" and not http.request.uri.query contains \"v=\")"
      action      = "set_cache_settings"
      enabled     = true
      action_parameters = {
        cache       = true
        browser_ttl = { mode = "override_origin", default = 3600 }
        edge_ttl = {
          mode            = "override_origin"
          default         = 3600
          status_code_ttl = local.error_ttls
        }
      }
    },
    {
      ref         = "23cccc06e6af4afcb98df842a1fa795a"
      description = "campus-web/current.json: never at the edge, so a re-point or rollback reaches the beta on its next load (the object is no-store)"
      expression  = "(http.host eq \"assets.hasu-archive.com\" and http.request.uri.path eq \"/campus-web/current.json\")"
      action      = "set_cache_settings"
      enabled     = true
      action_parameters = {
        cache = false
      }
    },
  ]
}

resource "cloudflare_ruleset" "response_headers" {
  zone_id = local.zone_id
  kind    = "zone"
  name    = "default"
  phase   = "http_response_headers_transform"

  rules = [
    {
      ref         = "066f18d06f914d299dd58e6e0939015d"
      description = "assets: Timing-Allow-Origin for the load reports (#753)"
      expression  = "(http.host eq \"assets.hasu-archive.com\")"
      action      = "rewrite"
      enabled     = true
      action_parameters = {
        headers = {
          "Timing-Allow-Origin" = { operation = "set", value = "*" }
        }
      }
    },
    {
      ref         = "d623d04401374102928902f55dfc7b3e"
      description = "assets without ?v=: browsers keep them an hour, as the signed GCS links they replace (#753); not the campus pointer"
      expression  = "(http.host eq \"assets.hasu-archive.com\" and not http.request.uri.query contains \"v=\" and http.response.code eq 200 and http.request.uri.path ne \"/campus-web/current.json\")"
      action      = "rewrite"
      enabled     = true
      action_parameters = {
        headers = {
          "Cache-Control" = { operation = "set", value = "public, max-age=3600" }
        }
      }
    },
  ]
}

resource "cloudflare_ruleset" "waf" {
  zone_id = local.zone_id
  kind    = "zone"
  name    = "default"
  phase   = "http_request_firewall_custom"

  rules = [
    {
      ref         = "58fe68fb47ae4071a421dc306f8579db"
      description = "assets: block clients that aren't browsers (no Mozilla/ user agent), except verified bots, link previews and docs media (GitHub's image proxy; #962); enable at the R2 switch (#753)"
      expression  = "(http.host eq \"assets.hasu-archive.com\" and not starts_with(http.user_agent, \"Mozilla/\") and not cf.client.bot and not starts_with(http.request.uri.path, \"/gacha/og/\") and not starts_with(http.request.uri.path, \"/docs/\"))"
      action      = "block"
      enabled     = true
    },
  ]
}

# The Free plan's one rate-limit rule: path and verified-bot fields only, a 10 s window.
resource "cloudflare_ruleset" "rate_limit" {
  zone_id = local.zone_id
  kind    = "zone"
  name    = "default"
  phase   = "http_ratelimit"

  rules = [
    {
      ref         = "fd7ea40398a540e0b6e0277197eca33d"
      description = "assets: 2,500 requests per 10 s per IP (1.7x the busiest real browser seen); enable at the R2 switch (#753)"
      expression  = "(http.request.uri.path contains \"/\")"
      action      = "block"
      enabled     = true
      ratelimit = {
        characteristics     = ["ip.src", "cf.colo.id"]
        period              = 10
        requests_per_period = 2500
        mitigation_timeout  = 10
      }
    },
  ]
}
