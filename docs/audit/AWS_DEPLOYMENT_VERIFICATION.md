# Super Me — AWS Deployment Verification Checklist

Status 2026-12-06: **nothing has been verified.** No AWS environment exists; the Terraform has never been applied (per `infra/README.md`). This file lists what must be checked on staging, and then production, before launch. Fill in the date, the command or console path, and the observed result for each item. Never run intrusive tests against production.

| # | Check | Related finding | Method | Result |
|---|---|---|---|---|
| 1 | With `web_count >= 2`: public, then private, gives 404 on every request within the SLA, through CloudFront | SM-001 | Loop `curl -sI https://<site>/<handle>` for 10 minutes after the change; log status, `x-cache` and `age` | — |
| 2 | Revalidate failure (web scaled to 0 briefly) does not leave a private profile public | SM-002 | Controlled fault injection on staging | — |
| 3 | CloudFront honours or ignores `stale-while-revalidate` on ISR responses | SM-002 | Inspect response headers and `age` after s-maxage expiry | — |
| 4 | API-derived client IP equals the real viewer IP; a spoofed `X-Forwarded-For` or `x-superme-client-ip` is ignored. Confirms the 2 trusted hops (CloudFront appends the viewer, ALB appends the edge; ALB `xff_header_processing.mode` = append). If the chain differs, set `TRUSTED_PROXY_HOPS` on the web task | SM-004 | Send spoofed `X-Forwarded-For`; read `sessions.ip` and `consents.ip` for the test account | — |
| 5 | ALB to web is reachable only with `x-origin-verify`; direct ALB DNS access returns 403 | edge.tf | `curl https://origin.<domain>` without the header | — |
| 6 | The origin secret header never appears in responses or logs | edge.tf | Response header dump; CloudWatch search | — |
| 7 | An RDS failover does not take down cached public profiles | SM-012 | `aws rds reboot-db-instance --force-failover` (staging only) | — |
| 8 | A hung or killed worker is detected and replaced; alarm fires | SM-013, SM-014 | Stop the worker's Redis access or send SIGSTOP in staging | — |
| 9 | Alarms reach the SNS subscribers and have documented owners | SM-014 | Trigger a test alarm | — |
| 10 | WAF rate rule does not block a normal create flow from one IP; managed rules do not block profile saves | SM-016 | Staging create and edit flows with Count mode first | — |
| 11 | GitHub `production` environment: required reviewers, deployment branches limited to `main` | SM-017 | GitHub settings screenshot or API | — |
| 12 | OIDC deploy role trust is limited to the repo, environment and branch; permissions are least-privilege | SM-017 | `aws iam get-role`, `get-role-policy` | — |
| 13 | Rollback to the previous task definition works with the current schema | SM-017 | Staging rehearsal | — |
| 14 | `/api/revalidate` is blocked from the internet | SM-023 | `curl -X POST https://<site>/api/revalidate` | — |
| 15 | ECR scan findings reviewed or gated; images immutable | SM-024 | ECR console or API | — |
| 16 | Terraform state bucket: versioning, encryption, public access block, restricted IAM | SM-024 | `aws s3api get-bucket-*` | — |
| 17 | HTML is never served for RSC requests and RSC is never served for HTML requests; cache key contents | SM-032 | `curl` with and without the `RSC: 1` header | — |
| 18 | RDS: not publicly accessible, `force_ssl`, PITR at 14 days, deletion protection in production; **restore test** | data.tf | Restore a snapshot to a scratch instance and run the smoke tests | — |
| 19 | ElastiCache: TLS, auth, `noeviction`, not reachable outside `app` SG | data.tf | Console or API | — |
| 20 | SES out of sandbox; DKIM, SPF and DMARC pass; bounce and complaint handling | email.tf | Send to a test inbox; check headers | — |
| 21 | Secrets: `ANTHROPIC_API_KEY` and `TURNSTILE_SECRET` populated; none appear in task-definition environment or logs | secrets.tf | `aws ecs describe-task-definition`; CloudWatch search | — |
| 22 | Graceful ECS deploy: no 5xx spike during rollout; worker drains on SIGTERM | ecs.tf | Deploy during a k6 test | — |
| 23 | Browser API calls work through the site: `/api/v1/*` reaches the API service (the web image's routes manifest must not point at `localhost:4000`) | SM-043 | `curl -s https://<site>/api/v1/me` returns JSON, not 500; inspect `.next/routes-manifest.json` in the image | — |
| 24 | Anonymous drafting with real Turnstile keys: the widget shows on the write step; a draft succeeds; a retry after an error works; a request without a token gets `400 bot_check` | SM-005 | Browser test plus `curl -X POST /api/v1/drafts` without a token | — |
| 25 | The AI budget alarm fires: set `AI_DAILY_CALL_BUDGET=1` on staging, create 2 drafts, the second is `local-rules-budget`, and an SNS email arrives | SM-005 | Staging task-definition override; check the SNS inbox | — |
| 26 | Purge outbox: a profile change leads to a CloudFront invalidation, and `purge_outbox` empties. With the web tier briefly unavailable, rows retry and drain afterwards; after 5+ failures the `purge-stuck` alarm emails | SM-002 | Change a staging profile; `select count(*) from purge_outbox`; CloudFront invalidations list; scale web to 0 for about 2 min | — |
| 27 | Turnstile answers carry the production hostname and the form's action: sign-in and anonymous drafting both work with real keys; a draft token replayed on `otp/request` gets `400 bot_check`; blocking `challenges.cloudflare.com` from the API gives `503 bot_check_unavailable` | SM-018 | Browser test; staging security-group or NACL egress block for the outage case | — |
| 28 | Through CloudFront, `/api/v1/public/sitemap` and `/api/v1/public/profiles/<handle>` return 404 while `/sitemap.xml`, profile pages and `/api/v1/health` work | SM-015 | `curl` against the staging site | — |
| 29 | Session cookie: after sign-in the browser holds `__Host-sm_session` (Secure, HttpOnly, Path=/, no Domain). A browser signed in before the deploy stays signed in and its cookie is swapped to the new name on the next page | SM-019 | Browser devtools on staging, signed in before and after a deploy | — |
| 30 | With the real model: one draft and one refine succeed with prompt `draft-v4` (the provider accepts the strict tool schema), and the output reads as before | SM-027 | Create a draft on staging; check `draft.ready` logs show `model` not `local-rules` | — |
| 31 | Web health: the web target group checks `/api/healthz` and its targets stay healthy. Stopping the API service (or failing over RDS) leaves web targets healthy and cached profile pages serving, while `/api/v1/health` reports the outage. New web tasks are not replaced during their first 60 seconds | SM-012 | `terraform plan` shows only the health-check path and grace-period changes; ALB target health in the console; scale the API service to 0 on staging for one minute | — |
| 32 | Container health: API and worker tasks show `HEALTHY` in ECS. Stopping a worker's Redis access (security-group rule removed for a few minutes) turns it `UNHEALTHY` within about 2 minutes and ECS replaces it; with access restored the new task stays healthy. A deploy stops the old worker cleanly (`worker shutting down` in its log, heartbeat removed). API tasks stay healthy through a Redis or RDS blip | SM-013 | `terraform plan` shows only the two `healthCheck` blocks; ECS console task health; CloudWatch worker logs | — |
