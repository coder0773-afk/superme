locals {
  # Empty domain: staging without a domain (variables.tf). The site is served on CloudFront's own address.
  custom_domain = var.domain != ""
  # What CloudFront connects to: origin.<domain> over HTTPS, or the load balancer's own name over HTTP.
  origin_host = local.custom_domain ? "origin.${var.domain}" : aws_lb.main.dns_name
}

# ---- TLS (custom domain only) ----
resource "aws_acm_certificate" "edge" {
  count             = local.custom_domain ? 1 : 0
  provider          = aws.us_east_1
  domain_name       = var.domain
  validation_method = "DNS"
  lifecycle { create_before_destroy = true }
}

resource "aws_acm_certificate" "alb" {
  count             = local.custom_domain ? 1 : 0
  domain_name       = "origin.${var.domain}"
  validation_method = "DNS"
  lifecycle { create_before_destroy = true }
}

resource "aws_route53_record" "cert" {
  for_each = local.custom_domain ? { for o in concat(tolist(aws_acm_certificate.edge[0].domain_validation_options), tolist(aws_acm_certificate.alb[0].domain_validation_options)) : o.domain_name => o } : {}
  zone_id  = var.route53_zone_id
  name     = each.value.resource_record_name
  type     = each.value.resource_record_type
  records  = [each.value.resource_record_value]
  ttl      = 300
}

resource "aws_acm_certificate_validation" "edge" {
  count                   = local.custom_domain ? 1 : 0
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.edge[0].arn
  validation_record_fqdns = [for r in aws_route53_record.cert : r.fqdn]
}

resource "aws_acm_certificate_validation" "alb" {
  count                   = local.custom_domain ? 1 : 0
  certificate_arn         = aws_acm_certificate.alb[0].arn
  validation_record_fqdns = [for r in aws_route53_record.cert : r.fqdn]
}

moved {
  from = aws_acm_certificate.edge
  to   = aws_acm_certificate.edge[0]
}
moved {
  from = aws_acm_certificate.alb
  to   = aws_acm_certificate.alb[0]
}
moved {
  from = aws_acm_certificate_validation.edge
  to   = aws_acm_certificate_validation.edge[0]
}
moved {
  from = aws_acm_certificate_validation.alb
  to   = aws_acm_certificate_validation.alb[0]
}

# ---- Load balancer (origin) ----
resource "random_password" "origin_header" {
  length  = 40
  special = false
}

# Internet-facing by design: it is CloudFront's origin. Only CloudFront addresses reach it (security.tf) and only
# with the origin header (listener rule below).
#trivy:ignore:AWS-0053
resource "aws_lb" "main" {
  name                       = local.name
  load_balancer_type         = "application"
  subnets                    = aws_subnet.public[*].id
  security_groups            = [aws_security_group.alb.id]
  drop_invalid_header_fields = true
  idle_timeout               = 60
}

resource "aws_lb_target_group" "web" {
  name        = "${local.name}-web"
  port        = 3000
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.main.id
  health_check {
    # Web-only liveness (SM-012): no API, database or Redis call, so a data-tier blip does not replace every web
    # task. Deep readiness stays at /api/v1/health for alarms and the deploy smoke test.
    path                = "/api/healthz"
    matcher             = "200"
    interval            = 15
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
  deregistration_delay = 20
}

resource "aws_lb_listener" "https" {
  count             = local.custom_domain ? 1 : 0
  load_balancer_arn = aws_lb.main.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = aws_acm_certificate_validation.alb[0].certificate_arn
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Forbidden"
      status_code  = "403"
    }
  }
}

moved {
  from = aws_lb_listener.https
  to   = aws_lb_listener.https[0]
}

# Without a domain there is no certificate for the load balancer, so CloudFront reaches it over HTTP. Still only from
# CloudFront's addresses (security.tf) and only with the secret header (rule below), but the header and the traffic
# cross that hop unencrypted: acceptable for a staging environment with test data only, never for production.
# Production always sets a domain (envs/production.tfvars).
#trivy:ignore:AWS-0054
resource "aws_lb_listener" "http" {
  count             = local.custom_domain ? 0 : 1
  load_balancer_arn = aws_lb.main.arn
  port              = 80
  protocol          = "HTTP"
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Forbidden"
      status_code  = "403"
    }
  }
}

