# GitHub Actions roles (SM-017). Two roles per environment, each assumable only by a job running in one GitHub
# environment of one repository (OIDC `sub` = repo:<owner>/<name>:environment:<name>):
#
#   <name>-deploy  environment "<env>"        Deploy workflow: push images, register task definitions, run the
#                                             migration task, update services. Cannot change IAM, network, data
#                                             stores or the edge.
#   <name>-infra   environment "<env>-infra"  Infra workflow: applies a reviewed, saved plan. Needs broad rights,
#                                             because Terraform creates IAM roles; protect that GitHub environment
#                                             with required reviewers (infra/README.md).
#
# These roles are created by the first apply from an administrator's machine. The OIDC provider for
# token.actions.githubusercontent.com exists once per AWS account, so it is created by hand once (infra/README.md)
# and passed in here.

locals {
  gha_trust = { for k, environment in { deploy = var.env, infra = "${var.env}-infra" } : k => jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = var.github_oidc_provider_arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:sub" = "repo:${var.github_repository}:environment:${environment}"
        }
      }
    }]
  }) }
  state_bucket_arn = "arn:aws:s3:::${var.tf_state_bucket}"
  task_role_arns = [
    aws_iam_role.execution.arn, aws_iam_role.api.arn, aws_iam_role.worker.arn, aws_iam_role.migrate.arn, aws_iam_role.web.arn
  ]
}

resource "aws_iam_role" "gha_deploy" {
  name                 = "${local.name}-deploy"
  assume_role_policy   = local.gha_trust["deploy"]
  max_session_duration = 3600
}

# Read access for `terraform plan` (it refreshes every resource in the state) plus the few writes a release needs.
# Reading the state already reveals the generated secrets, so secret reads add no new exposure.
resource "aws_iam_role_policy" "gha_deploy" {
  role = aws_iam_role.gha_deploy.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "PlanRefresh"
        Effect = "Allow"
        Action = [
          "acm:Describe*", "acm:Get*", "acm:List*",
          "application-autoscaling:Describe*", "application-autoscaling:List*",
          "cloudfront:Get*", "cloudfront:List*",
          "cloudwatch:Describe*", "cloudwatch:Get*", "cloudwatch:List*",
          "ec2:Describe*", "ecr:Describe*", "ecr:Get*", "ecr:List*", "ecs:Describe*", "ecs:List*",
          "elasticache:Describe*", "elasticache:List*", "elasticloadbalancing:Describe*",
          "iam:Get*", "iam:List*", "logs:Describe*", "logs:List*",
          "rds:Describe*", "rds:List*", "route53:Get*", "route53:List*",
          "secretsmanager:Describe*", "secretsmanager:GetResourcePolicy", "secretsmanager:GetSecretValue", "secretsmanager:List*",
          "servicediscovery:Get*", "servicediscovery:List*",
          "ses:Get*", "ses:List*", "sns:Get*", "sns:List*", "wafv2:Get*", "wafv2:List*", "sts:GetCallerIdentity"
        ]
        Resource = "*"
      },
      {
        Sid      = "TerraformState"
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = [local.state_bucket_arn]
      },
      {
        Sid      = "TerraformStateObjects"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = ["${local.state_bucket_arn}/*"]
      },
      {
        Sid      = "PushImages"
        Effect   = "Allow"
        Action   = ["ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage"]
        Resource = [for r in aws_ecr_repository.repo : r.arn]
      },
      { Sid = "EcrLogin", Effect = "Allow", Action = ["ecr:GetAuthorizationToken"], Resource = "*" },
      {
        Sid      = "Release"
        Effect   = "Allow"
        Action   = ["ecs:RegisterTaskDefinition", "ecs:DeregisterTaskDefinition", "ecs:TagResource"]
        Resource = "*" # these actions do not support resource-level permissions
      },
      {
        Sid       = "RolloutAndMigrate"
        Effect    = "Allow"
        Action    = ["ecs:UpdateService", "ecs:RunTask"]
        Resource  = "*"
        Condition = { ArnEquals = { "ecs:cluster" = aws_ecs_cluster.main.arn } }
      },
      {
        Sid       = "PassTaskRoles"
        Effect    = "Allow"
        Action    = ["iam:PassRole"]
        Resource  = local.task_role_arns
        Condition = { StringEquals = { "iam:PassedToService" = "ecs-tasks.amazonaws.com" } }
      }
    ]
  })
}

resource "aws_iam_role" "gha_infra" {
  name                 = "${local.name}-infra"
  assume_role_policy   = local.gha_trust["infra"]
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "gha_infra" {
  role       = aws_iam_role.gha_infra.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}
