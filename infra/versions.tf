terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }

  # State is kept in a local file (terraform.tfstate, gitignored). Don't
  # delete it: it's Terraform's record of what it created. To move it to S3
  # later, add a `backend "s3"` block here and run `terraform init -migrate-state`.
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project   = var.site_repo
      ManagedBy = "terraform"
    }
  }
}

# CloudFront only accepts certificates from us-east-1, whatever var.region is.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = {
      Project   = var.site_repo
      ManagedBy = "terraform"
    }
  }
}

# DNS for the custom domain (domain.tf). The token only needs DNS edit and
# zone read on the one zone; see README, Custom domain. Falls back to the
# CLOUDFLARE_API_TOKEN environment variable when not set in terraform.tfvars.
provider "cloudflare" {
  api_token = var.cloudflare_api_token != "" ? var.cloudflare_api_token : null
}

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id
  partition  = data.aws_partition.current.partition
  registry   = "${local.account_id}.dkr.ecr.${var.region}.amazonaws.com"
}
