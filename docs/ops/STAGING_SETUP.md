# Super Me — Staging setup checklist (AWS)

Who reads this: the person who creates the staging environment for the first time. You need administrator access to a new AWS account, admin rights on the GitHub repository `coder0773-afk/superme`, and a domain you control.

Tick each box as you go. Where a step says **Record**, write the value into the table at the end (no secret values: names and ids only).

Nothing here has been run against a real AWS account yet. The Terraform validates and passes the IaC scan, but expect small fixes on the first `plan`. When a step does not match what you see, stop, note it, and fix the code or this file before carrying on.

Production follows the same steps later, with `production` in place of `staging` (section 10).

---

## 0. Before you start

- [ ] On your machine, install:
  - AWS CLI v2;
  - Terraform **1.17.3**, the version CI uses;
  - `git`.
- [ ] An AWS account just for Super Me, or at least not shared with unrelated production workloads.
- [ ] Sign in with an administrator identity, using IAM Identity Center or a role (not root, and not long-lived access keys if you can avoid it). Check you are where you expect:
  ```bash
  aws sts get-caller-identity
  aws configure get region    # set ap-south-1 for this work
  ```
- [ ] Choose the staging hostname, for example `staging.<your-domain>`. **Record:** domain.
- [ ] Keys from third parties, kept somewhere safe and never pasted into chat or tickets:
  - an Anthropic API key, preferably its own key for staging with a spend limit;
  - a Cloudflare Turnstile widget for the staging hostname. Note its site key (public) and secret key (private).
- [ ] An email address that will receive alarms. A shared inbox is better than one person's address.

## 1. DNS: Route 53 hosted zone

- [ ] Create, or reuse, a public hosted zone that will hold the staging hostname, for example `<your-domain>`.
- [ ] If the domain is registered outside Route 53, point the registrar's name servers at the zone's four NS records. Wait until `dig NS <your-domain>` shows them.
- [ ] **Record:** hosted zone id (`Z…`).

Terraform creates the DNS records it needs in this zone: the certificate validations, the site and origin records, and the SES DKIM, SPF and DMARC records.

## 2. Terraform state bucket (SM-024)

The state holds the Redis password, cookie, OTP and revalidate secrets and the CloudFront origin secret **in plain text**. Treat read access to the bucket as access to production-grade secrets.

- [ ] Create an S3 bucket in `ap-south-1`, for example `superme-tfstate-<account-id>`. **Record:** bucket name.
- [ ] Set it up as follows:
  - [ ] versioning **on**;
  - [ ] default encryption **on** (SSE-S3, or SSE-KMS);
  - [ ] Block Public Access: **all four** settings on;
  - [ ] object ownership: **bucket owner enforced** (ACLs disabled);
  - [ ] a bucket policy that denies any request with `aws:SecureTransport = false`;
  - [ ] server access logging, or CloudTrail data events, on the bucket.
- [ ] After step 5, when the roles exist: tighten the bucket policy so only the two GitHub roles (`superme-staging-deploy`, `superme-staging-infra`) and the named administrators can read or write it (deny `aws:PrincipalArn` not in that list). Test that you can still run `terraform plan` before you walk away.

## 3. GitHub OIDC provider (once per AWS account)

- [ ] Create the provider:
  ```bash
  aws iam create-open-id-connect-provider \
    --url https://token.actions.githubusercontent.com \
    --client-id-list sts.amazonaws.com
  ```
- [ ] **Record:** the provider ARN it prints.

## 4. Fill in `infra/terraform/envs/staging.tfvars`

Change these placeholder values. Leave the sizing as it is for a first staging environment.

| Key | Set to |
|---|---|
| `domain` | the staging hostname, e.g. `staging.<your-domain>` |
| `route53_zone_id` | the zone id from step 1 |
| `alarm_email` | the alarm inbox |
| `github_repository` | `coder0773-afk/superme` |
| `github_oidc_provider_arn` | the ARN from step 3 |
| `tf_state_bucket` | the bucket from step 2 |
| `image_tag` | leave it; you pass `-var image_tag=…` on the command line |

- [ ] Keep `waf_count_mode = true`. The WAF only counts on staging until a load test shows its thresholds don't hit real users (step 8, check #34).
- [ ] Commit the file through a pull request, so CI checks it (`terraform fmt`, `validate`, and the IaC scan).

## 5. Bootstrap: registries and roles, before any image exists

Terraform starts the ECS services with images tagged `image_tag`, so the images must be in ECR before the full apply. ECR and the GitHub roles come first.

- [ ] Initialise and create the workspace:
  ```bash
  cd infra/terraform
  terraform init -backend-config="bucket=<state-bucket>"
  terraform workspace new staging        # later: terraform workspace select staging
  ```
- [ ] Plan the bootstrap and **read it** before applying. It should contain the ECR repositories, the ECS cluster, IAM roles and their policies, and nothing that costs much: no database, Redis, NAT, load balancer or CloudFront.
  ```bash
  terraform plan -out=bootstrap.plan -var-file=envs/staging.tfvars -var image_tag=bootstrap \
    -target=aws_ecr_repository.repo -target=aws_ecr_lifecycle_policy.keep \
    -target=aws_iam_role_policy.gha_deploy -target=aws_iam_role_policy_attachment.gha_infra
  terraform apply bootstrap.plan
  ```
  If the plan pulls in large resources, stop. Either widen or narrow the targets, or push images from your machine instead (alternative below).
