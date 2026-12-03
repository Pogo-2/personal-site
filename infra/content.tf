# Blog content: published posts live in a private S3 bucket, served over HTTPS
# at content.<domain> by CloudFront. Publishing a post uploads files here
# (.github/workflows/publish-content.yml); the site itself is never redeployed.
#
#   reader ─► https://<domain> (the site, on Lightsail)
#      └─► fetch https://content.<domain>/index.json ... (CloudFront ─► S3)
#
# Enabled with enable_blog_content = true (needs create_service and domain_name).

locals {
  # Uses the domain set up in domain.tf (and its Cloudflare zone).
  use_content  = var.enable_blog_content && local.use_domain
  content_host = "${var.content_subdomain}.${var.domain_name}"

  # The site's own addresses: the only origins allowed to read the content.
  site_origins = concat(
    ["https://${var.domain_name}"],
    var.enable_www ? ["https://www.${var.domain_name}"] : [],
  )
}

# ---- Bucket (private: only CloudFront can read it) ---------------------------

resource "aws_s3_bucket" "content" {
  count = local.use_content ? 1 : 0

  # Bucket names are global, so the account ID keeps it unique.
  bucket = "${var.site_repo}-content-${local.account_id}"
}

resource "aws_s3_bucket_public_access_block" "content" {
  count = local.use_content ? 1 : 0

  bucket                  = aws_s3_bucket.content[0].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

data "aws_iam_policy_document" "content_bucket" {
  count = local.use_content ? 1 : 0

  statement {
    sid       = "AllowCloudFrontRead"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.content[0].arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    # Only this distribution, not CloudFront in general.
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.content[0].arn]
    }
  }
}

resource "aws_s3_bucket_policy" "content" {
  count = local.use_content ? 1 : 0

  bucket = aws_s3_bucket.content[0].id
  policy = data.aws_iam_policy_document.content_bucket[0].json

  depends_on = [aws_s3_bucket_public_access_block.content]
}

# ---- Certificate for content.<domain> (validated through Cloudflare) ---------

resource "aws_acm_certificate" "content" {
  count    = local.use_content ? 1 : 0
  provider = aws.us_east_1

  domain_name       = local.content_host
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

locals {
  # Keyed by hostname (known up front), like the site certificate in domain.tf.
  content_validation = local.use_content ? {
    for o in aws_acm_certificate.content[0].domain_validation_options : o.domain_name => o
  } : {}
}

resource "cloudflare_dns_record" "content_validation" {
  for_each = local.use_content ? toset([local.content_host]) : toset([])

  zone_id = data.cloudflare_zone.site[0].id
  name    = trimsuffix(local.content_validation[each.key].resource_record_name, ".")
  type    = local.content_validation[each.key].resource_record_type
  content = trimsuffix(local.content_validation[each.key].resource_record_value, ".")
  ttl     = 1 # automatic
  proxied = false
  comment = "Certificate validation for ${each.key} (managed by Terraform)"
}

# Waits until the certificate is issued (usually a few minutes).
resource "aws_acm_certificate_validation" "content" {
  count    = local.use_content ? 1 : 0
  provider = aws.us_east_1

  certificate_arn         = aws_acm_certificate.content[0].arn
  validation_record_fqdns = [for r in cloudflare_dns_record.content_validation : r.name]
}

# ---- CloudFront ---------------------------------------------------------------

resource "aws_cloudfront_origin_access_control" "content" {
  count = local.use_content ? 1 : 0

  name                              = "${var.site_repo}-content"
  description                       = "Lets CloudFront read the private content bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Caches according to each file's Cache-Control (set when publishing).
data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

# CORS: the content is fetched by the site from another subdomain.
resource "aws_cloudfront_response_headers_policy" "content_cors" {
  count = local.use_content ? 1 : 0

  name    = "${var.site_repo}-content-cors"
  comment = "Allow the site to read blog content"

  cors_config {
    access_control_allow_credentials = false
    origin_override                  = true
    access_control_max_age_sec       = 86400

    access_control_allow_headers {
      items = ["*"]
    }
    access_control_allow_methods {
      items = ["GET", "HEAD"]
    }
    access_control_allow_origins {
      items = local.site_origins
    }
  }
}

resource "aws_cloudfront_distribution" "content" {
  count = local.use_content ? 1 : 0

  enabled         = true
  is_ipv6_enabled = true
  comment         = "${var.site_repo} blog content"
  aliases         = [local.content_host]
  # North America and Europe edge locations only: the cheapest price class.
  price_class = "PriceClass_100"

  origin {
    origin_id                = "content-bucket"
    domain_name              = aws_s3_bucket.content[0].bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.content[0].id
  }

  default_cache_behavior {
    target_origin_id           = "content-bucket"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.content_cors[0].id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.content[0].certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}

# content.<domain> ─► CloudFront. DNS-only: CloudFront is already the CDN.
resource "cloudflare_dns_record" "content" {
  count = local.use_content ? 1 : 0

  zone_id = data.cloudflare_zone.site[0].id
  name    = local.content_host
  type    = "CNAME"
  content = aws_cloudfront_distribution.content[0].domain_name
  ttl     = 1 # automatic
  proxied = false
  comment = "${var.site_repo} blog content on CloudFront (managed by Terraform)"
}
