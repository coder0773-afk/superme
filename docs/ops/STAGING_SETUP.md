# Super Me — Staging setup checklist (AWS)

Who reads this: the person who creates the staging environment for the first time. You need administrator access to the AWS account and admin rights on the GitHub repository `coder0773-afk/superme`. No domain is needed.

This staging setup is the low-cost version (`envs/staging.tfvars`):
- **No domain.** The site is served on CloudFront's own address, `https://<id>.cloudfront.net`, and sign-in emails come from one email address you verify in SES.
- **No NAT gateway.** The app tasks run in the public subnets with a public IP, but they still accept inbound traffic only from the load balancer. The database and Redis stay in private subnets with no route to the internet.
- **Free-tier-eligible database and Redis sizes:** `db.t4g.micro` with 20 GB, and `cache.t4g.micro`.
- **The WAF stays on**, in Count mode.

Production cannot use this mode: Terraform refuses to plan production without a domain or without NAT (`variables.tf`, tested in `infra/terraform/tests/`).

Tick each box as you go. Where a step says **Record**, write the value into the table at the end (names and ids only, never secret values).

Nothing here has been run against a real AWS account yet. The Terraform validates, passes the IaC scan and passes plan tests against a mock provider, but expect small fixes on the first real `plan`. When a step does not match what you see, stop, note it, and fix the code or this file before carrying on.

---

## 0. Before you start

- [ ] On your machine, install:
  - AWS CLI v2;
  - Terraform **1.17.3**, the version CI uses;
  - `git` and `jq`.
- [ ] Sign in with an administrator identity, using IAM Identity Center or an IAM user with MFA. Don't use the root user for day-to-day work: secure root with MFA and put it away. Check you are where you expect:
  ```bash
  aws sts get-caller-identity
  aws configure get region    # set ap-south-1 for this work
  ```
- [ ] **Budget alert first.** Go to Billing → Budgets → *Create budget* → a monthly cost budget, for example $20, with an email alert at 80% and 100%. Also look at Billing → *Credits* and *Free tier* to see what your account has and when it expires.
- [ ] Keys from third parties, kept somewhere safe and never pasted into chat or tickets:
  - an Anthropic API key, preferably its own key for staging with a spend limit;
  - a Cloudflare Turnstile widget. Create it now with any hostname (for example `localhost`), then add the real CloudFront hostname in step 7f. Note its site key (public) and secret key (private).
- [ ] Two email addresses you can read:
  - the **sender** (`ses_sender_email`): sign-in codes come from it;
  - the **alarm inbox** (`alarm_email`).

  They can be the same address.

### Rough monthly cost (estimates, not measured)

The free tier and credits may cover part of this; your Billing console is the source of truth.

| Item | Approx. per month |
|---|---|
| 3 Fargate tasks (web, api, worker; 0.5 vCPU, 1 GB, ARM) | $20–25 |
| Application Load Balancer | ~$18 |
| Public IPv4 addresses (load balancer and tasks) | ~$15 |
| WAF (web ACL and rules) | ~$8–10 |
| RDS `db.t4g.micro` and ElastiCache `cache.t4g.micro` | free-tier eligible, otherwise ~$15 each |
| Secrets Manager, CloudWatch alarms and logs, Container Insights | a few dollars |
| CloudFront | free tier (1 TB a month) |

To pause spending, scale the three services to 0 (`aws ecs update-service … --desired-count 0`). The load balancer, WAF, RDS and Redis still cost while they exist. `terraform destroy` removes everything, including the database, so only do that when you are sure. RDS on staging takes no final snapshot.

## 1. Terraform state bucket (SM-024)

The state holds the Redis password, cookie, OTP and revalidate secrets and the CloudFront origin secret **in plain text**. Treat read access to the bucket as access to secrets.

