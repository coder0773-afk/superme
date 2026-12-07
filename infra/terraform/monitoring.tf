# Not KMS-encrypted: CloudWatch alarms cannot publish to a topic using the AWS-managed SNS key, and customer-managed
# keys were declined for launch (SM-041, accepted risk). The topic carries alarm names, not user data.
#trivy:ignore:AWS-0095
resource "aws_sns_topic" "alarms" { name = "${local.name}-alarms" }

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

locals {
  alarms = {
    alb-5xx   = { ns = "AWS/ApplicationELB", metric = "HTTPCode_Target_5XX_Count", stat = "Sum", threshold = 25, dims = { LoadBalancer = aws_lb.main.arn_suffix } }
    alb-p95   = { ns = "AWS/ApplicationELB", metric = "TargetResponseTime", stat = "p95", threshold = 1.5, dims = { LoadBalancer = aws_lb.main.arn_suffix } }
    db-cpu    = { ns = "AWS/RDS", metric = "CPUUtilization", stat = "Average", threshold = 70, dims = { DBInstanceIdentifier = aws_db_instance.main.identifier } }
    db-conn   = { ns = "AWS/RDS", metric = "DatabaseConnections", stat = "Maximum", threshold = 150, dims = { DBInstanceIdentifier = aws_db_instance.main.identifier } }
    redis-mem = { ns = "AWS/ElastiCache", metric = "DatabaseMemoryUsagePercentage", stat = "Maximum", threshold = 75, dims = { ReplicationGroupId = aws_elasticache_replication_group.main.id } }
  }
}

