env               = "staging"
domain            = "staging.superme.example"
route53_zone_id   = "Z0000000000000000000"
db_instance_class = "db.t4g.small"
db_multi_az       = false
redis_node_type   = "cache.t4g.micro"
web_count         = 1
api_count         = 1
worker_count      = 1
max_tasks         = 3
alarm_email       = "alerts@superme.example"
image_tag         = "replace-with-git-sha"
# SM-016: count, do not block, until a staging load test shows the WAF thresholds do not hit real users.
waf_count_mode = true
# SM-017: GitHub Actions roles (infra/terraform/github.tf). Replace with real values before the first apply.
github_repository        = "replace-owner/replace-repo"
github_oidc_provider_arn = "arn:aws:iam::000000000000:oidc-provider/token.actions.githubusercontent.com"
tf_state_bucket          = "replace-with-state-bucket"