- [ ] Create an S3 bucket in `ap-south-1`, for example `superme-tfstate-<account-id>`. **Record:** bucket name.
- [ ] Set it up as follows:
  - [ ] versioning **on**;
  - [ ] default encryption **on** (SSE-S3);
  - [ ] Block Public Access: **all four** settings on;
  - [ ] object ownership: **bucket owner enforced** (ACLs disabled);
  - [ ] a bucket policy that denies any request with `aws:SecureTransport = false`.
- [ ] After step 4, when the roles exist: tighten the bucket policy so only the two GitHub roles (`superme-staging-deploy`, `superme-staging-infra`) and your administrator identity can read or write it. Check that you can still run `terraform plan` afterwards.

## 2. GitHub OIDC provider (once per AWS account)

- [ ] Create the provider:
  ```bash
  aws iam create-open-id-connect-provider \
    --url https://token.actions.githubusercontent.com \
    --client-id-list sts.amazonaws.com
  ```
- [ ] **Record:** the provider ARN it prints.

## 3. Fill in `infra/terraform/envs/staging.tfvars`

Replace the placeholders. Leave the rest of the file as it is.

| Key | Set to |
|---|---|
| `ses_sender_email` | the sender address |
| `alarm_email` | the alarm inbox |
| `github_oidc_provider_arn` | the ARN from step 2 |
| `tf_state_bucket` | the bucket from step 1 |
| `image_tag` | leave it; you pass `-var image_tag=…` on the command line |

`domain` and `route53_zone_id` stay empty. `github_repository` is already `coder0773-afk/superme`.

- [ ] Commit the change through a pull request, so CI checks it. CI runs `terraform fmt`, `validate`, the environment-mode tests and the IaC scan with these variables.

## 4. Bootstrap: registries and roles, before any image exists

Terraform starts the ECS services with images tagged `image_tag`, so the images must be in ECR before the full apply. The registries and the GitHub roles come first.

- [ ] Initialise and create the workspace:
  ```bash
  cd infra/terraform
  terraform init -backend-config="bucket=<state-bucket>"
  terraform workspace new staging        # later: terraform workspace select staging
  ```
- [ ] Plan the bootstrap and **read it** before applying.
  ```bash
  terraform plan -out=bootstrap.plan -var-file=envs/staging.tfvars -var image_tag=bootstrap \
    -target=aws_ecr_repository.repo -target=aws_ecr_lifecycle_policy.keep \
    -target=aws_iam_role_policy.gha_deploy -target=aws_iam_role_policy_attachment.gha_infra
  terraform apply bootstrap.plan
  ```
  - It should contain the ECR repositories, the ECS cluster, IAM roles and their policies.
  - It should contain nothing that costs much: no database, Redis, load balancer or CloudFront.
  - If it pulls in large resources, stop. Either adjust the targets, or push images from your machine instead (alternative in 6a).
- [ ] **Record:** the ARNs of `superme-staging-deploy` and `superme-staging-infra`:
  ```bash
  aws iam get-role --role-name superme-staging-deploy --query Role.Arn
  ```

## 5. GitHub configuration

Go to Settings → Environments and create these environments:

| Environment | Required reviewers | Deployment branches | Variable |
|---|---|---|---|
| `staging` | optional | `main` only | `AWS_DEPLOY_ROLE_ARN` = deploy role ARN |
| `staging-infra` | **yes** | `main` only | `AWS_INFRA_ROLE_ARN` = infra role ARN |

`production` and `production-infra` come later (section 10).

- [ ] In Settings → Secrets and variables → Actions → **Variables**, add these repository variables. None of them is secret:
  - `TF_STATE_BUCKET`: the bucket name;
  - `TURNSTILE_SITE_KEY`: the Turnstile **site** key (it is public and baked into the web image);
  - `SITE_URL`: leave unset for now. It is the CloudFront address, which exists only after step 6b; you set it in 6f.
  - `SMOKE_PROFILE_HANDLE`: `oliver-grant`, which the seed in 6d creates.
- [ ] Branch protection on `main`: make the CI jobs `secrets`, `audit`, `infra` and `test` required.

