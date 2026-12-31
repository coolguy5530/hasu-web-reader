# The zone's own settings and DNS. The domain sends no mail and says so (null MX, SPF and DMARC that reject).

resource "cloudflare_zone_setting" "always_use_https" {
  zone_id    = local.zone_id
  setting_id = "always_use_https"
  value      = "on"
}

resource "cloudflare_zone_setting" "min_tls_version" {
  zone_id    = local.zone_id
  setting_id = "min_tls_version"
  value      = "1.2"
}

resource "cloudflare_zone_setting" "ssl" {
  zone_id    = local.zone_id
  setting_id = "ssl"
  value      = "full"
}

resource "cloudflare_zone_dnssec" "zone" {
  zone_id = local.zone_id
  status  = "active"

  lifecycle {
    prevent_destroy = true
  }
}

# Smart Tiered Cache: one upper tier in front of R2.
resource "cloudflare_tiered_cache" "zone" {
  zone_id = local.zone_id
  value   = "on"
}

resource "cloudflare_dns_record" "null_mx" {
  zone_id  = local.zone_id
  name     = "hasu-archive.com"
  type     = "MX"
  content  = "."
  priority = 0
  ttl      = 1
  proxied  = false
  comment  = "null MX (RFC 7505): no mail"
}

resource "cloudflare_dns_record" "spf" {
  zone_id = local.zone_id
  name    = "hasu-archive.com"
  type    = "TXT"
  content = "\"v=spf1 -all\""
  ttl     = 1
  proxied = false
  comment = "no mail sent from this domain"
}

resource "cloudflare_dns_record" "dmarc" {
  zone_id = local.zone_id
  name    = "_dmarc.hasu-archive.com"
  type    = "TXT"
  content = "\"v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s\""
  ttl     = 1
  proxied = false
  comment = "no mail sent from this domain"
}
