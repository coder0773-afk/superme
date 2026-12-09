resource "aws_ecr_repository" "repo" {
  for_each             = toset(["web", "api"])
  name                 = "superme/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration { scan_on_push = true }
}

resource "aws_ecr_lifecycle_policy" "keep" {
  for_each   = aws_ecr_repository.repo
  repository = each.value.name
  policy     = jsonencode({ rules = [{ rulePriority = 1, description = "Keep last 30 images", selection = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 30 }, action = { type = "expire" } }] })
}

resource "aws_ecs_cluster" "main" {
  name = local.name
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
  service_connect_defaults { namespace = aws_service_discovery_http_namespace.main.arn }
}

resource "aws_service_discovery_http_namespace" "main" { name = local.name }

resource "aws_cloudwatch_log_group" "app" {
  for_each          = toset(["web", "api", "worker", "migrate"])
  name              = "/superme/${var.env}/${each.key}"
  retention_in_days = 30
}

locals {
  api_image = "${aws_ecr_repository.repo["api"].repository_url}:${var.image_tag}"
  web_image = "${aws_ecr_repository.repo["web"].repository_url}:${var.image_tag}"
  db_url    = "postgres://superme@${aws_db_instance.main.address}:5432/superme"
  # Without a custom domain the site lives on CloudFront's own address (edge.tf).
  site_url   = local.custom_domain ? "https://${var.domain}" : "https://${aws_cloudfront_distribution.main.domain_name}"
  email_from = local.custom_domain ? "Super Me <hello@${var.domain}>" : "Super Me <${var.ses_sender_email}>"

  # Non-secret settings shared by the api, worker and migrate tasks.
  api_env = [
    { name = "NODE_ENV", value = "production" },
    { name = "API_PORT", value = "4000" },
    { name = "APP_ORIGIN", value = local.site_url },
    { name = "COOKIE_SECURE", value = "true" },
    { name = "DEV_EXPOSE_OTP", value = "false" },
    { name = "DATABASE_SSL", value = "true" },
    { name = "AI_MODEL", value = var.ai_model },
    { name = "EMAIL_TRANSPORT", value = "ses" },
    { name = "EMAIL_FROM", value = local.email_from },
    { name = "AWS_REGION", value = var.region },
    { name = "WEB_INTERNAL_URL", value = "http://web:3000" },
    { name = "CLOUDFRONT_DISTRIBUTION_ID", value = aws_cloudfront_distribution.main.id }
  ]
  # Each process gets only the secrets it reads (SM-040): the internet-facing API never holds the AI key or the
  # purge secret; the worker never holds the Turnstile secret. apps/api/src/config.ts requireProcessSecrets checks it.
  app_secret = { for k in ["COOKIE_SECRET", "REVALIDATE_SECRET", "REDIS_URL", "ANTHROPIC_API_KEY", "TURNSTILE_SECRET", "OTP_HMAC_KEY", "OTP_HMAC_KEY_PREVIOUS"] :
  k => { name = k, valueFrom = "${aws_secretsmanager_secret.app.arn}:${k}::" } }
  api_secrets    = [for k in ["COOKIE_SECRET", "REDIS_URL", "TURNSTILE_SECRET", "OTP_HMAC_KEY", "OTP_HMAC_KEY_PREVIOUS"] : local.app_secret[k]]
  worker_secrets = [for k in ["COOKIE_SECRET", "REDIS_URL", "REVALIDATE_SECRET", "ANTHROPIC_API_KEY", "OTP_HMAC_KEY", "OTP_HMAC_KEY_PREVIOUS"] : local.app_secret[k]]
  # The RDS-managed password secret is combined into DATABASE_URL by the entrypoint below.
  db_secrets = [
    { name = "DB_USER", valueFrom = "${aws_db_instance.main.master_user_secret[0].secret_arn}:username::" },
    { name = "DB_PASSWORD", valueFrom = "${aws_db_instance.main.master_user_secret[0].secret_arn}:password::" }
  ]
  db_url_cmd = "export DATABASE_URL=\"postgres://$DB_USER:$(node -e 'process.stdout.write(encodeURIComponent(process.env.DB_PASSWORD))')@${aws_db_instance.main.address}:5432/superme\" && exec"
  log        = { for k, g in aws_cloudwatch_log_group.app : k => { logDriver = "awslogs", options = { "awslogs-group" = g.name, "awslogs-region" = var.region, "awslogs-stream-prefix" = k } } }
}