## 6. First release

### 6a. Build, scan and push the first images

- [ ] Actions → **Deploy** → *Run workflow* from `main`, environment `staging`, `image_tag` empty.
- [ ] Expect this run to **stop at "New task definitions"**. The deploy role cannot create the rest of the environment, and `check-plan` refuses a plan that touches anything beyond task definitions. That is by design. Before it stops, check that it:
  - [ ] signed in to AWS through OIDC (the first real test of the role trust);
  - [ ] built both images for ARM64;
  - [ ] **passed the Trivy image scan** (the first run of that gate). A fixable HIGH or CRITICAL stops here: fix the base image or dependency, or add a dated, reasoned entry to `.trivyignore`;
  - [ ] pushed both images.
- [ ] **Record:** the commit SHA of the run. Both images are tagged with it.

These first images were built without `SITE_URL`, so the web app shows `localhost:3000` in example links and the sitemap. That is cosmetic, and 6f fixes it.

*Alternative if 6a cannot run:* build on a machine with Docker buildx and push. Do it **from the repository root**, for `linux/arm64`, tagged with the full commit SHA, running the same `trivy image` command first. Images are immutable: never reuse a tag.

### 6b. Full apply

- [ ] Plan the full environment with the SHA from 6a, and read it.
  ```bash
  terraform plan -out=full.plan -var-file=envs/staging.tfvars -var image_tag=<sha>
  terraform apply full.plan
  ```
  The plan should show:
  - the VPC with **no NAT gateway**;
  - RDS, ElastiCache and the ECS services;
  - the load balancer with an **HTTP listener on port 80** and no certificate;
  - CloudFront with **no alias**, and the WAF;
  - an SES **email identity** for your sender address;
  - the alarms.

  Expect 20 to 40 minutes, mostly RDS, ElastiCache and CloudFront.
- [ ] **Record:** the site address and distribution id:
  ```bash
  terraform output -raw site_url                     # https://<id>.cloudfront.net
  terraform output -raw cloudfront_distribution_id
  ```
- [ ] Confirm **both** SNS email subscriptions from the alarm inbox. There are two topics, one in ap-south-1 and one in us-east-1, so you get two emails. Alarms are silent until you confirm them.
- [ ] Click the SES verification link sent to the **sender** address. Until you do, nothing can be sent.

### 6c. Secrets that Terraform cannot know

Terraform generates `COOKIE_SECRET`, `OTP_HMAC_KEY`, `REVALIDATE_SECRET` and `REDIS_URL`. It leaves `ANTHROPIC_API_KEY` and `TURNSTILE_SECRET` **empty**, and with an empty Turnstile secret every bot check fails closed: anonymous drafting and code requests are refused.

- [ ] In the Secrets Manager console, open `superme-staging/app` → *Retrieve secret value* → *Edit*. Set `ANTHROPIC_API_KEY` and `TURNSTILE_SECRET`, leave every other key unchanged, and save. Terraform ignores later changes to this secret, so it won't overwrite them.
- [ ] Restart the services that read them:
  ```bash
  aws ecs update-service --cluster superme-staging --service api --force-new-deployment
  aws ecs update-service --cluster superme-staging --service worker --force-new-deployment
  ```

### 6d. Database: migrate, then seed

The full apply started the services but did not run migrations. Run the migrate task once by hand; it uses the same settings as the Deploy workflow. Without NAT the task needs the public subnets and a public IP, and the `task_subnets` and `task_assign_public_ip` outputs give both.

