output "site_url" { value = "https://${var.domain}" }
output "cloudfront_distribution_id" { value = aws_cloudfront_distribution.main.id }
output "ecr_api" { value = aws_ecr_repository.repo["api"].repository_url }
output "ecr_web" { value = aws_ecr_repository.repo["web"].repository_url }
output "ecs_cluster" { value = aws_ecs_cluster.main.name }
output "private_subnets" { value = aws_subnet.private[*].id }
output "app_security_group" { value = aws_security_group.app.id }
output "app_secret_name" { value = aws_secretsmanager_secret.app.name }
