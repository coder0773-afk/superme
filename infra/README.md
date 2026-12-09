# Infrastructure (AWS ap-south-1)

Terraform in `terraform/` creates one environment per workspace (`staging`, `production`).

| Piece | What it is |
| --- | --- |
| Network | VPC across 2 AZs, private subnets for everything, NAT per AZ in production |
| Database | RDS PostgreSQL 17, Multi-AZ in production, encrypted, TLS enforced, 14-day point-in-time recovery, password managed by RDS |
| Redis | ElastiCache Redis 7 with TLS and auth, `noeviction` (BullMQ needs it), replica in production |
| Compute | ECS Fargate (ARM64): `web`, `api`, `worker` services plus a one-off `migrate` task; Service Connect for `http://api:4000` and `http://web:3000` |
| Edge | CloudFront in front of an ALB that only accepts CloudFront (prefix list + secret header); WAF with AWS managed rules and a rate limit on sign-in and drafting |
| Email | SES domain identity with DKIM, SPF and DMARC |
| Monitoring | CloudWatch logs (30 days), alarms on 5xx, latency, DB CPU and connections, Redis memory, sent to an SNS email |

## First-time setup

A step-by-step, tick-box version of this section for staging is in `docs/ops/STAGING_SETUP.md`.

**Low-cost staging without a domain.** `envs/staging.tfvars` sets `domain = ""` and `nat_gateway = false`. The site is then served on CloudFront's own `https://<id>.cloudfront.net` address, with an HTTP hop from CloudFront to the load balancer that still requires CloudFront's addresses and the secret header. Sign-in email comes from one verified address (`ses_sender_email`). The app tasks run in the public subnets with a public IP, and the database and Redis stay private. Steps 1 and 3 below then need no hosted zone or domain values. Production refuses this mode: `variables.tf` validations require a domain and NAT, and `tests/environment_modes.tftest.hcl` checks both modes (`terraform test`, mock provider, no AWS access).

1. Create an S3 bucket for Terraform state and a Route 53 hosted zone for your domain. The state holds the Redis password, the cookie and revalidate secrets and the CloudFront origin secret in plain text, so lock the bucket down (SM-024):
   - versioning on; default encryption on (SSE-S3 or SSE-KMS); Block Public Access on all four settings; object ownership "bucket owner enforced" (no ACLs);
   - a bucket policy that denies requests without TLS (`aws:SecureTransport = false`) and allows access only to the deploy role and the named administrators (deny everyone else with `aws:PrincipalArn` not in that list);
   - server access logging or CloudTrail data events on the bucket, so state reads can be audited;
   - nobody else gets `s3:GetObject` on it: anyone who can read the state can read those secrets.
2. Fill in `terraform/envs/<env>.tfvars` (domain, zone id, alarm email).
3. GitHub Actions access (SM-017):
   - Once per AWS account, create the OIDC provider: `aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com --client-id-list sts.amazonaws.com`. Put its ARN, the repository (`owner/name`) and the state bucket name in `envs/<env>.tfvars` (`github_oidc_provider_arn`, `github_repository`, `tf_state_bucket`).
   - The first apply (step 4) creates two roles per environment: `superme-<env>-deploy` (releases only) and `superme-<env>-infra` (full apply). Each trusts only jobs in one GitHub environment of this repository.
   - In GitHub, create four environments: `staging`, `production`, `staging-infra`, `production-infra`. Give `production`, `staging-infra` and `production-infra` required reviewers, and limit all four to the `main` branch.
   - Environment variables: `AWS_DEPLOY_ROLE_ARN` (that environment's deploy role) on `staging` and `production`; `AWS_INFRA_ROLE_ARN` (that environment's infra role) on `staging-infra` and `production-infra`. Repository-wide: `TF_STATE_BUCKET`, `SITE_URL`, `TURNSTILE_SITE_KEY`, and optionally `SMOKE_PROFILE_HANDLE` (a public profile the smoke test opens).
4. First apply (from your machine):
   ```bash
   cd infra/terraform
   terraform init -backend-config="bucket=<state-bucket>"
   terraform workspace new staging
   terraform apply -var-file=envs/staging.tfvars -var image_tag=<sha of an image you pushed>
   ```
5. Put the third-party keys into the `superme-<env>/app` secret: `ANTHROPIC_API_KEY` and `TURNSTILE_SECRET`.
6. Ask AWS to move SES out of the sandbox for your account in ap-south-1, or OTP emails only reach verified addresses.
7. Seed the example profile once by running the `migrate` task with its command's script swapped for `dist/scripts/seed.js`. The container runs through `sh -c` with a prefix that sets `DATABASE_URL`, so a bare `node dist/scripts/seed.js` override would not work; the exact commands are in `docs/ops/STAGING_SETUP.md` (step 7d).

After that, run the Deploy workflow by hand (Actions → Deploy → Run workflow) to release to staging: build and scan images → task definitions → migrations → roll out → smoke test. Pushes to `main` do not deploy. Once staging is stable you may restore automatic staging deploys by adding `push: { branches: [main] }` to the workflow's `on:`. Run it from `main` with `environment=production` to promote. A commit that changes infrastructure is refused by Deploy until it has been applied with the Infra workflow (reviewed plan). Rollback and both workflows: `docs/ops/ROLLBACK.md`.

## Notes

- This Terraform was written and syntax-checked but has not been applied to a real account yet. Expect to fix small details on the first `plan`.
- Migrations must stay backward-compatible (add, then backfill, then remove later), because the old code keeps running while new tasks start.
- CloudFront invalidations cost $0.005 per path after the first 1,000 a month. Each publish or privacy change invalidates 2–3 paths.
