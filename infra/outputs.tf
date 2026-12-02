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

output "service_arn" {
  description = "App Runner service ARN (once create_service = true)."
  value       = var.create_service ? aws_apprunner_service.site[0].arn : null
}

output "service_url" {
  description = "Public URL of the site (once create_service = true)."
  value       = var.create_service ? "https://${aws_apprunner_service.site[0].service_url}" : null
}

output "github_actions_variables" {
  description = "Repository variables to set in GitHub (Settings > Secrets and variables > Actions > Variables)."
  value = {
    "${var.github_owner}/${var.server_repo}" = {
      AWS_REGION          = var.region
      AWS_SERVER_ROLE_ARN = aws_iam_role.github["server"].arn
    }
    "${var.github_owner}/${var.site_repo}" = {
      AWS_REGION             = var.region
      AWS_SITE_ROLE_ARN      = aws_iam_role.github["site"].arn
      APP_RUNNER_SERVICE_ARN = var.create_service ? aws_apprunner_service.site[0].arn : "(set after: terraform apply -var create_service=true)"
    }
  }
}
