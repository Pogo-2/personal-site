# Custom domain: <domain_name> (and www.<domain_name>) on the Lightsail
# container service, with the DNS records in Cloudflare.
#
# Two stages, because a certificate can only be attached once it's issued:
#   1. With domain_name set: Terraform creates a Lightsail certificate for the
#      domain(s) and the Cloudflare records that prove you own them.
#      Lightsail issues the certificate once those resolve (usually minutes).
#   2. With attach_custom_domain = true as well: Terraform attaches the
#      certificate to the service and points the domain at it.

locals {
  use_domain    = var.create_service && var.domain_name != ""
  attach_domain = local.use_domain && var.attach_custom_domain

  site_hostnames = local.use_domain ? concat(
    [var.domain_name],
    var.enable_www ? ["www.${var.domain_name}"] : [],
  ) : []
}

data "cloudflare_zone" "site" {
  count = local.use_domain ? 1 : 0

  filter = {
    name = var.domain_name
  }
}

resource "aws_lightsail_certificate" "site" {
  count = local.use_domain ? 1 : 0

  name                      = "${var.site_repo}-cert"
  domain_name               = var.domain_name
  subject_alternative_names = var.enable_www ? ["www.${var.domain_name}"] : []
}

locals {
  # Validation details for each hostname, by hostname. The hostnames are
  # known up front, so the records below can be planned before the
  # certificate exists (no -target step needed).
  validation = local.use_domain ? {
    for o in aws_lightsail_certificate.site[0].domain_validation_options : o.domain_name => o
  } : {}
}

# Certificate validation records. Never proxied: the certificate authority has
# to see them as plain DNS.
resource "cloudflare_dns_record" "validation" {
  for_each = toset(local.site_hostnames)

  zone_id = data.cloudflare_zone.site[0].id
  name    = trimsuffix(local.validation[each.key].resource_record_name, ".")
  type    = local.validation[each.key].resource_record_type
  content = trimsuffix(local.validation[each.key].resource_record_value, ".")
  ttl     = 1 # automatic
  proxied = false
  comment = "Lightsail certificate validation for ${each.key} (managed by Terraform)"
}

# The site itself: the domain (and www) point at the service. Cloudflare
# allows a CNAME on the bare domain by "flattening" it. Only created once the
# certificate is attached, so the domain never points at a service that
# doesn't answer for it yet.
resource "cloudflare_dns_record" "site" {
  for_each = local.attach_domain ? toset(local.site_hostnames) : toset([])

  zone_id = data.cloudflare_zone.site[0].id
  name    = each.value
  type    = "CNAME"
  content = trimsuffix(trimprefix(aws_lightsail_container_service.site[0].url, "https://"), "/")
  ttl     = 1 # automatic (required when proxied)
  proxied = var.cloudflare_proxied
  comment = "${var.site_repo} on Lightsail (managed by Terraform)"
}
