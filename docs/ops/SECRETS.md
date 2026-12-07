# Super Me — Secrets and rotation runbook

Who reads this: whoever operates staging and production. Every step changes a live environment: do it on staging first, and only with the owner's approval for production.

All app secrets live in one Secrets Manager secret per environment, `superme-<env>/app` (a JSON object). ECS injects the keys each task needs **when the task starts**, so a changed value only reaches a service after its tasks are replaced (`aws ecs update-service --force-new-deployment`). Terraform creates the values once and then ignores them (`lifecycle { ignore_changes = [secret_string] }` in `infra/terraform/secrets.tf`): rotate in Secrets Manager, not by changing Terraform.

Never paste secret values into tickets, chat, commit messages or logs. Generate new values with `openssl rand -base64 48 | tr -d '/+=' | cut -c1-64`.

| Key | Used by | What it protects | Rotation impact |
|---|---|---|---|
| `OTP_HMAC_KEY` | api, worker | Sign-in and deletion codes: their hash in Redis, the sealed copy in the email job, the lockout audit hash | None if done with `OTP_HMAC_KEY_PREVIOUS` (below) |
| `OTP_HMAC_KEY_PREVIOUS` | api, worker | Empty except during an `OTP_HMAC_KEY` rotation | — |
| `COOKIE_SECRET` | api, worker | Registered with the cookie plugin; no cookie is signed with it today. Must be 32+ characters for the app to start | None: replace and redeploy |
| `REVALIDATE_SECRET` | web, worker | The internal `/api/revalidate` call (also refused from the internet, SM-023) | Purges fail between the web and worker rollouts; the purge outbox retries them (SM-002) |
| `REDIS_URL` (contains the ElastiCache auth token) | api, worker | Redis access | Needs an ElastiCache auth-token rotation (below) |
| `ANTHROPIC_API_KEY` | worker | Model calls | Drafts fall back to the offline drafter if the key is wrong |
| `TURNSTILE_SECRET` | api | Bot check | With a wrong key every bot check fails (anonymous drafting and code requests refused) |
| CloudFront origin header (`random_password.origin_header`, Terraform state only) | CloudFront, ALB rule | Direct-to-ALB access | Terraform change; see below |

The RDS master password is managed by RDS (`manage_master_user_password`), and rotated by RDS in its own secret.

## Rotating `OTP_HMAC_KEY` (SM-021)

Codes live for 10 minutes. Email jobs retry 5 times within about 15 seconds (`apps/api/src/infra/queues.ts`), but can wait longer in the queue if the worker is behind or down. Keep the old key accepted for at least **1 hour**, and longer if the `queue-age-email` alarm fired during the window.

1. In `superme-<env>/app`, set `OTP_HMAC_KEY_PREVIOUS` to the **current** `OTP_HMAC_KEY` value, and `OTP_HMAC_KEY` to a new value. Save both in one update.
2. Force a new deployment of `worker`, then `api`. The worker opens sealed codes with either key; the API checks codes against both and issues new ones with the new key.
3. Check: sign in on the environment with a new code; `job.failed` for the email queue stays at 0 (alarm `job-failed-email`).
4. After at least 1 hour, set `OTP_HMAC_KEY_PREVIOUS` back to `""` and force a new deployment of `worker` and `api` again.
5. Record the date in the change log for the environment.

Emergency (key believed leaked): do step 1, then step 4 straight away without waiting. Codes in flight stop working; people ask for a new code. Consider also `redis-cli --scan --pattern 'otp*'` to count live codes before and after (do not print values).

## Rotating `COOKIE_SECRET`

Replace the value and force a new deployment of `api` and `worker`. No sessions or drafts depend on it.

## Rotating `REVALIDATE_SECRET`

1. Replace the value.
2. Force a new deployment of `web`, then `worker`, back to back. Between the two, purges from the old worker get 401; the purge outbox keeps them and the new worker drains them.
3. Check: `select count(*) from purge_outbox` returns to 0 within a few minutes; no `purge-stuck` alarm.

## Rotating the Redis auth token

ElastiCache supports a rotate-then-set sequence that keeps both tokens valid in between:

1. `aws elasticache modify-replication-group --replication-group-id <id> --auth-token <new> --auth-token-update-strategy ROTATE --apply-immediately`; wait for `available`.
2. Update `REDIS_URL` in `superme-<env>/app` with the new token; force new deployments of `api` and `worker`.
3. `aws elasticache modify-replication-group … --auth-token <new> --auth-token-update-strategy SET --apply-immediately` to drop the old token.
4. Then bring Terraform in line (the token is `random_password.redis`, so `terraform apply -replace=random_password.redis` would create yet another token: plan this with the owner instead of running it blindly).

## Third-party keys (`ANTHROPIC_API_KEY`, `TURNSTILE_SECRET`)

Create the new key at the provider, put it in the secret, force a new deployment of the one service that uses it (`worker` or `api`), check one draft or one sign-in, then revoke the old key at the provider.

## CloudFront origin header

The value is in Terraform state and in the CloudFront and ALB configuration. Rotating it means a Terraform change that updates both; during propagation CloudFront edges with the old value get 403 from the ALB. Do it in a quiet hour, with `terraform plan` reviewed and the owner's approval.
