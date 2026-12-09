data "aws_iam_policy_document" "ecs_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "execution" {
  name               = "${local.name}-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "execution_secrets" {
  role = aws_iam_role.execution.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect   = "Allow", Action = ["secretsmanager:GetSecretValue"]
    Resource = [aws_secretsmanager_secret.app.arn, aws_db_instance.main.master_user_secret[0].secret_arn]
  }] })
}

# One task role per process (SM-040, SM-024). The API and the migration task make no AWS calls, so their roles
# carry no policy: a compromised API process cannot send email or invalidate the CDN. Secrets reach the containers
# through the execution role at start-up, never through these roles.
resource "aws_iam_role" "api" {
  name               = "${local.name}-api"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}

resource "aws_iam_role" "migrate" {
  name               = "${local.name}-migrate"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}

# Worker: sends email through SES and invalidates the CDN. Nothing else.
resource "aws_iam_role" "worker" {
  name               = "${local.name}-worker"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}

resource "aws_iam_role_policy" "worker" {
  role = aws_iam_role.worker.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    # Without a domain SES is expected to stay in the sandbox, where IAM also checks the call against each
    # recipient's verified identity; so this account's own identities are allowed there, and only there.
    { Effect = "Allow", Action = ["ses:SendEmail"], Resource = concat(
      [local.ses_identity_arn, "arn:aws:ses:${var.region}:*:configuration-set/*"],
      local.custom_domain ? [] : ["arn:aws:ses:${var.region}:${data.aws_caller_identity.current.account_id}:identity/*"]
    ) },
    { Effect = "Allow", Action = ["cloudfront:CreateInvalidation"], Resource = [aws_cloudfront_distribution.main.arn] }
  ] })
}

resource "aws_iam_role" "web" {
  name               = "${local.name}-web"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}