# Only requests carrying CloudFront's secret header reach the app.
resource "aws_lb_listener_rule" "from_cloudfront" {
  listener_arn = local.custom_domain ? aws_lb_listener.https[0].arn : aws_lb_listener.http[0].arn
  priority     = 1
  condition {
    http_header {
      http_header_name = "x-origin-verify"
      values           = [random_password.origin_header.result]
    }
  }
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.web.arn
  }
}

resource "aws_route53_record" "origin" {
  count   = local.custom_domain ? 1 : 0
  zone_id = var.route53_zone_id
  name    = "origin.${var.domain}"
  type    = "A"
  alias {
    name                   = aws_lb.main.dns_name
    zone_id                = aws_lb.main.zone_id
    evaluate_target_health = true
  }
}

moved {
  from = aws_route53_record.origin
  to   = aws_route53_record.origin[0]
}

# ---- CDN ----
data "aws_cloudfront_cache_policy" "disabled" { name = "Managed-CachingDisabled" }
data "aws_cloudfront_cache_policy" "origin_headers" { name = "Managed-UseOriginCacheControlHeaders-QueryStrings" }
data "aws_cloudfront_origin_request_policy" "all_viewer" { name = "Managed-AllViewerExceptHostHeader" }

resource "aws_cloudfront_distribution" "main" {
  enabled         = true
  is_ipv6_enabled = true
  http_version    = "http2and3"
  aliases         = local.custom_domain ? [var.domain] : []
  price_class     = "PriceClass_200"
  web_acl_id      = aws_wafv2_web_acl.edge.arn

  origin {
    origin_id   = "web"
    domain_name = local.origin_host
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = local.custom_domain ? "https-only" : "http-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
    custom_header {
      name  = "x-origin-verify"
      value = random_password.origin_header.result
    }
  }

  # Pages and profiles: cache exactly what Next.js says (ISR sets s-maxage); private pages send no-store.
  default_cache_behavior {
    target_origin_id         = "web"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD", "OPTIONS"]
    cached_methods           = ["GET", "HEAD"]
    compress                 = true
    cache_policy_id          = data.aws_cloudfront_cache_policy.origin_headers.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer.id
  }

  # The API is never cached at the edge.
  ordered_cache_behavior {
    path_pattern             = "/api/*"
    target_origin_id         = "web"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    compress                 = true
    cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer.id
  }

  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  # Without a domain: CloudFront's own *.cloudfront.net certificate. CloudFront then fixes the minimum TLS version
  # itself (it cannot be raised with the default certificate); browsers negotiate TLS 1.2 or 1.3 anyway.
  viewer_certificate {
    cloudfront_default_certificate = !local.custom_domain
    acm_certificate_arn            = local.custom_domain ? aws_acm_certificate_validation.edge[0].certificate_arn : null
    ssl_support_method             = local.custom_domain ? "sni-only" : null
    minimum_protocol_version       = local.custom_domain ? "TLSv1.2_2021" : "TLSv1"
  }
}

resource "aws_route53_record" "site" {
  for_each = local.custom_domain ? toset(["A", "AAAA"]) : toset([])
  zone_id  = var.route53_zone_id
  name     = var.domain
  type     = each.key
  alias {
    name                   = aws_cloudfront_distribution.main.domain_name
    zone_id                = aws_cloudfront_distribution.main.hosted_zone_id
    evaluate_target_health = false
  }
}

# ---- WAF: managed rules plus tight limits on sign-in and drafting ----
# Paths a browser opens a profile on: one lower-case segment, as handles are (SM-011). Pages like /privacy match too;
# the limit below is far above what a person browsing needs.
resource "aws_wafv2_regex_pattern_set" "profile_path" {
  provider = aws.us_east_1
  name     = "${local.name}-profile-path"
  scope    = "CLOUDFRONT"
  regular_expression { regex_string = "^/[a-z0-9-]{3,30}/?$" }
}