resource "aws_cloudwatch_metric_alarm" "a" {
  for_each            = local.alarms
  alarm_name          = "${local.name}-${each.key}"
  namespace           = each.value.ns
  metric_name         = each.value.metric
  statistic           = each.value.stat == "p95" ? null : each.value.stat
  extended_statistic  = each.value.stat == "p95" ? "p95" : null
  dimensions          = each.value.dims
  period              = 300
  evaluation_periods  = 2
  threshold           = each.value.threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

# SM-005: the worker logs `ai.budget_exhausted` (once per UTC day) when the daily model-call budget is used up and
# drafts switch to the offline drafter. Alert so someone can decide whether to raise AI_DAILY_CALL_BUDGET or
# investigate abuse. `ai.budget_unavailable` (Redis did not answer the budget check) is counted the same way.
resource "aws_cloudwatch_log_metric_filter" "ai_budget" {
  for_each       = { exhausted = "ai.budget_exhausted", unavailable = "ai.budget_unavailable" }
  name           = "${local.name}-ai-budget-${each.key}"
  log_group_name = aws_cloudwatch_log_group.app["worker"].name
  pattern        = "{ $.msg = \"${each.value}\" }"
  metric_transformation {
    name          = "AiBudget-${each.key}"
    namespace     = "SuperMe/${var.env}"
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "ai_budget" {
  for_each            = aws_cloudwatch_log_metric_filter.ai_budget
  alarm_name          = "${local.name}-ai-budget-${each.key}"
  alarm_description   = "AI drafts are falling back to the offline drafter (SM-005). See REMEDIATION_TRACKER.md."
  namespace           = "SuperMe/${var.env}"
  metric_name         = each.value.metric_transformation[0].name
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

# SM-002: a cache purge from the outbox has failed 5+ times in a row (the worker logs `purge.stuck` and keeps retrying
# with backoff). Privacy does not depend on it (proxy.ts checks visibility on every request), but edits may be stale.
resource "aws_cloudwatch_log_metric_filter" "purge_stuck" {
  name           = "${local.name}-purge-stuck"
  log_group_name = aws_cloudwatch_log_group.app["worker"].name
  pattern        = "{ $.msg = \"purge.stuck\" }"
  metric_transformation {
    name          = "PurgeStuck"
    namespace     = "SuperMe/${var.env}"
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "purge_stuck" {
  alarm_name          = "${local.name}-purge-stuck"
  alarm_description   = "Cache purges keep failing (SM-002): check web /api/revalidate and CloudFront invalidation. Rows wait in purge_outbox."
  namespace           = "SuperMe/${var.env}"
  metric_name         = aws_cloudwatch_log_metric_filter.purge_stuck.metric_transformation[0].name
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

# ---------------------------------------------------------------------------------------------------------------------
# SM-014: alarms for the failures that would otherwise go unnoticed. Every alarm here has an entry with severity and
# first response in docs/ops/ALERTS.md; keep the two in step. Log-based metrics read the worker's JSON lines
# (apps/api/src/jobs/*.ts, worker.ts).
# ---------------------------------------------------------------------------------------------------------------------

locals {
  metrics_ns = "SuperMe/${var.env}"
  # Oldest job ready to run, in seconds, before it is an incident. Sign-in emails are the tightest: people wait on them.
  queue_age_limits = { email = 120, drafts = 300, revalidate = 300 }
  # Failed job attempts per 5 minutes (each retry counts) before alerting.
  job_failure_limits = { email = 3, drafts = 10, revalidate = 10 }
  # Count-style log events: one metric per pattern, alarm when the 5-minute (or given) sum exceeds the threshold.
  log_events = {
    draft-fallback  = { pattern = "draft.fallback", threshold = 10, period = 900, what = "Many drafts fell back to the offline drafter: the AI provider is failing or slow." }
    draft-swept     = { pattern = "draft.swept", threshold = 0, period = 300, what = "Drafts were stuck and rescued by the sweeper: draft jobs are being lost (Redis failover, worker crashes)." }
    heartbeat-write = { pattern = "heartbeat.write_failed", threshold = 0, period = 300, what = "The worker cannot write its heartbeat, so ECS will keep replacing it." }
  }
}

resource "aws_cloudwatch_log_metric_filter" "queue_age" {
  name           = "${local.name}-queue-age"
  log_group_name = aws_cloudwatch_log_group.app["worker"].name
  pattern        = "{ $.msg = \"queue.stats\" }"
  metric_transformation {
    name       = "QueueOldestWaitingSeconds"
    namespace  = local.metrics_ns
    value      = "$.oldestWaitingS"
    dimensions = { Queue = "$.queue" }
    unit       = "Seconds"
  }
}

resource "aws_cloudwatch_metric_alarm" "queue_age" {
  for_each            = local.queue_age_limits
  alarm_name          = "${local.name}-queue-age-${each.key}"
  alarm_description   = "Jobs in the ${each.key} queue have waited over ${each.value}s (SM-014). Runbook: docs/ops/ALERTS.md#queue-age"
  namespace           = local.metrics_ns
  metric_name         = aws_cloudwatch_log_metric_filter.queue_age.metric_transformation[0].name
  dimensions          = { Queue = each.key }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = each.value
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching" # a silent worker is caught by worker-silent below
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

# Dead-man switch: the worker logs queue.stats every minute. No line for 10 minutes means it is not running.
resource "aws_cloudwatch_log_metric_filter" "worker_alive" {
  name           = "${local.name}-worker-alive"
  log_group_name = aws_cloudwatch_log_group.app["worker"].name
  pattern        = "{ $.msg = \"queue.stats\" && $.queue = \"email\" }"
  metric_transformation {
    name          = "WorkerStatsReported"
    namespace     = local.metrics_ns
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "worker_silent" {
  alarm_name          = "${local.name}-worker-silent"
  alarm_description   = "The worker has logged no queue stats for 10 minutes: it is down or cannot reach Redis (SM-014). Runbook: docs/ops/ALERTS.md#worker-silent"
  namespace           = local.metrics_ns
  metric_name         = aws_cloudwatch_log_metric_filter.worker_alive.metric_transformation[0].name
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 2
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

resource "aws_cloudwatch_log_metric_filter" "job_failed" {
  name           = "${local.name}-job-failed"
  log_group_name = aws_cloudwatch_log_group.app["worker"].name
  pattern        = "{ $.msg = \"job.failed\" }"
  metric_transformation {
    name       = "JobAttemptsFailed"
    namespace  = local.metrics_ns
    value      = "1"
    dimensions = { Queue = "$.queue" }
  }
}

resource "aws_cloudwatch_metric_alarm" "job_failed" {
  for_each            = local.job_failure_limits
  alarm_name          = "${local.name}-job-failed-${each.key}"
  alarm_description   = "More than ${each.value} failed ${each.key} job attempts in 5 minutes (SM-014). Runbook: docs/ops/ALERTS.md#job-failed"
  namespace           = local.metrics_ns
  metric_name         = aws_cloudwatch_log_metric_filter.job_failed.metric_transformation[0].name
  dimensions          = { Queue = each.key }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = each.value
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

resource "aws_cloudwatch_log_metric_filter" "log_event" {
  for_each       = local.log_events
  name           = "${local.name}-${each.key}"
  log_group_name = aws_cloudwatch_log_group.app["worker"].name
  pattern        = "{ $.msg = \"${each.value.pattern}\" }"
  metric_transformation {
    name          = "Event-${each.key}"
    namespace     = local.metrics_ns
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "log_event" {
  for_each            = local.log_events
  alarm_name          = "${local.name}-${each.key}"
  alarm_description   = "${each.value.what} (SM-014). Runbook: docs/ops/ALERTS.md#${each.key}"
  namespace           = local.metrics_ns
  metric_name         = aws_cloudwatch_log_metric_filter.log_event[each.key].metric_transformation[0].name
  statistic           = "Sum"
  period              = each.value.period
  evaluation_periods  = 1
  threshold           = each.value.threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

# Fewer running tasks than the service's floor for 10 minutes: tasks crash, fail health checks (SM-012, SM-013) or
# cannot start. Container Insights is enabled on the cluster (ecs.tf).
resource "aws_cloudwatch_metric_alarm" "ecs_tasks" {
  for_each            = { web = var.web_count, api = var.api_count, worker = var.worker_count }
  alarm_name          = "${local.name}-ecs-tasks-${each.key}"
  alarm_description   = "The ${each.key} service has run fewer than ${each.value} tasks for 10 minutes (SM-014). Runbook: docs/ops/ALERTS.md#ecs-tasks"
  namespace           = "ECS/ContainerInsights"
  metric_name         = "RunningTaskCount"
  dimensions          = { ClusterName = aws_ecs_cluster.main.name, ServiceName = each.key }
  statistic           = "Minimum"
  period              = 300
  evaluation_periods  = 2
  threshold           = each.value
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

# SES account reputation in this region. AWS reviews an account at a 5% bounce or 0.1% complaint rate and may pause
# sending at higher rates; alert well before, because sign-in depends on email.
resource "aws_cloudwatch_metric_alarm" "ses" {
  for_each            = { bounce-rate = { metric = "Reputation.BounceRate", threshold = 0.03 }, complaint-rate = { metric = "Reputation.ComplaintRate", threshold = 0.0005 } }
  alarm_name          = "${local.name}-ses-${each.key}"
  alarm_description   = "SES ${each.key} is above ${each.value.threshold} (SM-014). Runbook: docs/ops/ALERTS.md#ses-reputation"
  namespace           = "AWS/SES"
  metric_name         = each.value.metric
  statistic           = "Maximum"
  period              = 900
  evaluation_periods  = 1
  threshold           = each.value.threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

# The CloudFront WAF and its metrics live in us-east-1, and an alarm can only notify a topic in its own region.
# Same as aws_sns_topic.alarms (SM-041).
#trivy:ignore:AWS-0095
resource "aws_sns_topic" "alarms_us_east_1" {
  provider = aws.us_east_1
  name     = "${local.name}-alarms"
}

resource "aws_sns_topic_subscription" "email_us_east_1" {
  provider  = aws.us_east_1
  topic_arn = aws_sns_topic.alarms_us_east_1.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

resource "aws_cloudwatch_metric_alarm" "waf_blocked" {
  provider            = aws.us_east_1
  alarm_name          = "${local.name}-waf-blocked"
  alarm_description   = "The WAF blocked over 1000 requests in 5 minutes: an attack, or rules blocking real users (SM-014, SM-016). Runbook: docs/ops/ALERTS.md#waf-blocked"
  namespace           = "AWS/WAFV2"
  metric_name         = "BlockedRequests"
  dimensions          = { WebACL = aws_wafv2_web_acl.edge.name, Rule = "ALL" }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1000
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms_us_east_1.arn]
  ok_actions          = [aws_sns_topic.alarms_us_east_1.arn]
}
