data "aws_ec2_managed_prefix_list" "cloudfront" { name = "com.amazonaws.global.cloudfront.origin-facing" }

# Rules are separate resources (not inline blocks) because the ALB, app and data groups refer to each other.
# Egress is limited to what each tier uses (SM-024): the ALB only reaches the web tasks; the tasks reach the data
# tier, each other and HTTPS. Terraform removes AWS's default allow-all egress rule from groups it creates.

# The load balancer only accepts traffic from CloudFront, plus a shared secret header (see edge.tf).
resource "aws_security_group" "alb" {
  name        = "${local.name}-alb"
  description = "Load balancer: HTTPS from CloudFront only"
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "alb_from_cloudfront" {
  security_group_id = aws_security_group.alb.id
  description       = "From CloudFront origin-facing addresses only"
  ip_protocol       = "tcp"
  # 443 with a domain; 80 without one (edge.tf, aws_lb_listener.http).
  from_port      = local.custom_domain ? 443 : 80
  to_port        = local.custom_domain ? 443 : 80
  prefix_list_id = data.aws_ec2_managed_prefix_list.cloudfront.id
}

resource "aws_vpc_security_group_egress_rule" "alb_to_web" {
  security_group_id            = aws_security_group.alb.id
  description                  = "To the web tasks only"
  ip_protocol                  = "tcp"
  from_port                    = 3000
  to_port                      = 3000
  referenced_security_group_id = aws_security_group.app.id
}

resource "aws_security_group" "app" {
  name        = "${local.name}-app"
  description = "ECS tasks: web, api, worker and migrate"
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "app_from_alb" {
  security_group_id            = aws_security_group.app.id
  description                  = "ALB to web"
  ip_protocol                  = "tcp"
  from_port                    = 3000
  to_port                      = 3000
  referenced_security_group_id = aws_security_group.alb.id
}

resource "aws_vpc_security_group_ingress_rule" "app_self" {
  security_group_id            = aws_security_group.app.id
  description                  = "Service Connect between web, api and worker"
  ip_protocol                  = "tcp"
  from_port                    = 0
  to_port                      = 65535
  referenced_security_group_id = aws_security_group.app.id
}

resource "aws_vpc_security_group_egress_rule" "app_self" {
  security_group_id            = aws_security_group.app.id
  description                  = "Service Connect between web, api and worker"
  ip_protocol                  = "tcp"
  from_port                    = 0
  to_port                      = 65535
  referenced_security_group_id = aws_security_group.app.id
}

resource "aws_vpc_security_group_egress_rule" "app_postgres" {
  security_group_id            = aws_security_group.app.id
  description                  = "Postgres"
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  referenced_security_group_id = aws_security_group.data.id
}

resource "aws_vpc_security_group_egress_rule" "app_redis" {
  security_group_id            = aws_security_group.app.id
  description                  = "Redis"
  ip_protocol                  = "tcp"
  from_port                    = 6379
  to_port                      = 6379
  referenced_security_group_id = aws_security_group.data.id
}

# HTTPS out (through the NAT gateway, or directly from a public IP when nat_gateway = false): Anthropic, Cloudflare Turnstile, and the AWS APIs (SES, CloudFront, ECR, Secrets
# Manager, CloudWatch Logs). Destinations are hostnames whose addresses change, so this cannot be narrowed by CIDR;
# narrowing it further needs VPC endpoints plus an egress proxy, not worth it at this size. DNS to the VPC resolver
# is not filtered by security groups.
#trivy:ignore:AWS-0104
resource "aws_vpc_security_group_egress_rule" "app_https" {
  security_group_id = aws_security_group.app.id
  description       = "HTTPS to third-party and AWS APIs"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_security_group" "data" {
  name        = "${local.name}-data"
  description = "RDS and ElastiCache: reachable from the app tasks only"
  vpc_id      = aws_vpc.main.id
  ingress {
    description     = "Postgres from app"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.app.id]
  }
  ingress {
    description     = "Redis from app"
    from_port       = 6379
    to_port         = 6379
    protocol        = "tcp"
    security_groups = [aws_security_group.app.id]
  }
}
