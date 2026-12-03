# GitHub Actions authenticates to AWS with OpenID Connect: no AWS keys are
# stored in GitHub. Each repo gets its own role, which only workflows running
# on that repo's main branch can assume.

resource "aws_iam_openid_connect_provider" "github" {
  count = var.create_github_oidc_provider ? 1 : 0

  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_openid_connect_provider" "github" {
  count = var.create_github_oidc_provider ? 0 : 1

  url = "https://token.actions.githubusercontent.com"
}

locals {
  github_oidc_arn = var.create_github_oidc_provider ? aws_iam_openid_connect_provider.github[0].arn : data.aws_iam_openid_connect_provider.github[0].arn

  # Roles, keyed like local.ecr_repos.
  github_roles = {
    server = { repo = var.server_repo, name = "${var.server_repo}-github-publisher" }
    site   = { repo = var.site_repo, name = "${var.site_repo}-github-deployer" }
  }
}

data "aws_iam_policy_document" "github_trust" {
  for_each = local.github_roles

  statement {
    # TagSession: aws-actions/configure-aws-credentials attaches session tags
    # (repo, workflow, commit, ...) when it assumes the role, and AWS rejects
    # the whole sign-in unless the trust policy allows tagging too.
    actions = ["sts:AssumeRoleWithWebIdentity", "sts:TagSession"]

    principals {
      type        = "Federated"
      identifiers = [local.github_oidc_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    # Only workflows on the main branch of this repo. Pull requests and other
    # branches can't assume the role.
    #
    # GitHub sends the subject in its ID-based form,
    #   repo:<owner>@<owner id>/<repo>@<repo id>:ref:refs/heads/main
    # The owner ID is pinned (it survives renames, so a new account taking an
    # old name can't match); the repo ID is a wildcard, since only this owner
    # can create repos under it. The older name-only form is accepted too.
    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values = [
        "repo:${var.github_owner}@${var.github_owner_id}/${each.value.repo}@*:ref:refs/heads/main",
        "repo:${var.github_owner}/${each.value.repo}:ref:refs/heads/main",
      ]
    }
  }
}

resource "aws_iam_role" "github" {
  for_each = local.github_roles

  name               = each.value.name
  assume_role_policy = data.aws_iam_policy_document.github_trust[each.key].json
}

locals {
  ecr_push_actions = [
    "ecr:BatchCheckLayerAvailability",
    "ecr:BatchGetImage",
    "ecr:GetDownloadUrlForLayer",
    "ecr:InitiateLayerUpload",
    "ecr:UploadLayerPart",
    "ecr:CompleteLayerUpload",
    "ecr:PutImage",
  ]
  ecr_pull_actions = [
    "ecr:BatchCheckLayerAvailability",
    "ecr:BatchGetImage",
    "ecr:GetDownloadUrlForLayer",
  ]
}

# Server workflow: push the server image.
data "aws_iam_policy_document" "server_publisher" {
  statement {
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  statement {
    actions   = local.ecr_push_actions
    resources = [aws_ecr_repository.this["server"].arn]
  }
}

resource "aws_iam_role_policy" "server_publisher" {
  name   = "publish-server-image"
  role   = aws_iam_role.github["server"].id
  policy = data.aws_iam_policy_document.server_publisher.json
}

# Site workflow: pull the server image, push the site image, deploy.
data "aws_iam_policy_document" "site_deployer" {
  statement {
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  statement {
    actions   = local.ecr_pull_actions
    resources = [aws_ecr_repository.this["server"].arn]
  }
  statement {
    actions   = local.ecr_push_actions
    resources = [aws_ecr_repository.this["site"].arn]
  }
  # Deploy to the Lightsail container service. Lightsail ARNs use generated
  # IDs rather than names, so this covers container services in this region
  # (there's only the one).
  statement {
    actions   = ["lightsail:CreateContainerServiceDeployment"]
    resources = ["arn:${local.partition}:lightsail:${var.region}:${local.account_id}:ContainerService/*"]
  }
  # Read-only status calls, which don't support resource-level permissions.
  statement {
    actions = [
      "lightsail:GetContainerServices",
      "lightsail:GetContainerServiceDeployments",
    ]
    resources = ["*"]
  }

  # Publishing blog posts (publish-content.yml): upload to the content bucket
  # and refresh the CDN.
  dynamic "statement" {
    for_each = local.use_content ? [1] : []
    content {
      actions   = ["s3:ListBucket"]
      resources = [aws_s3_bucket.content[0].arn]
    }
  }
  dynamic "statement" {
    for_each = local.use_content ? [1] : []
    content {
      actions   = ["s3:PutObject", "s3:DeleteObject"]
      resources = ["${aws_s3_bucket.content[0].arn}/*"]
    }
  }
  dynamic "statement" {
    for_each = local.use_content ? [1] : []
    content {
      actions   = ["cloudfront:CreateInvalidation"]
      resources = [aws_cloudfront_distribution.content[0].arn]
    }
  }
}

resource "aws_iam_role_policy" "site_deployer" {
  name   = "build-and-deploy-site"
  role   = aws_iam_role.github["site"].id
  policy = data.aws_iam_policy_document.site_deployer.json
}
