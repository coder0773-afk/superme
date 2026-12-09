data "aws_availability_zones" "available" { state = "available" }

locals {
  name = "superme-${var.env}"
  azs  = slice(data.aws_availability_zones.available.names, 0, 2)
  # Where the ECS tasks run (nat_gateway, variables.tf). Without NAT they need the public subnets and a public IP to
  # reach ECR, Secrets Manager, SES and the third-party APIs; inbound traffic is still limited by the app security
  # group to the load balancer and the other tasks.
  task_subnets          = var.nat_gateway ? aws_subnet.private[*].id : aws_subnet.public[*].id
  task_assign_public_ip = !var.nat_gateway
  nat_count             = var.nat_gateway ? (var.env == "production" ? 2 : 1) : 0
}

resource "aws_vpc" "main" {
  cidr_block           = "10.20.0.0/16"
  enable_dns_hostnames = true
  enable_dns_support   = true
  tags                 = { Name = local.name }
}

resource "aws_internet_gateway" "main" { vpc_id = aws_vpc.main.id }

resource "aws_subnet" "public" {
  count                   = 2
  vpc_id                  = aws_vpc.main.id
  cidr_block              = cidrsubnet(aws_vpc.main.cidr_block, 8, count.index)
  availability_zone       = local.azs[count.index]
  map_public_ip_on_launch = false
  tags                    = { Name = "${local.name}-public-${count.index}" }
}

resource "aws_subnet" "private" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = cidrsubnet(aws_vpc.main.cidr_block, 8, 10 + count.index)
  availability_zone = local.azs[count.index]
  tags              = { Name = "${local.name}-private-${count.index}" }
}

resource "aws_eip" "nat" {
  count  = local.nat_count
  domain = "vpc"
}

# Production gets a NAT gateway per AZ; staging shares one to save cost, or has none (nat_gateway = false).
resource "aws_nat_gateway" "main" {
  count         = local.nat_count
  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.public[count.index].id
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
}

resource "aws_route_table_association" "public" {
  count          = 2
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# Without NAT the private subnets (database and Redis only) have no route out at all.
resource "aws_route_table" "private" {
  count  = 2
  vpc_id = aws_vpc.main.id
  dynamic "route" {
    for_each = local.nat_count > 0 ? [1] : []
    content {
      cidr_block     = "0.0.0.0/0"
      nat_gateway_id = aws_nat_gateway.main[min(count.index, local.nat_count - 1)].id
    }
  }
}

resource "aws_route_table_association" "private" {
  count          = 2
  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private[count.index].id
}

# Keep S3 traffic (ECR image layers) off the NAT gateway and the internet: wherever the tasks run.
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.main.id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = var.nat_gateway ? aws_route_table.private[*].id : concat(aws_route_table.private[*].id, [aws_route_table.public.id])
}
