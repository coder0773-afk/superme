env = "staging"

# No domain yet: the site is served on CloudFront's own https://<id>.cloudfront.net address, and sign-in emails come
# from one verified address. To move to a domain later, set domain and route53_zone_id and remove ses_sender_email
# (docs/ops/STAGING_SETUP.md, "Adding a domain later").
domain           = ""
route53_zone_id  = ""
ses_sender_email = "replace-with-your-email@example.com"

# Low-cost staging (free tier and new-account credits): no NAT gateway, so the app tasks run in the public subnets
# with a public IP (inbound still limited to the load balancer); the database and Redis stay private.
nat_gateway = false

# Free-tier-eligible sizes. Check eligibility for your account in the AWS Billing console before applying.
db_instance_class        = "db.t4g.micro"
db_allocated_storage     = 20
db_max_allocated_storage = 0
db_performance_insights  = false
db_multi_az              = false
redis_node_type          = "cache.t4g.micro"

web_count    = 1
api_count    = 1
worker_count = 1
max_tasks    = 2

alarm_email = "replace-with-your-email@example.com"
image_tag   = "replace-with-git-sha"
# SM-016: count, do not block, until a staging load test shows the WAF thresholds do not hit real users.
waf_count_mode = true
# SM-017: GitHub Actions roles (infra/terraform/github.tf). Replace with real values before the first apply.
github_repository        = "coder0773-afk/superme"
github_oidc_provider_arn = "arn:aws:iam::000000000000:oidc-provider/token.actions.githubusercontent.com"
tf_state_bucket          = "replace-with-state-bucket"