locals {
  # API path prefixes the rate rules below scope to (SM-016).
  waf_api_paths = {
    auth   = "/api/v1/auth/"
    drafts = "/api/v1/drafts"
  }
}

resource "aws_wafv2_web_acl" "edge" {
  provider = aws.us_east_1
  name     = local.name
  scope    = "CLOUDFRONT"
  default_action {
    allow {}
  }

  # SM-023: the cache-purge route is for the worker only, which reaches the web tier over Service Connect, never
  # through CloudFront. Always blocked, also in Count mode: no real visitor sends it. The route itself also refuses
  # requests that came through CloudFront (apps/web/app/api/revalidate/route.ts).
  rule {
    name     = "block-internal-routes"
    priority = 0
    action {
      block {}
    }
    statement {
      byte_match_statement {
        search_string         = "/api/revalidate"
        positional_constraint = "STARTS_WITH"
        field_to_match {
          uri_path {}
        }
        text_transformation {
          priority = 0
          type     = "URL_DECODE"
        }
        text_transformation {
          priority = 1
          type     = "LOWERCASE"
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "internal-routes"
      sampled_requests_enabled   = true
    }
  }

  rule {
    name     = "aws-common"
    priority = 1
    override_action {
      dynamic "none" {
        for_each = var.waf_count_mode ? [] : [1]
        content {}
      }
      dynamic "count" {
        for_each = var.waf_count_mode ? [1] : []
        content {}
      }
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesCommonRuleSet"
        # SM-016: the group blocks any body over 8 KB, and a full profile save can come close. Count it here; the
        # body-size rule below applies the 8 KB limit everywhere except the two routes that legitimately send more
        # (the API caps those at 64 KB itself).
        rule_action_override {
          name = "SizeRestrictions_BODY"
          action_to_use {
            count {}
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "common"
      sampled_requests_enabled   = true
    }
  }

  rule {
    name     = "aws-ip-reputation"
    priority = 2
    override_action {
      dynamic "none" {
        for_each = var.waf_count_mode ? [] : [1]
        content {}
      }
      dynamic "count" {
        for_each = var.waf_count_mode ? [1] : []
        content {}
      }
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesAmazonIpReputationList"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "ip-reputation"
      sampled_requests_enabled   = true
    }
  }

  # SM-016: bodies over 8 KB are blocked except on profile and draft saves.
  rule {
    name     = "body-size"
    priority = 3
    action {
      dynamic "block" {
        for_each = var.waf_count_mode ? [] : [1]
        content {}
      }
      dynamic "count" {
        for_each = var.waf_count_mode ? [1] : []
        content {}
      }
    }
    statement {
      and_statement {
        statement {
          size_constraint_statement {
            comparison_operator = "GT"
            size                = 8192
            field_to_match {
              body { oversize_handling = "MATCH" }
            }
            text_transformation {
              priority = 0
              type     = "NONE"
            }
          }
        }
        statement {
          not_statement {
            statement {
              or_statement {
                statement {
                  byte_match_statement {
                    search_string         = "/api/v1/me/profile"
                    positional_constraint = "STARTS_WITH"
                    field_to_match {
                      uri_path {}
                    }
                    text_transformation {
                      priority = 0
                      type     = "NONE"
                    }
                  }
                }
                statement {
                  byte_match_statement {
                    search_string         = local.waf_api_paths.drafts
                    positional_constraint = "STARTS_WITH"
                    field_to_match {
                      uri_path {}
                    }
                    text_transformation {
                      priority = 0
                      type     = "NONE"
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "body-size"
      sampled_requests_enabled   = true
    }
  }

  # Sign-in: 100 per 5 minutes per IP (SM-016 split this from draft writes; draft polling has its own limit below).
  rule {
    name     = "limit-auth"
    priority = 4
    action {
      dynamic "block" {
        for_each = var.waf_count_mode ? [] : [1]
        content {}
      }
      dynamic "count" {
        for_each = var.waf_count_mode ? [1] : []
        content {}
      }
    }
    statement {
      rate_based_statement {
        limit              = 100
        aggregate_key_type = "IP"
        scope_down_statement {
          byte_match_statement {
            search_string         = local.waf_api_paths.auth
            positional_constraint = "STARTS_WITH"
            field_to_match {
              uri_path {}
            }
            text_transformation {
              priority = 0
              type     = "NONE"
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "auth-rate"
      sampled_requests_enabled   = true
    }
  }

  # Draft writes (create, refine, save; anything but GET): 100 per 5 minutes per IP.
  rule {
    name     = "limit-draft-writes"
    priority = 5
    action {
      dynamic "block" {
        for_each = var.waf_count_mode ? [] : [1]
        content {}
      }
      dynamic "count" {
        for_each = var.waf_count_mode ? [1] : []
        content {}
      }
    }
    statement {
      rate_based_statement {
        limit              = 100
        aggregate_key_type = "IP"
        scope_down_statement {
          and_statement {
            statement {
              byte_match_statement {
                search_string         = local.waf_api_paths.drafts
                positional_constraint = "STARTS_WITH"
                field_to_match {
                  uri_path {}
                }
                text_transformation {
                  priority = 0
                  type     = "NONE"
                }
              }
            }
            statement {
              not_statement {
                statement {
                  byte_match_statement {
                    search_string         = "GET"
                    positional_constraint = "EXACTLY"
                    field_to_match {
                      method {}
                    }
                    text_transformation {
                      priority = 0
                      type     = "NONE"
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "draft-writes-rate"
      sampled_requests_enabled   = true
    }
  }

  # Draft polling: one person polls about 330 times in 5 minutes at most; 1,500 leaves room for several people
  # behind one carrier NAT. Tune from the staging load test (SM-016).
  rule {
    name     = "limit-draft-polling"
    priority = 6
    action {
      dynamic "block" {
        for_each = var.waf_count_mode ? [] : [1]
        content {}
      }
      dynamic "count" {
        for_each = var.waf_count_mode ? [1] : []
        content {}
      }
    }
    statement {
      rate_based_statement {
        limit              = 1500
        aggregate_key_type = "IP"
        scope_down_statement {
          and_statement {
            statement {
              byte_match_statement {
                search_string         = "${local.waf_api_paths.drafts}/"
                positional_constraint = "STARTS_WITH"
                field_to_match {
                  uri_path {}
                }
                text_transformation {
                  priority = 0
                  type     = "NONE"
                }
              }
            }
            statement {
              byte_match_statement {
                search_string         = "GET"
                positional_constraint = "EXACTLY"
                field_to_match {
                  method {}
                }
                text_transformation {
                  priority = 0
                  type     = "NONE"
                }
              }
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "draft-polling-rate"
      sampled_requests_enabled   = true
    }
  }

  # SM-011: each profile request makes the web tier ask the API whether the profile may be shown, so guessing
  # "Public link" addresses costs a database lookup per try. 1,000 per 5 minutes per IP (about 3 a second) bounds
  # that without affecting people browsing. Pages served from the CDN cache count too: WAF runs before the cache.
  rule {
    name     = "limit-profile-lookups"
    priority = 7
    action {
      dynamic "block" {
        for_each = var.waf_count_mode ? [] : [1]
        content {}
      }
      dynamic "count" {
        for_each = var.waf_count_mode ? [1] : []
        content {}
      }
    }
    statement {
      rate_based_statement {
        limit              = 1000
        aggregate_key_type = "IP"
        scope_down_statement {
          regex_pattern_set_reference_statement {
            arn = aws_wafv2_regex_pattern_set.profile_path.arn
            field_to_match {
              uri_path {}
            }
            text_transformation {
              priority = 0
              type     = "LOWERCASE"
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "profile-lookups-rate"
      sampled_requests_enabled   = true
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = local.name
    sampled_requests_enabled   = true
  }
}
