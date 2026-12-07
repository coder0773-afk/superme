resource "random_password" "redis" {
  length  = 48
  special = false
}
resource "random_password" "cookie" {
  length  = 64
  special = false
}
# Key for sign-in and deletion codes (SM-021), separate from the cookie secret. Rotation: docs/ops/SECRETS.md.
resource "random_password" "otp" {
  length  = 64
  special = false
}
resource "random_password" "revalidate" {
  length  = 48
  special = false
}

# Values generated here are complete. The two third-party keys are created empty:
# put the real values in with the AWS console or CLI after the first apply (see infra/README.md).
resource "aws_secretsmanager_secret" "app" {
  name = "${local.name}/app"
}

resource "aws_secretsmanager_secret_version" "app" {
  secret_id = aws_secretsmanager_secret.app.id
  secret_string = jsonencode({
    COOKIE_SECRET     = random_password.cookie.result
    REVALIDATE_SECRET = random_password.revalidate.result
    OTP_HMAC_KEY      = random_password.otp.result
    # Set only during a rotation of OTP_HMAC_KEY (docs/ops/SECRETS.md); empty otherwise.
    OTP_HMAC_KEY_PREVIOUS = ""
    REDIS_URL             = "rediss://:${random_password.redis.result}@${aws_elasticache_replication_group.main.primary_endpoint_address}:6379"
    ANTHROPIC_API_KEY     = ""
    TURNSTILE_SECRET      = ""
  })
  lifecycle { ignore_changes = [secret_string] }
}
