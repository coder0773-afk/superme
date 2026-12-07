env               = "production"
domain            = "superme.example"
route53_zone_id   = "Z0000000000000000000"
db_instance_class = "db.t4g.medium"
db_multi_az       = true
redis_node_type   = "cache.t4g.small"
web_count         = 2
api_count         = 2
worker_count      = 1
max_tasks         = 10
alarm_email       = "alerts@superme.example"
image_tag         = "replace-with-git-sha"
# SM-016: block. Switch to true only temporarily, to diagnose false positives.
waf_count_mode = false
