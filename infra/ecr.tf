# Image repositories: one for the server (published by rust_http_server's
# workflow) and one for the site (built on top of it by this repo's workflow).

locals {
  ecr_repos = {
    server = var.server_repo
    site   = var.site_repo
  }
}

resource "aws_ecr_repository" "this" {
  for_each = local.ecr_repos

  name = each.value
  # `latest` is moved on every push; every image is also tagged with its commit SHA.
  image_tag_mutability = "MUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each = aws_ecr_repository.this

  repository = each.value.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the 20 most recent images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 20
      }
      action = { type = "expire" }
    }]
  })
}
