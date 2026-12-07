# Super Me — Alerts and first response

Every CloudWatch alarm in `infra/terraform/monitoring.tf`, what it means and what to do first. Alarms email the
address in `alarm_email` through SNS: the `<env>-alarms` topic in ap-south-1, and a second topic of the same name in
us-east-1 for the WAF alarm. Keep this file and `monitoring.tf` in step.

**Owners are not assigned yet.** Before launch, put a named person or rota in the Owner column. An alarm nobody owns
is not monitoring.

Severity:
- **P1:** users cannot sign in, or private data may be exposed. Respond now, any hour.
- **P2:** a feature is degraded, or will fail soon if ignored. Respond the same working day.
- **P3:** worth a look; no user impact yet.

Logs: CloudWatch log groups `/superme/<env>/{web,api,worker,migrate}`. Every API response carries `x-request-id`;
search the API log for it (`reqId`) and the worker log for `rid` to follow one request into its jobs (SM-031).
Logs never contain story text, codes or tokens. Do not paste profile content into tickets.

| Alarm | Sev | Owner | Section |
|---|---|---|---|
| `worker-silent` | P1 | _assign_ | [worker-silent](#worker-silent) |
| `queue-age-email` | P1 | _assign_ | [queue-age](#queue-age) |
| `job-failed-email` | P1 | _assign_ | [job-failed](#job-failed) |
| `ses-bounce-rate`, `ses-complaint-rate` | P1 | _assign_ | [ses-reputation](#ses-reputation) |
| `ecs-tasks-web`, `ecs-tasks-api` | P1 | _assign_ | [ecs-tasks](#ecs-tasks) |
| `alb-5xx` | P1 | _assign_ | [alb-5xx](#alb-5xx) |
| `ecs-tasks-worker` | P2 | _assign_ | [ecs-tasks](#ecs-tasks) |
| `queue-age-drafts`, `queue-age-revalidate` | P2 | _assign_ | [queue-age](#queue-age) |
| `job-failed-drafts`, `job-failed-revalidate` | P2 | _assign_ | [job-failed](#job-failed) |
| `purge-stuck` | P2 | _assign_ | [purge-stuck](#purge-stuck) |
| `draft-swept` | P2 | _assign_ | [draft-swept](#draft-swept) |
| `heartbeat-write` | P2 | _assign_ | [heartbeat-write](#heartbeat-write) |
| `waf-blocked` | P2 | _assign_ | [waf-blocked](#waf-blocked) |
| `db-cpu`, `db-conn`, `redis-mem` | P2 | _assign_ | [data-tier](#data-tier) |
| `alb-p95` | P3 | _assign_ | [alb-p95](#alb-p95) |
| `draft-fallback`, `ai-budget-exhausted`, `ai-budget-unavailable` | P3 | _assign_ | [ai-degraded](#ai-degraded) |

---

### worker-silent

The worker logs `queue.stats` every minute; none for 10 minutes. Sign-in emails, drafts and cache purges have stopped.

1. ECS console → `worker` service: is a task running? Check the stopped tasks' "stopped reason".
2. Worker log: last lines before the gap. `heartbeat` or Redis errors point to Redis (see [data-tier](#data-tier)).
3. If the task is running but silent, stop it; ECS starts a new one. If new tasks fail to start, roll back the last
   deploy (`docs/ops/ROLLBACK.md`, when written under SM-017; until then redeploy the previous image tag).

Expected, not an incident: the worker service scaled to 0 on purpose. Disable the alarm while that lasts.

### queue-age

The oldest job ready to run has waited longer than the limit (`email` 2 min, `drafts` and `revalidate` 5 min). The
worker is running but not keeping up, or is stuck on something.

1. Worker log: `queue.stats` lines show `waiting`, `active` and `failed` per queue. Rising `waiting` with `active` at
   the concurrency limit means too much work; `active` at 0 means the consumer is stuck.
2. `email`: check SES throttling and errors in the worker log (`job.failed` with `queue: "email"`).
3. `drafts`: check the AI provider (latency, errors); the sweeper rescues drafts stuck over 15 minutes.
4. If the worker is stuck, stop its task; ECS replaces it. If it is overloaded, raise `worker_count`.

### job-failed

Job attempts are failing (each retry counts). Email: more than 3 in 5 minutes; others: more than 10.

1. Worker log: `job.failed` lines carry `queue`, `attempts`, `err` and `rid`. Group by `err`.
2. Email: SES errors (sandbox, unverified identity, throttling, suppression list). People cannot sign in.
3. Drafts: provider errors; drafts still finish through the offline fallback after the last attempt.
4. Revalidate: the web tier's `/api/revalidate` or CloudFront invalidation is failing; see [purge-stuck](#purge-stuck).

### ses-reputation

Bounce rate above 3% (AWS reviews accounts at 5%) or complaint rate above 0.05% (AWS reviews at 0.1%). AWS may pause sending,
which stops all sign-in.

1. SES console → Reputation metrics and the suppression list.
2. A burst of sign-in requests to invalid addresses is the usual cause (bots). Check the WAF, Turnstile
   (`bot_check` errors in the API log) and the `otp:*` rate limits.
3. Do not disable bounce handling. Contact AWS support if sending is paused.

### ecs-tasks

A service ran fewer tasks than its minimum for 10 minutes: tasks are crashing, failing their health checks (web:
`/api/healthz`; API: `/health/live`; worker: heartbeat), or cannot start.

1. ECS console → service → stopped tasks → "stopped reason" and exit code.
2. "Task failed container health checks": read that task's log. For the worker, see [heartbeat-write](#heartbeat-write).
3. "CannotPullContainerError" or start failures right after a deploy: roll back to the previous image tag.
4. On a new environment this alarm can fire once before Container Insights has data; it clears by itself.

### alb-5xx

More than 25 server errors in 5 minutes from the web tier.

1. Web log for errors; API log for `[req <id>]` error lines and `dependency unavailable` (Redis or Postgres down
   or slow: SM-039).
2. Started right after a deploy: roll back.

### alb-p95

Web response time p95 above 1.5 s. Check CPU and memory of web and API tasks, `db-cpu`, and slow queries.

### purge-stuck

A cache purge has failed 5 times in a row (SM-002). Privacy does **not** depend on it: every profile request checks
visibility first (SM-001). But edits and new photos may show stale for a while.

1. Worker log: `purge.stuck` lines carry the error. A 401 from `/api/revalidate` means `REVALIDATE_SECRET` differs
   between web and worker; a CloudFront error means IAM or the distribution id.
2. Rows wait in `purge_outbox` and are retried with backoff; they clear once the cause is fixed.

### draft-swept

The sweeper found drafts stuck in `queued` or `generating` for over 15 minutes and gave them the fallback (SM-026).
Draft jobs are being lost.

1. Look for a Redis failover or worker restarts at that time (`ecs-tasks-worker`, `worker-silent`).
2. One-off after a failover: no action. Repeated: check Redis persistence and the worker's stopped tasks.

### heartbeat-write

The worker cannot write `/tmp/superme-worker-heartbeat`, so its ECS health check fails and ECS keeps replacing it.
Usually a read-only or full filesystem after a task-definition change. Check the worker task definition; roll back if it
changed.

### waf-blocked

The WAF blocked more than 1,000 requests in 5 minutes. Either an attack (no action beyond watching) or the rules are
blocking real people (SM-016).

1. WAF console (us-east-1) → sampled requests: which rule, which paths.
2. Rules, in order: `aws-common`, `aws-ip-reputation`, `body-size` (over 8 KB, except profile and draft saves),
   `limit-auth` (100 per 5 min per IP), `limit-draft-writes` (100), `limit-draft-polling` (1,500, GET only),
   `limit-profile-lookups` (1,000 single-segment page requests). Blocks on sign-in, drafts or profile pages from
   many different addresses look like false positives, often several people behind one mobile carrier's address.
3. To stop blocking while you investigate, set `waf_count_mode = true` for that environment and apply: every rule
   then counts instead of blocking (SM-016). Raise the specific limit in `edge.tf`, then switch back.

### data-tier

`db-cpu` above 70%, `db-conn` above 150, or `redis-mem` above 75%.

- Redis must not evict (`noeviction`): at 100% writes fail and sign-in stops. Find what grows (`queue.stats` failed
  counts, rate-limit keys) before resizing.
- Postgres connections: API and worker pools are bounded per task; a jump means more tasks or leaked connections.

### ai-degraded

<a id="draft-fallback"></a>

`draft-fallback`: more than 10 drafts used the offline drafter in 15 minutes. `ai-budget-*`: the daily model-call
budget is used up, or Redis could not be asked (SM-005). Drafts still work, with lower quality.

1. Provider status and the worker's `draft.fallback` errors.
2. Budget exhausted with normal traffic: raise `AI_DAILY_CALL_BUDGET`. With unusual traffic: look for abuse first.
