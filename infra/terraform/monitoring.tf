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
