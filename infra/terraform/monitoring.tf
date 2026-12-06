resource "aws_sns_topic" "alarms" { name = "${local.name}-alarms" }

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

locals {
  alarms = {
    alb-5xx = { ns = "AWS/ApplicationELB", metric = "HTTPCode_Target_5XX_Count", stat = "Sum", threshold = 25, dims = { LoadBalancer = aws_lb.main.arn_suffix } }
    alb-p95 = { ns = "AWS/ApplicationELB", metric = "TargetResponseTime", stat = "p95", threshold = 1.5, dims = { LoadBalancer = aws_lb.main.arn_suffix } }
    db-cpu  = { ns = "AWS/RDS", metric = "CPUUtilization", stat = "Average", threshold = 70, dims = { DBInstanceIdentifier = aws_db_instance.main.identifier } }
    db-conn = { ns = "AWS/RDS", metric = "DatabaseConnections", stat = "Maximum", threshold = 150, dims = { DBInstanceIdentifier = aws_db_instance.main.identifier } }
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