resource "aws_ecs_task_definition" "api" {
  family                   = "${local.name}-api"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.api.arn
  runtime_platform {
    cpu_architecture        = "ARM64"
    operating_system_family = "LINUX"
  }
  container_definitions = jsonencode([{
    name         = "api", image = local.api_image, essential = true
    entryPoint   = ["sh", "-c"], command = ["${local.db_url_cmd} node dist/main.js"]
    portMappings = [{ name = "api", containerPort = 4000, protocol = "tcp", appProtocol = "http" }]
    # Liveness only (SM-013): the process answers within 4 s. Deliberately no database or Redis call, so a
    # data-tier blip does not make ECS replace every API task. ECS ignores the Dockerfile HEALTHCHECK.
    healthCheck = {
      command  = ["CMD", "node", "-e", "fetch('http://127.0.0.1:4000/health/live',{signal:AbortSignal.timeout(4000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
      interval = 15, timeout = 5, retries = 3, startPeriod = 30
    }
    environment      = local.api_env, secrets = concat(local.api_secrets, local.db_secrets)
    logConfiguration = local.log["api"]
  }])
}

resource "aws_ecs_task_definition" "worker" {
  family                   = "${local.name}-worker"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.worker.arn
  runtime_platform {
    cpu_architecture        = "ARM64"
    operating_system_family = "LINUX"
  }
  container_definitions = jsonencode([{
    name       = "worker", image = local.api_image, essential = true
    entryPoint = ["sh", "-c"], command = ["${local.db_url_cmd} node dist/worker.js"]
    # The worker has no HTTP port: it writes a heartbeat while Redis answers and every consumer runs, and this
    # check fails when the heartbeat is over 60 s old (SM-013, apps/api/src/jobs/heartbeat.ts).
    healthCheck = {
      command  = ["CMD", "node", "dist/healthcheck-worker.js"]
      interval = 30, timeout = 5, retries = 3, startPeriod = 60
    }
    environment      = local.api_env, secrets = concat(local.worker_secrets, local.db_secrets)
    logConfiguration = local.log["worker"]
  }])
}

# One-off task run by the deploy pipeline before new code goes live.
resource "aws_ecs_task_definition" "migrate" {
  family                   = "${local.name}-migrate"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.migrate.arn
  runtime_platform {
    cpu_architecture        = "ARM64"
    operating_system_family = "LINUX"
  }
  container_definitions = jsonencode([{
    name             = "migrate", image = local.api_image, essential = true
    entryPoint       = ["sh", "-c"], command = ["${local.db_url_cmd} node node_modules/@superme/db/dist/migrate.js"]
    environment      = [{ name = "DATABASE_SSL", value = "true" }], secrets = local.db_secrets
    logConfiguration = local.log["migrate"]
  }])
}

resource "aws_ecs_task_definition" "web" {
  family                   = "${local.name}-web"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.web.arn
  runtime_platform {
    cpu_architecture        = "ARM64"
    operating_system_family = "LINUX"
  }
  container_definitions = jsonencode([{
    name         = "web", image = local.web_image, essential = true
    portMappings = [{ name = "web", containerPort = 3000, protocol = "tcp", appProtocol = "http" }]
    environment = [
      { name = "NODE_ENV", value = "production" },
      { name = "API_INTERNAL_URL", value = "http://api:4000" },
      { name = "NEXT_PUBLIC_SITE_URL", value = local.site_url }
    ]
    secrets          = [{ name = "REVALIDATE_SECRET", valueFrom = "${aws_secretsmanager_secret.app.arn}:REVALIDATE_SECRET::" }]
    logConfiguration = local.log["web"]
  }])
}

resource "aws_ecs_service" "api" {
  name            = "api"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.api.arn
  desired_count   = var.api_count
  launch_type     = "FARGATE"
  network_configuration {
    subnets          = local.task_subnets
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = local.task_assign_public_ip
  }
  service_connect_configuration {
    enabled = true
    service {
      port_name = "api"
      client_alias {
        port     = 4000
        dns_name = "api"
      }
    }
  }
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  lifecycle { ignore_changes = [desired_count] }
}

resource "aws_ecs_service" "worker" {
  name            = "worker"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.worker.arn
  desired_count   = var.worker_count
  launch_type     = "FARGATE"
  network_configuration {
    subnets          = local.task_subnets
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = local.task_assign_public_ip
  }
  service_connect_configuration { enabled = true }
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
}

resource "aws_ecs_service" "web" {
  name            = "web"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.web.arn
  desired_count   = var.web_count
  launch_type     = "FARGATE"
  # Time for a cold Next.js task to start before ALB health checks count against it (SM-012).
  health_check_grace_period_seconds = 60
  network_configuration {
    subnets          = local.task_subnets
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = local.task_assign_public_ip
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.web.arn
    container_name   = "web"
    container_port   = 3000
  }
  service_connect_configuration {
    enabled = true
    service {
      port_name = "web"
      client_alias {
        port     = 3000
        dns_name = "web"
      }
    }
  }
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  lifecycle { ignore_changes = [desired_count] }
}

# Scale web and api on CPU, between the configured floor and max_tasks.
resource "aws_appautoscaling_target" "svc" {
  for_each           = { web = var.web_count, api = var.api_count }
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.main.name}/${each.key}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = each.value
  max_capacity       = var.max_tasks
  depends_on         = [aws_ecs_service.web, aws_ecs_service.api]
}

resource "aws_appautoscaling_policy" "cpu" {
  for_each           = aws_appautoscaling_target.svc
  name               = "${each.key}-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = "ecs"
  resource_id        = each.value.resource_id
  scalable_dimension = each.value.scalable_dimension
  target_tracking_scaling_policy_configuration {
    target_value = 60
    predefined_metric_specification { predefined_metric_type = "ECSServiceAverageCPUUtilization" }
  }
}
