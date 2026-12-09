output "site_url" { value = local.site_url }
output "cloudfront_distribution_id" { value = aws_cloudfront_distribution.main.id }
output "ecr_api" { value = aws_ecr_repository.repo["api"].repository_url }
output "ecr_web" { value = aws_ecr_repository.repo["web"].repository_url }
output "ecs_cluster" { value = aws_ecs_cluster.main.name }
output "private_subnets" { value = aws_subnet.private[*].id }
# Where one-off tasks (migrate, seed) must run, and whether they need a public IP: see nat_gateway in variables.tf.
output "task_subnets" { value = local.task_subnets }
output "task_assign_public_ip" { value = local.task_assign_public_ip ? "ENABLED" : "DISABLED" }
output "app_security_group" { value = aws_security_group.app.id }
output "app_secret_name" { value = aws_secretsmanager_secret.app.name }
