output "aws_region" {
  value = var.region
}

output "ecr_registry" {
  description = "Registry host for both image repositories."
  value       = local.registry
}

output "server_role_arn" {
  description = "Role for rust_http_server's publish workflow."
  value       = aws_iam_role.github["server"].arn
}

output "site_role_arn" {
  description = "Role for this repo's deploy workflow."
  value       = aws_iam_role.github["site"].arn
}

output "service_name" {
  description = "Lightsail container service name (once create_service = true)."
  value       = var.create_service ? aws_lightsail_container_service.site[0].name : null
}

output "service_url" {
  description = "The service's own Lightsail URL (once create_service = true). Serves the site after the first deployment."
  value       = var.create_service ? aws_lightsail_container_service.site[0].url : null
}

output "certificate_name" {
  description = "Lightsail certificate for your domain (once domain_name is set). Check it's issued before setting attach_custom_domain."
  value       = local.use_domain ? aws_lightsail_certificate.site[0].name : null
}

output "site_urls" {
  description = "Your own domain's URLs (once attach_custom_domain = true)."
  value       = local.attach_domain ? [for h in local.site_hostnames : "https://${h}"] : []
}

output "content_url" {
  description = "Where the blog content is served (once enable_blog_content = true)."
  value       = local.use_content ? "https://${local.content_host}" : null
}

output "content_bucket" {
  value = local.use_content ? aws_s3_bucket.content[0].bucket : null
}

output "content_distribution_id" {
  value = local.use_content ? aws_cloudfront_distribution.content[0].id : null
}

output "github_actions_variables" {
  description = "Repository variables to set in GitHub (Settings > Secrets and variables > Actions > Variables)."
  value = {
    "${var.github_owner}/${var.server_repo}" = {
      AWS_REGION          = var.region
      AWS_SERVER_ROLE_ARN = aws_iam_role.github["server"].arn
    }
    "${var.github_owner}/${var.site_repo}" = {
      AWS_REGION              = var.region
      AWS_SITE_ROLE_ARN       = aws_iam_role.github["site"].arn
      LIGHTSAIL_SERVICE_NAME  = var.create_service ? aws_lightsail_container_service.site[0].name : "(set after create_service = true)"
      CONTENT_BUCKET          = local.use_content ? aws_s3_bucket.content[0].bucket : "(set after enable_blog_content = true)"
      CONTENT_DISTRIBUTION_ID = local.use_content ? aws_cloudfront_distribution.content[0].id : "(set after enable_blog_content = true)"
      CONTENT_BASE_URL        = local.use_content ? "https://${local.content_host}" : "(set after enable_blog_content = true)"
    }
  }
}