- [ ] **Record:** the ARNs of `superme-staging-deploy` and `superme-staging-infra` (`aws iam get-role --role-name superme-staging-deploy --query Role.Arn`).

## 6. GitHub configuration

Go to Settings → Environments and create four environments:

| Environment | Required reviewers | Deployment branches | Variable |
|---|---|---|---|
| `staging` | optional | `main` only | `AWS_DEPLOY_ROLE_ARN` = deploy role ARN |
| `staging-infra` | **yes** | `main` only | `AWS_INFRA_ROLE_ARN` = infra role ARN |
| `production` | **yes** (create now, use later) | `main` only | set in section 9 |
| `production-infra` | **yes** (create now, use later) | `main` only | set in section 9 |

- [ ] In Settings → Secrets and variables → Actions → **Variables**, add these repository variables. None of them is secret:
  - `TF_STATE_BUCKET`: the bucket name;
  - `SITE_URL`: `https://staging.<your-domain>`;
  - `TURNSTILE_SITE_KEY`: the Turnstile **site** key (it is public and baked into the web image);
  - `SMOKE_PROFILE_HANDLE`: optional; add it after step 7 once a public profile exists (the seed creates `oliver-grant`).
- [ ] Branch protection on `main`: make the CI jobs `secrets`, `audit`, `infra` and `test` required.

## 7. First release

### 7a. Build, scan and push the first images

- [ ] Actions → **Deploy** → *Run workflow* from `main`, environment `staging`, `image_tag` empty.
- [ ] Expect this run to **stop at "New task definitions"**. The deploy role cannot create the rest of the environment, and `check-plan` refuses a plan that touches anything beyond task definitions. That is by design. Before it stops, check that it:
  - [ ] signed in to AWS through OIDC (the first real test of the role trust);
  - [ ] built both images for ARM64;
  - [ ] **passed the Trivy image scan** (the first run of that gate). A fixable HIGH or CRITICAL stops here: fix the base image or dependency, or add a dated, reasoned entry to `.trivyignore`;
  - [ ] pushed both images.
- [ ] **Record:** the commit SHA of the run. Both images are tagged with it.

*Alternative if 7a cannot run:* build on a machine with Docker buildx and push. Do it **from the repository root**, for `linux/arm64`, tagged with the full commit SHA, running the same `trivy image` command first. Images are immutable: never reuse a tag.

### 7b. Full apply

- [ ] Plan the full environment with the SHA from 7a and read it. It creates everything in `infra/README.md`'s table:
  - the VPC;
  - RDS, ElastiCache and ECS services;
  - the ALB, CloudFront and WAF;
  - SES and the alarms.
  ```bash
  terraform plan -out=full.plan -var-file=envs/staging.tfvars -var image_tag=<sha>
  terraform apply full.plan
  ```
  Expect 20 to 40 minutes, mostly RDS, ElastiCache and CloudFront. ACM certificate validation waits on DNS from step 1.
- [ ] Confirm **both** SNS email subscriptions from the alarm inbox. There are two topics, one in ap-south-1 and one in us-east-1, so you get two emails. Alarms are silent until you confirm them.

### 7c. Secrets that Terraform cannot know

Terraform generates `COOKIE_SECRET`, `OTP_HMAC_KEY`, `REVALIDATE_SECRET` and `REDIS_URL`. It leaves `ANTHROPIC_API_KEY` and `TURNSTILE_SECRET` **empty**, and with an empty Turnstile secret every bot check fails closed: anonymous drafting and code requests are refused.

- [ ] In the Secrets Manager console, open `superme-staging/app` → *Retrieve secret value* → *Edit*. Set `ANTHROPIC_API_KEY` and `TURNSTILE_SECRET`, leave every other key unchanged, and save. Terraform ignores later changes to this secret, so it won't overwrite them.
- [ ] Restart the services that read them:
  ```bash
  aws ecs update-service --cluster superme-staging --service api --force-new-deployment
  aws ecs update-service --cluster superme-staging --service worker --force-new-deployment
  ```
  (Cluster name: `terraform output -raw ecs_cluster`.)

### 7d. Database: migrate, then seed

The full apply started the services but did not run migrations. Run the migrate task once by hand; this is the same command the Deploy workflow uses:

- [ ] From `infra/terraform`:
  ```bash
  CLUSTER=$(terraform output -raw ecs_cluster)
  SUBNETS=$(terraform output -json private_subnets | jq -r 'join(",")')
  SG=$(terraform output -raw app_security_group)
  ARN=$(aws ecs run-task --cluster $CLUSTER --task-definition superme-staging-migrate --launch-type FARGATE \
    --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SG]}" --query 'tasks[0].taskArn' --output text)
  aws ecs wait tasks-stopped --cluster $CLUSTER --tasks $ARN
  aws ecs describe-tasks --cluster $CLUSTER --tasks $ARN --query 'tasks[0].containers[0].exitCode'   # must be 0
  ```
