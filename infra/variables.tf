variable "region" {
  description = "AWS region for ECR and App Runner (App Runner is only available in some regions)."
  type        = string
  default     = "us-east-1"
}

variable "github_owner" {
  description = "GitHub user or organisation that owns both repos."
  type        = string
  default     = "Pogo-2"
}

variable "github_owner_id" {
  description = "Numeric ID of the GitHub owner. GitHub includes it in the OIDC subject (repo:<owner>@<id>/...); it never changes, even if the owner is renamed."
  type        = string
  default     = "30919938"
}

variable "site_repo" {
  description = "GitHub repo of the site. Also used as the ECR repository and App Runner service name."
  type        = string
  default     = "personal-site"
}

variable "server_repo" {
  description = "GitHub repo of the server. Also used as its ECR repository name."
  type        = string
  default     = "rust_http_server"
}

variable "create_github_oidc_provider" {
  description = "Create the GitHub Actions OIDC provider. An AWS account can only have one; set to false if it already exists."
  type        = bool
  default     = true
}

variable "create_service" {
  description = "Create the App Runner service. Leave false until the first site image has been pushed to ECR (see README, Deployment)."
  type        = bool
  default     = false
}

variable "cpu" {
  description = "App Runner vCPU units per instance (256 = 0.25 vCPU)."
  type        = string
  default     = "256"
}

variable "memory" {
  description = "App Runner memory per instance in MB."
  type        = string
  default     = "512"
}

variable "posthog_project_token" {
  description = "Optional PostHog project token (phc_...) for server logs. Stored in Secrets Manager. Note it's also kept in the local Terraform state."
  type        = string
  default     = ""
  sensitive   = true
}
