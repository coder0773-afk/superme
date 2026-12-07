variable "env" {
  description = "staging or production"
  type        = string
}
variable "region" {
  type    = string
  default = "ap-south-1"
}
variable "domain" {
  description = "Public site domain, e.g. superme.in"
  type        = string
}
variable "route53_zone_id" {
  description = "Hosted zone for the domain"
  type        = string
}
variable "image_tag" {
  description = "Container image tag to deploy (the git SHA)"
  type        = string
}
variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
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
