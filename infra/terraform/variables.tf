variable "env" {
  description = "staging or production"
  type        = string
}
variable "region" {
  type    = string
  default = "ap-south-1"
}
variable "domain" {
  description = "Public site domain, e.g. superme.in. Empty: no custom domain; the site is served on CloudFront's own https://<id>.cloudfront.net address (staging without a domain; see docs/ops/STAGING_SETUP.md)."
  type        = string
  default     = ""
  validation {
    # Without a domain the CloudFront-to-load-balancer hop is plain HTTP (edge.tf): never for production.
    condition     = var.env != "production" || var.domain != ""
    error_message = "Production needs a domain."
  }
}
variable "route53_zone_id" {
  description = "Hosted zone for the domain. Required when domain is set; ignored otherwise."
  type        = string
  default     = ""
  validation {
    condition     = var.domain == "" || var.route53_zone_id != ""
    error_message = "route53_zone_id is required when domain is set."
  }
}
variable "ses_sender_email" {
  description = "Without a domain only: the one address sign-in emails are sent from. SES emails it a verification link that must be clicked before anything can be sent."
  type        = string
  default     = ""
  validation {
    condition     = var.domain != "" || can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.ses_sender_email))
    error_message = "Set ses_sender_email to a real address when domain is empty."
  }
}
variable "nat_gateway" {
  description = "true: app tasks run in private subnets and reach the internet through NAT (production). false: no NAT gateway, to save its fixed cost; app tasks run in the public subnets with a public IP, still accepting inbound traffic only from the load balancer (security.tf). The database and Redis stay private either way."
  type        = bool
  default     = true
  validation {
    condition     = var.env != "production" || var.nat_gateway
    error_message = "Production keeps its tasks in private subnets behind NAT."
  }
}
variable "image_tag" {
  description = "Container image tag to deploy (the git SHA)"
  type        = string
}
variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
}
variable "db_allocated_storage" {
  description = "Initial RDS storage in GB (the RDS free tier covers 20)."
  type        = number
  default     = 50
}
variable "db_max_allocated_storage" {
  description = "RDS storage autoscaling ceiling in GB; 0 turns autoscaling off."
  type        = number
  default     = 500
}
variable "db_performance_insights" {
  description = "RDS Performance Insights (not available on every micro instance class)."
  type        = bool
  default     = true
}
variable "db_multi_az" {
  type    = bool
  default = true
}
variable "redis_node_type" {
  type    = string
  default = "cache.t4g.small"
}
variable "web_count" {
  type    = number
  default = 2
}
variable "api_count" {
  type    = number
  default = 2
}
variable "worker_count" {
  type    = number
  default = 1
}
variable "max_tasks" {
  description = "Autoscaling ceiling for web and api"
  type        = number
  default     = 10
}
variable "ai_model" {
  type    = string
  default = "claude-haiku-5-5"
}
variable "alarm_email" {
  description = "Where CloudWatch alarms are sent"
  type        = string
}
variable "waf_count_mode" {
  description = "Run the WAF's managed rule groups and custom blocking rules in Count mode: requests are counted and sampled but not blocked (SM-016). Use on staging to measure false positives before blocking."
  type        = bool
  default     = false
}
variable "github_repository" {
  description = "GitHub repository allowed to deploy, as owner/name (SM-017)."
  type        = string
  validation {
    condition     = can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", var.github_repository))
    error_message = "Use owner/name, for example acme/superme."
  }
}
variable "github_oidc_provider_arn" {
  description = "ARN of this account's OIDC provider for token.actions.githubusercontent.com (created once per account; infra/README.md)."
  type        = string
}
variable "tf_state_bucket" {
  description = "Name of the S3 bucket holding Terraform state; the deploy role may read and write it (SM-017)."
  type        = string
}
