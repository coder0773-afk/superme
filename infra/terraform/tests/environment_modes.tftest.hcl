# Plans and applies the configuration against a mock AWS provider (no credentials; nothing is created anywhere) and checks what each
# environment mode creates. Run: terraform init -backend=false && terraform test
#
# Low-cost staging (no domain, no NAT) must not leak into production, and production must refuse to plan without a
# domain or NAT.

mock_provider "aws" {
  override_data {
    target = data.aws_availability_zones.available
    values = { names = ["ap-south-1a", "ap-south-1b", "ap-south-1c"] }
  }
  override_data {
    target = data.aws_caller_identity.current
    values = { account_id = "123456789012" }
  }
  override_data {
    target = data.aws_iam_policy_document.ecs_assume
    values = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
  # The provider validates ARNs that other resources refer to; mocks would otherwise be random strings.
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:ap-south-1:123456789012:mock" }
  }
  mock_resource "aws_service_discovery_http_namespace" {
    defaults = { arn = "arn:aws:servicediscovery:ap-south-1:123456789012:namespace/ns-mock" }
  }
  mock_resource "aws_secretsmanager_secret" {
    defaults = { arn = "arn:aws:secretsmanager:ap-south-1:123456789012:secret:mock" }
  }
  mock_resource "aws_db_instance" {
    defaults = {
      arn                = "arn:aws:rds:ap-south-1:123456789012:db:mock"
      master_user_secret = [{ secret_arn = "arn:aws:secretsmanager:ap-south-1:123456789012:secret:rds-mock", kms_key_id = "", secret_status = "active" }]
    }
  }
  mock_resource "aws_lb" {
    defaults = { arn = "arn:aws:elasticloadbalancing:ap-south-1:123456789012:loadbalancer/app/mock/1", dns_name = "mock-1.ap-south-1.elb.amazonaws.com" }
  }
  mock_resource "aws_lb_target_group" {
    defaults = { arn = "arn:aws:elasticloadbalancing:ap-south-1:123456789012:targetgroup/mock/1" }
  }
  mock_resource "aws_lb_listener" {
    defaults = { arn = "arn:aws:elasticloadbalancing:ap-south-1:123456789012:listener/app/mock/1/1" }
  }
  mock_resource "aws_acm_certificate_validation" {
    defaults = { certificate_arn = "arn:aws:acm:ap-south-1:123456789012:certificate/mock" }
  }
  mock_resource "aws_cloudfront_distribution" {
    defaults = { arn = "arn:aws:cloudfront::123456789012:distribution/MOCK", domain_name = "d111111abcdef8.cloudfront.net" }
  }
  mock_resource "aws_sesv2_email_identity" {
    defaults = { arn = "arn:aws:ses:ap-south-1:123456789012:identity/mock" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/mock" }
  }
  mock_resource "aws_ecr_repository" {
    defaults = { arn = "arn:aws:ecr:ap-south-1:123456789012:repository/mock", repository_url = "123456789012.dkr.ecr.ap-south-1.amazonaws.com/mock" }
  }
  mock_resource "aws_ecs_cluster" {
    defaults = { arn = "arn:aws:ecs:ap-south-1:123456789012:cluster/mock" }
  }
  mock_resource "aws_ecs_task_definition" {
    defaults = { arn = "arn:aws:ecs:ap-south-1:123456789012:task-definition/mock:1" }
  }
}
mock_provider "aws" {
  alias = "us_east_1"
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:us-east-1:123456789012:mock" }
  }
  mock_resource "aws_wafv2_regex_pattern_set" {
    defaults = { arn = "arn:aws:wafv2:us-east-1:123456789012:global/regexpatternset/mock/1" }
  }
  mock_resource "aws_wafv2_web_acl" {
    defaults = { arn = "arn:aws:wafv2:us-east-1:123456789012:global/webacl/mock/1" }
  }
  mock_resource "aws_acm_certificate_validation" {
    defaults = { certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/mock" }
  }
}
mock_provider "random" {
  mock_resource "random_password" {
    defaults = { result = "mockmockmockmockmockmockmockmockmockmock" }
  }
}

# The real provider knows each certificate's validation record names at plan time (edge.tf keys a for_each on
# them); the mock does not, so supply them here.
override_resource {
  target          = aws_acm_certificate.edge
  override_during = plan
  values = {
    arn                       = "arn:aws:acm:us-east-1:123456789012:certificate/edge"
    domain_validation_options = [{ domain_name = "superme.example", resource_record_name = "_a.superme.example.", resource_record_type = "CNAME", resource_record_value = "_a.acm-validations.aws." }]
  }
}
override_resource {
  target          = aws_acm_certificate.alb
  override_during = plan
  values = {
    arn                       = "arn:aws:acm:ap-south-1:123456789012:certificate/alb"
    domain_validation_options = [{ domain_name = "origin.superme.example", resource_record_name = "_b.origin.superme.example.", resource_record_type = "CNAME", resource_record_value = "_b.acm-validations.aws." }]
  }
}

variables {
  image_tag                = "0123456789abcdef0123456789abcdef01234567"
  alarm_email              = "alerts@example.com"
  github_repository        = "example/superme"
  github_oidc_provider_arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"
  tf_state_bucket          = "example-state"
}

run "staging_without_domain_or_nat" {
  command = apply
  variables {
    env              = "staging"
    domain           = ""
    route53_zone_id  = ""
    ses_sender_email = "tester@example.com"
    nat_gateway      = false
  }

  assert {
    condition     = length(aws_nat_gateway.main) == 0 && length(aws_eip.nat) == 0
    error_message = "No NAT gateway without nat_gateway."
  }
  assert {
    condition     = alltrue([for rt in aws_route_table.private : length(rt.route) == 0])
    error_message = "Private subnets (data tier) must have no route out without NAT."
  }
  assert {
    condition     = alltrue([for s in [aws_ecs_service.api, aws_ecs_service.worker, aws_ecs_service.web] : s.network_configuration[0].assign_public_ip])
    error_message = "Without NAT every service needs a public IP to reach ECR and the APIs."
  }
  assert {
    condition     = length(aws_acm_certificate.edge) == 0 && length(aws_acm_certificate.alb) == 0 && length(aws_route53_record.site) == 0 && length(aws_route53_record.origin) == 0
    error_message = "No certificates or DNS records without a domain."
  }
  assert {
    condition     = length(aws_lb_listener.https) == 0 && length(aws_lb_listener.http) == 1
    error_message = "Without a domain the load balancer listens on HTTP only."
  }
  assert {
    condition     = aws_vpc_security_group_ingress_rule.alb_from_cloudfront.from_port == 80 && aws_vpc_security_group_ingress_rule.alb_from_cloudfront.to_port == 80
    error_message = "The load balancer must accept CloudFront on 80 only."
  }
  assert {
    condition     = aws_cloudfront_distribution.main.viewer_certificate[0].cloudfront_default_certificate && length(aws_cloudfront_distribution.main.aliases) == 0
    error_message = "Without a domain CloudFront uses its own certificate and no alias."
  }
  assert {
    condition     = one(aws_cloudfront_distribution.main.origin).custom_origin_config[0].origin_protocol_policy == "http-only"
    error_message = "The origin must be HTTP without a domain."
  }
  assert {
    condition     = length(aws_sesv2_email_identity.sender) == 1 && length(aws_sesv2_email_identity.domain) == 0 && length(aws_route53_record.dkim) == 0
    error_message = "Without a domain SES uses one sender address."
  }
  # The origin header and WAF stay on in this mode.
  assert {
    condition     = length(aws_lb_listener_rule.from_cloudfront.condition) == 1
    error_message = "The secret-header rule must still guard the load balancer."
  }
}

run "staging_free_tier_sizes" {
  command = apply
  variables {
    env                      = "staging"
    ses_sender_email         = "tester@example.com"
    nat_gateway              = false
    db_instance_class        = "db.t4g.micro"
    db_allocated_storage     = 20
    db_max_allocated_storage = 0
    db_performance_insights  = false
  }

  assert {
    condition     = aws_db_instance.main.instance_class == "db.t4g.micro" && aws_db_instance.main.allocated_storage == 20 && aws_db_instance.main.max_allocated_storage == 0
    error_message = "The free-tier database settings must reach the instance."
  }
  assert {
    condition     = !aws_db_instance.main.performance_insights_enabled
    error_message = "Performance Insights off when asked."
  }
  assert {
    # publicly_accessible is not set in data.tf, so AWS's default (false) applies; the mock leaves it null.
    condition     = aws_db_instance.main.storage_encrypted && !coalesce(aws_db_instance.main.publicly_accessible, false)
    error_message = "The database stays encrypted and private in every mode."
  }
}

run "production_keeps_domain_https_and_nat" {
  # Plan only: every value checked here is known at plan time.
  command = plan
  variables {
    env               = "production"
    domain            = "superme.example"
    route53_zone_id   = "Z0000000000000000000"
    db_instance_class = "db.t4g.medium"
  }
  assert {
    condition     = length(aws_nat_gateway.main) == 2
    error_message = "Production has a NAT gateway per AZ."
  }
  assert {
    condition     = alltrue([for s in [aws_ecs_service.api, aws_ecs_service.worker, aws_ecs_service.web] : !s.network_configuration[0].assign_public_ip])
    error_message = "Production tasks have no public IP."
  }
  assert {
    condition     = length(aws_lb_listener.https) == 1 && length(aws_lb_listener.http) == 0
    error_message = "Production listens on HTTPS only."
  }
  assert {
    condition     = aws_vpc_security_group_ingress_rule.alb_from_cloudfront.from_port == 443
    error_message = "Production accepts CloudFront on 443 only."
  }
  assert {
    condition     = one(aws_cloudfront_distribution.main.origin).custom_origin_config[0].origin_protocol_policy == "https-only"
    error_message = "Production reaches the origin over HTTPS."
  }
  assert {
    condition     = aws_cloudfront_distribution.main.viewer_certificate[0].minimum_protocol_version == "TLSv1.2_2021" && !aws_cloudfront_distribution.main.viewer_certificate[0].cloudfront_default_certificate
    error_message = "Production uses its own certificate with TLS 1.2 or later."
  }
  assert {
    condition     = contains(aws_cloudfront_distribution.main.aliases, "superme.example")
    error_message = "Production serves its domain."
  }
  assert {
    condition     = length(aws_sesv2_email_identity.domain) == 1 && length(aws_sesv2_email_identity.sender) == 0 && length(aws_route53_record.dkim) == 3
    error_message = "Production sends from its DKIM-signed domain."
  }
  assert {
    condition     = aws_db_instance.main.deletion_protection && aws_db_instance.main.performance_insights_enabled
    error_message = "Production keeps deletion protection and Performance Insights."
  }
}

run "production_refuses_no_domain" {
  command = plan
  variables {
    env              = "production"
    domain           = ""
    ses_sender_email = "tester@example.com"
  }
  expect_failures = [var.domain]
}

run "production_refuses_no_nat" {
  command = plan
  variables {
    env             = "production"
    domain          = "superme.example"
    route53_zone_id = "Z0000000000000000000"
    nat_gateway     = false
  }
  expect_failures = [var.nat_gateway]
}

run "no_domain_needs_a_sender" {
  command = plan
  variables {
    env    = "staging"
    domain = ""
  }
  expect_failures = [var.ses_sender_email]
}

run "domain_needs_a_zone" {
  command = plan
  variables {
    env    = "staging"
    domain = "staging.superme.example"
  }
  expect_failures = [var.route53_zone_id]
}