- [ ] Seed the example profile once, using the same task with only the script swapped.
  - The container runs its command through `sh -c`, with a prefix that builds `DATABASE_URL` from the RDS-managed password. So a bare override such as `["node","dist/scripts/seed.js"]` would start `node` with no script and no database URL.
  - Reuse the task's own command instead, with only the script replaced:
  ```bash
  CMD=$(aws ecs describe-task-definition --task-definition superme-staging-migrate \
    --query 'taskDefinition.containerDefinitions[0].command[0]' --output text \
    | sed 's#node node_modules/@superme/db/dist/migrate.js#node dist/scripts/seed.js#')
  case "$CMD" in *dist/scripts/seed.js) ;; *) echo "unexpected command, stop"; exit 1;; esac
  OVR=$(jq -n --arg c "$CMD" '{containerOverrides:[{name:"migrate",command:[$c]}]}')
  ARN=$(aws ecs run-task --cluster $CLUSTER --task-definition superme-staging-migrate --launch-type FARGATE \
    --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SG]}" --overrides "$OVR" \
    --query 'tasks[0].taskArn' --output text)
  aws ecs wait tasks-stopped --cluster $CLUSTER --tasks $ARN
  aws ecs describe-tasks --cluster $CLUSTER --tasks $ARN --query 'tasks[0].containers[0].exitCode'   # must be 0
  ```
  The task definition holds no secret values (the password arrives as an ECS secret when the task starts), but don't paste its output anywhere anyway.
- [ ] Wait for the services to settle: `aws ecs wait services-stable --cluster $CLUSTER --services api worker web`.

### 7e. Smoke test

- [ ] `infra/scripts/smoke.sh https://staging.<your-domain> oliver-grant` passes.
- [ ] In a browser: the home page loads, `/oliver-grant` shows the example profile, and the create flow shows the Turnstile widget.

## 8. Email: SES out of the sandbox

- [ ] In the SES console (ap-south-1), the domain identity shows **verified** and DKIM **successful**.
- [ ] Request production access (SES → Account dashboard → *Request production access*). Describe the use: one-time sign-in codes and account notices, low volume, with bounce handling. It usually takes about a day.
- [ ] Until it is granted, sign-in codes only reach addresses you verify in SES. Verify your own test inboxes.

## 9. Run the verification checklist

This is where staging earns its keep. Work through **all 39 checks** in `docs/audit/AWS_DEPLOYMENT_VERIFICATION.md` and write each result into that file: pass or fail, the date, and how you checked.

Do these first, because they decide launch:

| # | What |
|---|---|
| 1–3, 17, 26 | Privacy through CloudFront: a profile made private stops being served, including with `web_count` set to 2 or more and during revalidation failures |
| 5, 6 | The ALB refuses direct access; the origin secret never leaks |
| 18 | **Backup restore:** restore an RDS snapshot to a new instance and run the smoke test against it |
| 38 | The narrowed security-group egress still reaches SES, Anthropic, Turnstile, CloudFront and ECR |
| 13, 39 | Deploy, refusal and rollback rehearsal. Deploy runs by hand now (since 2026-12-08), so start #39's "app-only change deploys" with *Run workflow*, not a push |
| 34 | WAF in Count mode under a create-flow load test; then decide on blocking |
| 9, 33 | Alarms reach both SNS subscriptions; every alarm in `docs/ops/ALERTS.md` has a named owner |

Releases after this one:
- Actions → Deploy → *Run workflow*, environment `staging`, on a new commit. The commit must be new, because ECR tags are immutable and the same SHA cannot be pushed twice.
- Infrastructure changes go through the **Infra** workflow: read the plan, approve `staging-infra`.
- To deploy staging automatically on every push to `main` once it is stable, add `push: { branches: [main] }` under `on:` in `.github/workflows/deploy.yml`.

## 10. Afterwards: production

Production is not a copy-paste of the steps above. Before you start, check that:
- [ ] every launch-deciding check in section 9 has passed on staging;
- [ ] the legal review of retention and processor disclosure (SM-033, SM-037) is done;
- [ ] every alarm has an owner.

Then repeat sections 4 to 8 with `envs/production.tfvars` and workspace `production`, with these differences:
- the `production` and `production-infra` environments get the role ARNs from that apply;
- WAF in blocking mode (`waf_count_mode = false`) once #34 supports it;
- RDS deletion protection and a final snapshot are already on for production (`data.tf`), Multi-AZ per the tfvars;
- releases: *Run workflow* from `main` with environment `production`, approved by the reviewer.

---

## Record (names and ids only, never secret values)

| Item | Value |
|---|---|
| AWS account id | |
| Staging domain | |
| Route 53 zone id | |
| State bucket | |
| OIDC provider ARN | |
| `superme-staging-deploy` role ARN | |
| `superme-staging-infra` role ARN | |
| First release commit SHA | |
| CloudFront distribution id (`terraform output`) | |
| SES production access granted (date) | |
| Verification checks completed (date) | |
