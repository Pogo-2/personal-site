# The Lightsail container service that runs the site image. Created once
# var.create_service is true.
#
# Terraform creates the service; the GitHub workflow deploys each new image to
# it (a Lightsail "deployment": image + port + health check). That keeps one
# source of truth for what's running, so Terraform and CI never fight over it.
#
# (This replaces AWS App Runner, which closed to new customers in April 2026.)

resource "aws_lightsail_container_service" "site" {
  count = var.create_service ? 1 : 0

  name  = var.site_repo
  power = var.power
  scale = var.scale

  # Lets the service pull images from the private ECR repository (see the
  # repository policy below).
  private_registry_access {
    ecr_image_puller_role {
      is_active = true
    }
  }

  # Your own domain, once its certificate has been issued (domain.tf).
  dynamic "public_domain_names" {
    for_each = local.attach_domain ? [1] : []
    content {
      certificate {
        certificate_name = aws_lightsail_certificate.site[0].name
        domain_names     = local.site_hostnames
      }
    }
  }
}

# Allow the service's pull role to read the site's ECR repository.
data "aws_iam_policy_document" "lightsail_ecr_pull" {
  count = var.create_service ? 1 : 0

  statement {
    sid     = "AllowLightsailPull"
    actions = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"]

    principals {
      type        = "AWS"
      identifiers = [aws_lightsail_container_service.site[0].private_registry_access[0].ecr_image_puller_role[0].principal_arn]
    }
  }
}

resource "aws_ecr_repository_policy" "site_lightsail_pull" {
  count = var.create_service ? 1 : 0

  repository = aws_ecr_repository.this["site"].name
  policy     = data.aws_iam_policy_document.lightsail_ecr_pull[0].json
}
