# The App Runner service that runs the site image. Only created once
# var.create_service is true, because App Runner needs an image in ECR to start
# from (see README, Deployment).
#
# It tracks personal-site:latest with automatic deployments off: the GitHub
# workflow pushes a new image and then starts each deployment explicitly, so
# a failed deployment shows up as a failed workflow run.

locals {
  posthog_enabled = var.create_service && nonsensitive(var.posthog_project_token != "")
}

# Lets App Runner pull from the private ECR repository.
resource "aws_iam_role" "apprunner_ecr_access" {
  count = var.create_service ? 1 : 0

  name = "${var.site_repo}-apprunner-ecr-access"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "build.apprunner.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "apprunner_ecr_access" {
  count = var.create_service ? 1 : 0

  role       = aws_iam_role.apprunner_ecr_access[0].name
  policy_arn = "arn:${local.partition}:iam::aws:policy/service-role/AWSAppRunnerServicePolicyForECRAccess"
}

# Optional: the PostHog token for server logs, kept in Secrets Manager and
# handed to the container as an environment variable.
resource "aws_secretsmanager_secret" "posthog" {
  count = local.posthog_enabled ? 1 : 0

  name                    = "${var.site_repo}/posthog-project-token"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "posthog" {
  count = local.posthog_enabled ? 1 : 0

  secret_id     = aws_secretsmanager_secret.posthog[0].id
  secret_string = var.posthog_project_token
}

# The running container's role: only needed to read that secret.
resource "aws_iam_role" "apprunner_instance" {
  count = local.posthog_enabled ? 1 : 0

  name = "${var.site_repo}-apprunner-instance"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "tasks.apprunner.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "apprunner_instance" {
  count = local.posthog_enabled ? 1 : 0

  name = "read-posthog-secret"
  role = aws_iam_role.apprunner_instance[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "secretsmanager:GetSecretValue"
      Resource = aws_secretsmanager_secret.posthog[0].arn
    }]
  })
}

resource "aws_apprunner_service" "site" {
  count = var.create_service ? 1 : 0

  service_name = var.site_repo

  source_configuration {
    auto_deployments_enabled = false

    authentication_configuration {
      access_role_arn = aws_iam_role.apprunner_ecr_access[0].arn
    }

    image_repository {
      image_identifier      = "${aws_ecr_repository.this["site"].repository_url}:latest"
      image_repository_type = "ECR"

      image_configuration {
        # The server image listens on 0.0.0.0:8080 (HTTP_ADDR in its Dockerfile).
        port = "8080"
        runtime_environment_variables = {
          RUST_LOG          = "info"
          OTEL_SERVICE_NAME = var.site_repo
        }
        runtime_environment_secrets = local.posthog_enabled ? {
          POSTHOG_PROJECT_TOKEN = aws_secretsmanager_secret.posthog[0].arn
        } : {}
      }
    }
  }

  instance_configuration {
    cpu               = var.cpu
    memory            = var.memory
    instance_role_arn = local.posthog_enabled ? aws_iam_role.apprunner_instance[0].arn : null
  }

  health_check_configuration {
    protocol = "HTTP"
    path     = "/"
  }

  # The ECR access role must be usable before App Runner tries to pull.
  depends_on = [aws_iam_role_policy_attachment.apprunner_ecr_access]
}
