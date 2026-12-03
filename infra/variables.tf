variable "region" {
  description = "AWS region for ECR and Lightsail (must be the same region, so Lightsail can pull from ECR)."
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
  description = "GitHub repo of the site. Also used as the ECR repository and Lightsail service name."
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
  description = "Create the Lightsail container service. Keep true once created: setting it back to false makes the next apply delete the service."
  type        = bool
  default     = false
}

variable "power" {
  description = "Lightsail container size: nano (0.25 vCPU, 512 MB), micro, small, medium, large or xlarge. Sets the flat monthly price."
  type        = string
  default     = "nano"
}

variable "scale" {
  description = "Number of running copies of the container (each one billed at the power's price)."
  type        = number
  default     = 1
}

# ---- Custom domain (domain.tf) -----------------------------------------------

variable "domain_name" {
  description = "Your domain, as registered in Cloudflare (e.g. example.com). Empty = no custom domain, just the Lightsail URL."
  type        = string
  default     = ""
}

variable "enable_www" {
  description = "Also serve www.<domain_name>."
  type        = bool
  default     = true
}

variable "cloudflare_api_token" {
  description = "Cloudflare API token with Zone > DNS > Edit and Zone > Zone > Read on this domain's zone. Keep it in terraform.tfvars (gitignored)."
  type        = string
  default     = ""
  sensitive   = true
}

variable "attach_custom_domain" {
  description = "Stage 2 of the custom domain: attach the certificate to the service and point the domain at it. Set to true once the certificate shows as issued (see README, Custom domain)."
  type        = bool
  default     = false
}

variable "cloudflare_proxied" {
  description = "Put Cloudflare's proxy (orange cloud) in front of the site. Leave false until the domain works; then set Cloudflare SSL/TLS to Full (strict) and switch this on."
  type        = bool
  default     = false
}

# ---- Blog content (content.tf) ---------------------------------------------------

variable "enable_blog_content" {
  description = "Create the blog's content bucket and CDN (content.<domain_name>). Needs create_service and domain_name."
  type        = bool
  default     = false
}

variable "content_subdomain" {
  description = "Subdomain that serves the blog content."
  type        = string
  default     = "content"
}
