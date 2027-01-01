# The R2 bucket behind assets.hasu-archive.com (#753): the only copy of the served folders since #755. Written by
# scripts/upload_assets.py and the docs media (docs/media/, scripts/upload_docs_media.sh, #962), not by Terraform. (The
# campus walk's Unity builds, campus-web/, were mirrored from GCS until #961, 2027-01-01.)

resource "cloudflare_r2_bucket" "assets" {
  account_id    = local.account_id
  name          = local.bucket
  location      = "apac" # where most of the bytes go; a bucket's location can't change
  storage_class = "Standard"
  jurisdiction  = "default"

  lifecycle {
    prevent_destroy = true
  }
}

# The domain the site and the signer link to. Cloudflare makes its CNAME itself (read-only, so not in zone.tf). The
# bucket's r2.dev address stays off: R2's default, and the provider can't import or read it.
resource "cloudflare_r2_custom_domain" "assets" {
  account_id  = local.account_id
  bucket_name = cloudflare_r2_bucket.assets.name
  domain      = "assets.hasu-archive.com"
  zone_id     = local.zone_id
  enabled     = true
  min_tls     = "1.2"

  lifecycle {
    prevent_destroy = true
  }
}

# CORS as on the GCS bucket. Cloudflare can't import a bucket's CORS, so plans compare it with the live one (the check
# below) and only the apply job writes it (one PUT, the same each time).
locals {
  cors_rules = [{
    methods         = ["GET", "HEAD"]
    origins         = ["*"]
    headers         = ["Range"]
    expose_headers  = ["Content-Type", "Content-Length", "Content-Encoding", "Content-Range", "Accept-Ranges"]
    max_age_seconds = 3600
  }]
}

resource "cloudflare_r2_bucket_cors" "assets" {
  count       = var.apply ? 1 : 0
  account_id  = local.account_id
  bucket_name = cloudflare_r2_bucket.assets.name
  rules = [for r in local.cors_rules : {
    allowed         = { methods = r.methods, origins = r.origins, headers = r.headers }
    expose_headers  = r.expose_headers
    max_age_seconds = r.max_age_seconds
  }]
}

check "r2_cors" {
  data "cloudflare_r2_bucket_cors" "live" {
    account_id  = local.account_id
    bucket_name = local.bucket
  }

  assert {
    condition = jsonencode([for r in coalesce(data.cloudflare_r2_bucket_cors.live.rules, []) : {
      methods         = r.allowed.methods
      origins         = r.allowed.origins
      headers         = r.allowed.headers
      expose_headers  = r.expose_headers
      max_age_seconds = r.max_age_seconds
    }]) == jsonencode(local.cors_rules)
    error_message = "The bucket's live CORS isn't local.cors_rules in r2.tf: the next apply writes r2.tf's."
  }
}
