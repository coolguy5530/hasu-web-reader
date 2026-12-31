# The Cloudflare side of the asset server (#757): the R2 bucket and its domain, the zone's DNS and settings, and the
# assets host's cache, header, WAF and rate-limit rules. docs/asset-server.md, "Cloudflare R2" says why each is set.
#
# Runs only in GitHub Actions (.github/workflows/cloudflare.yml; Santa blocks terraform and tofu on the Mac): a plan on
# every PR that touches this folder and every morning, an apply only by hand. No state is kept: every run imports
# everything afresh from imports.tf. So removing a whole resource here doesn't delete it in Cloudflare; remove it there
# by hand as well. A rule removed from a ruleset is removed normally, since the ruleset is the resource.

terraform {
  required_version = ">= 1.10"
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "5.30.0"
    }
  }
}

# The token comes from CLOUDFLARE_API_TOKEN: a read-only one for plans, an edit one for the apply job.
provider "cloudflare" {}

variable "apply" {
  description = "True only in the apply job: also writes what Cloudflare can't import (the bucket's CORS)."
  type        = bool
  default     = false
}

locals {
  account_id = "657159fc022e92ebe71bbdd3cb483b8c"
  zone_id    = "a6aa40772cd23375cdcda0c3866defaa"
  bucket     = "hasu-archive-assets"
}