- [ ] From `infra/terraform`:
  ```bash
  CLUSTER=$(terraform output -raw ecs_cluster)
  SUBNETS=$(terraform output -json task_subnets | jq -r 'join(",")')
  PUBLIC_IP=$(terraform output -raw task_assign_public_ip)
  SG=$(terraform output -raw app_security_group)
  NET="awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SG],assignPublicIp=$PUBLIC_IP}"
  ARN=$(aws ecs run-task --cluster $CLUSTER --task-definition superme-staging-migrate --launch-type FARGATE \
    --network-configuration "$NET" --query 'tasks[0].taskArn' --output text)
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
    --network-configuration "$NET" --overrides "$OVR" --query 'tasks[0].taskArn' --output text)
  aws ecs wait tasks-stopped --cluster $CLUSTER --tasks $ARN
  aws ecs describe-tasks --cluster $CLUSTER --tasks $ARN --query 'tasks[0].containers[0].exitCode'   # must be 0
  ```
  The task definition holds no secret values (the password arrives as an ECS secret when the task starts), but don't paste its output anywhere anyway.
- [ ] Wait for the services to settle: `aws ecs wait services-stable --cluster $CLUSTER --services api worker web`.

### 6e. Email in the SES sandbox

A new account's SES is in the **sandbox**: it can send only to addresses verified in SES. That is enough for staging, so don't request production access for a personal sender address. AWS expects a domain you own for that.

- [ ] In the SES console (ap-south-1), the sender identity shows **Verified**.
- [ ] Verify every inbox you will sign in with (SES → Identities → *Create identity* → Email address → click the link it sends).
- [ ] Expect sign-in emails in the **spam** folder. They come from a personal address through SES, so that address's own domain (Gmail, for example) cannot vouch for them (DMARC). With a domain this goes away (section 9).

### 6f. Site address and Turnstile

- [ ] In GitHub, set the repository variable `SITE_URL` to the address from 6b (`https://<id>.cloudfront.net`, no trailing slash).
- [ ] In Cloudflare Turnstile, add the hostname `<id>.cloudfront.net` to the widget. Without it, the bot check fails in the browser.
- [ ] Release once more so the web image carries the right address. Make any new commit on `main` (ECR tags are immutable, so the same SHA cannot be built twice), then Actions → **Deploy** → *Run workflow*, environment `staging`. This time it goes all the way: task definitions, migrations, rollout and smoke test.

### 6g. Smoke test

- [ ] The Deploy run's smoke step passed, or run it by hand: `infra/scripts/smoke.sh https://<id>.cloudfront.net oliver-grant`.
- [ ] In a browser:
  - [ ] the home page loads;
  - [ ] `/oliver-grant` shows the example profile;
  - [ ] the create flow shows the Turnstile widget;
  - [ ] a sign-in code arrives at a verified inbox.

## 7. Run the verification checklist

This is where staging earns its keep. Work through the checks in `docs/audit/AWS_DEPLOYMENT_VERIFICATION.md` and write each result into that file: pass or fail, the date, and how you checked.

Without a domain, a few checks change:

| # | Without a domain |
|---|---|
| 5 | Direct access to the load balancer is `http://<alb-dns-name>` on port 80 (`aws elbv2 describe-load-balancers`). Expect a timeout or 403, never the site |
| 20 | DKIM, SPF and DMARC don't apply. Check only that a code reaches a verified inbox |
| 27 | Turnstile hostname is `<id>.cloudfront.net` |
| 38 | Egress goes out through the tasks' public IPs, not NAT; the same services must be reachable |

Do these first, because they decide launch:

| # | What |
|---|---|
| 1–3, 17, 26 | Privacy through CloudFront: a profile made private stops being served, including with `web_count` set to 2 or more and during revalidation failures |
| 5, 6 | The load balancer refuses direct access; the origin secret never leaks |
| 18 | **Backup restore:** restore an RDS snapshot to a new instance and run the smoke test against it |
| 38 | The narrowed security-group egress still reaches SES, Anthropic, Turnstile, CloudFront and ECR |
| 13, 39 | Deploy, refusal and rollback rehearsal. Deploy runs by hand, so start #39's "app-only change deploys" with *Run workflow* |
| 34 | WAF in Count mode under a create-flow load test; then decide on blocking |
| 9, 33 | Alarms reach both SNS subscriptions; every alarm in `docs/ops/ALERTS.md` has a named owner |

