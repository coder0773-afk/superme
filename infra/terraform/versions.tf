terraform {
  required_version = ">= 1.9"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.0" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
  # State lives in S3 with native locking. Create the bucket once by hand (see infra/README.md).
  backend "s3" {
    key          = "superme/terraform.tfstate"
    region       = "ap-south-1"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = "superme", Environment = var.env, ManagedBy = "terraform" } }
}

# CloudFront certificates and WAF for CloudFront must live in us-east-1.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags { tags = { Project = "superme", Environment = var.env, ManagedBy = "terraform" } }
}