For checks that need two web tasks (#1), raise `web_count` temporarily; it costs about $7 a month per extra task.

Releases after this one:
- Actions → Deploy → *Run workflow*, environment `staging`, on a new commit.
- Infrastructure changes go through the **Infra** workflow: read the plan, approve `staging-infra`.
- To deploy staging automatically on every push to `main` once it is stable, add `push: { branches: [main] }` under `on:` in `.github/workflows/deploy.yml`.

## 8. Security trade-offs of this low-cost mode (staging only)

| Trade-off | Why it is acceptable on staging | What production does instead |
|---|---|---|
| CloudFront reaches the load balancer over **HTTP**, so the secret header and the traffic cross that hop unencrypted | Test data only; the load balancer still accepts only CloudFront's address ranges and the header | HTTPS with its own certificate (`origin.<domain>`) |
| App tasks have **public IPs** | The security group admits only the load balancer (port 3000) and the other tasks; nothing else can connect | Private subnets behind NAT |
| CloudFront's default certificate lets CloudFront choose the minimum TLS version | Browsers negotiate TLS 1.2 or 1.3 anyway | Its own certificate with TLS 1.2 minimum |
| Sign-in email from a personal address, likely in spam | Only verified test inboxes receive it | DKIM-signed mail from the domain |
| The worker may send to any SES identity verified in this account (sandbox requirement) | In the sandbox, those are only addresses you verified yourself | Only the domain identity |

A possible improvement, not done: CloudFront **VPC origins** would let the load balancer be internal, with no HTTP hop over the internet. It needs a security group that AWS creates after the first apply, so it should be tried on a real account before being written into Terraform.

## 9. Adding a domain later

When you have a domain, staging can move to it:
- [ ] Create a Route 53 hosted zone for it. If the domain is registered elsewhere, point the registrar at the zone's name servers.
- [ ] In `staging.tfvars`, set:
  - `domain`, for example `staging.<your-domain>`;
  - `route53_zone_id`.

  Remove `ses_sender_email`.
- [ ] Run the **Infra** workflow, or plan and apply locally, and read the plan. It adds the certificates, an HTTPS listener (replacing the HTTP one), the DNS records and the SES domain identity with DKIM, SPF and DMARC.
- [ ] Update `SITE_URL` in GitHub, add the new hostname to Turnstile, and release.
- [ ] Optional: set `nat_gateway = true` to move the tasks into private subnets (about $35 a month more).
- [ ] Request SES production access for the domain.

## 10. Afterwards: production

Production is a **separate environment** (workspace `production`, `envs/production.tfvars`), not this staging environment renamed. Staging is where you fail databases over, break things on purpose and keep test accounts.

Before you start, check that:
- [ ] every launch-deciding check in section 7 has passed on staging;
- [ ] the legal review of retention and processor disclosure (SM-033, SM-037) is done;
- [ ] every alarm has an owner.

Then follow the same steps with `envs/production.tfvars`. Production requires a domain and NAT; Terraform refuses to plan without them. Also:
- create the `production` and `production-infra` GitHub environments with reviewers, and give them the role ARNs from that apply;
- WAF in blocking mode (`waf_count_mode = false`) once #34 supports it;
- RDS deletion protection and a final snapshot are on for production (`data.tf`), Multi-AZ per the tfvars;
- request SES production access for the domain;
- releases: *Run workflow* from `main` with environment `production`, approved by the reviewer.

Staging can be scaled down or destroyed once production runs, if cost matters.

---

## Record (names and ids only, never secret values)

| Item | Value |
|---|---|
| AWS account id | |
| Budget alert set (amount, date) | |
| State bucket | |
| OIDC provider ARN | |
| `superme-staging-deploy` role ARN | |
| `superme-staging-infra` role ARN | |
| First release commit SHA | |
| Site address (`terraform output site_url`) | |
| CloudFront distribution id | |
| Verified test inboxes (how many) | |
| Verification checks completed (date) | |
