# Super Me — Remediation Tracker

Last updated: 2026-12-06 (Stage 1 audit complete). **No remediation has started. It is waiting for owner approval.**

Status values: Open · In Progress · Fixed — Pending Verification · Verified Fixed · Accepted Risk · Not Applicable.
"Approval" marks a change to product semantics, a destructive step, or something that needs AWS or GitHub access, and so needs an explicit owner decision before work starts.

## Prerequisite (before any fix can be verified)

| Step | Why | Status |
|---|---|---|
| P-1. Install Node 22 and pnpm 10 (corepack) and Docker on the dev machine, or use a dev container | No build, typecheck or test could run during the audit | Open |
| P-2. Initialise git (`git init`, first commit of the current tree) | The folder has no git history, so diffs and rollback are impossible. CLAUDE.md §4 requires reviewing diffs | Open — Approval |
| P-3. Run the baseline: `pnpm install --frozen-lockfile`, `pnpm -r build`, `pnpm -r typecheck`, the shared unit tests, the API integration tests and Playwright | Record the green or red baseline before any change | Open |
| P-4. Run `pnpm audit --prod` and gitleaks | Dependency and secret status is unverified | Open |

## Phased plan

Phases follow CLAUDE.md §3. Each fix is a small, separate change with its own regression test. Unrelated items are never combined.

### Phase A — Hygiene (fast, low risk)

| ID | Sev | Status | Change | Regression test | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-007 | Med | Open — Approval (deletes a file) | Delete `dump.rdb`; add `*.rdb` to `.gitignore` and `.dockerignore`; disable local Redis RDB persistence | CI check: no `*.rdb` tracked | P-2 | No |
| SM-029 | Low | Open | Guard test DB and Redis URLs (`_test` DB, local or CI host, Redis DB not 0) | Setup aborts on a non-test URL | P-1 | No |
| SM-028 | Low | Open — Approval (workflow change) | Add ESLint, `pnpm audit`, gitleaks, `terraform fmt`/`validate`, tfsec or checkov, and Trivy to CI | Seeded secret or vulnerable dependency fails CI on a throwaway branch | P-1, P-2 | No |

### Phase B — Critical privacy (release blocker)

| ID | Sev | Status | Change | Regression test | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-001 | **Crit** | Open | Shared Next.js cache handler on Redis, so revalidation reaches every web task. Add a fail-safe privacy guard on the profile and OG read path (privacy epoch or mode check) | Two Next.js instances: public, then private, gives 404 on **every** instance within the SLA; also hide-field, delete and OG image; concurrent reads during the change | P-1, P-3 | Final verification yes |
| SM-002 | High | Open | Transactional purge outbox, drained until success; dead-letter queue plus metric; missing `REVALIDATE_SECRET` is a startup error outside development | Revalidate endpoint fails N times and privacy still holds; Redis down at enqueue and the purge is not lost | SM-001 design | Partly (CloudFront SWR) |

### Phase C — High security

| ID | Sev | Status | Change | Regression test | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-003 | High | Open | Atomic OTP verify in a Lua script (increment first, then compare, then delete on success); per-email and per-IP verify limits | 50 concurrent wrong guesses give at most 5 evaluated; per-email cap across reissued codes | — | No |
| SM-020 | Low | Open | (Same change as SM-003.) User insert with `ON CONFLICT` | 2 parallel correct verifications give one 200 and no 500 | SM-003 | No |
| SM-004 | High | Open | `trustProxy` set to the hop count or CIDRs; one canonical client-IP header from `CloudFront-Viewer-Address`, trusted only from internal callers | Spoofed `X-Forwarded-For` ignored; per-IP limit holds with rotated `X-Forwarded-For` | — | Yes (confirm the hop chain on staging) |
| SM-005 | High | Open | Turnstile on anonymous draft creation; global daily AI budget in Redis plus alarm; SDK `maxRetries: 0`; cross-draft refine cap | Cookie-less, `X-Forwarded-For`-rotating draft spam is limited; budget exhaustion gives 429 or fallback; provider call count per job | SM-004 | No |
| SM-006 | Med | Open | No plaintext code in the job (encrypt, or generate in the worker); `removeOnComplete` true and short `removeOnFail` for email; never log the OTP subject; refuse console transport in production | Redis scan finds no code after `otp/request`; console log contains no code | — | No |

### Phase D — Data integrity and privacy

| ID | Sev | Status | Change | Regression test | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-008 | Med | Open | URL, email and phone refinements in `ProfileContentSchema`; reject client `photo`; plan CSP tightening (report-only first) | Unit: bad schemes rejected; API: 400 on `PUT /me/profile` and `/drafts/:id`; e2e: rendered `href` values are safe | — | No |
| SM-009 | Med | Open — Approval (product) | Stop auto-publishing the account email, or make it an explicit opt-in | Publish with no contact email gives an empty public email | — | No |
| SM-010 | Med | Open | Check the code before the consent check; identical responses for known and unknown emails | Same status and code for both | SM-003 | No |
| SM-011 | Med | Open — Approval (product) | CSPRNG and longer suffix, or a token for link-only profiles; WAF 404 rate rule | Entropy unit test; enumeration rate-limited | SM-015 | WAF yes |
| SM-025 | Low | Open | Forward migration: FK on `published_version_id`, trigger blocking version `UPDATE`; conflict-safe handle and profile inserts | Concurrent publish gives 200 or 409, never 500; version `UPDATE` raises | P-3 | No |
| SM-026 | Low | Open — Approval (expiry semantics) | Extend expiry on claim; batched cleanup; stuck-draft sweeper; refine `jobId` | Stuck draft is recovered; duplicate job ignored | — | No |
| SM-030 | Low | Open | Clear the create-flow `localStorage` on sign-out | e2e: key removed | — | No |
| SM-033 | Info | Open — Legal review | Retention policy for consents and audit, processor disclosure, export scope, send the deletion email | Per legal decision | Legal | No |

### Phase E — Reliability and architecture

| ID | Sev | Status | Change | Regression test | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-012 | Med | Open — Approval (Terraform) | Web-only `/healthz`; point the ALB at it; health-check grace period | API down, and the web health check and cached profiles still serve | — | Yes |
| SM-013 | Med | Open — Approval (Terraform) | ECS `healthCheck` for the API; worker heartbeat plus `healthCheck` | Heartbeat fails when Redis is closed | — | Yes |
| SM-014 | Med | Open — Approval (Terraform) | Metric filters and alarms: job failures, revalidate failures, queue age, AI fallback, SES bounces, WAF blocks; runbook with owners | Forced failure in staging raises an alarm | SM-031 | Yes |
| SM-015 | Med | Open | Restrict the browser rewrite to an allowlist (`auth`, `drafts`, `me`); keep `/public` and `/health` internal | `/api/v1/public/sitemap` from the browser gives 404; the sitemap page works | — | No |
| SM-018 | Low | Open | Turnstile: fail-closed policy in production, check `hostname` and `action` | Mocked 5xx and hostname mismatch | — | No |
| SM-019 | Low | Open | Absolute session lifetime; re-authentication for export and delete; `__Host-` cookie (migration path) | Old session rejected despite activity | — | No |
| SM-021 | Low | Open | Dedicated `OTP_HMAC_KEY` with previous-key rotation; runbook | Old-key code verifies during the window | — | Secrets yes |
| SM-022 | Low | Open | Multi-code validity or a requester-aware cap | Victim's earlier code still works | SM-004 | No |
| SM-023 | Low | Open — Approval (Terraform) | Block `/api/revalidate` at CloudFront or WAF | Public request gives 403 | — | Yes |
| SM-027 | Low | Open | Strict nested tool schema; escape delimiter tags; cost per job | Injection and malformed-output tests (mocked model) | — | No |
| SM-031 | Info | Open | Request and job correlation IDs; optional Sentry with scrubbing | Log line carries `request_id` end to end | — | No |
| SM-039 | Med | Open | Finite Redis retries and `commandTimeout` for the API client (BullMQ keeps `null`); pg `connectionTimeoutMillis` and `statement_timeout`; Fastify `requestTimeout`; web fetch timeouts; bounded readiness probe | Redis or Postgres stopped gives 503 within N s on `otp/request` and `/health` | — | No |
| SM-042 | Info | Open | Audit `profile.update`, `user.export`, session revocations and `otp.lockout`; write security events inside the transaction | One audit row per action, with no content values | SM-033 | No |

### Phase F — Performance (measure first; see PERFORMANCE_REPORT §5)

| ID | Sev | Status | Change (only after a measured baseline) | Verification | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-034 | Med | Open — needs measurement | Call `/me` on profile pages only when a signed-in hint cookie exists | Before and after: origin requests per profile view | P-3 | Staging |
| SM-035 | Low | Open — needs measurement | Polling backoff, or SSE | Database queries per second during N create flows | — | No |
| SM-036 | Low | Open — needs measurement | Size pools against concurrency and RDS `max_connections` | Pool wait time under burst | — | Staging |
| SM-037 | Low | Open | Version and audit retention; batched deletes | `EXPLAIN` plus row growth | SM-033 | No |
| SM-038 | Info | Open — needs measurement | Queue-depth scaling for the worker | Scale-out test | SM-014 | Yes |

### Phase G — Infrastructure and deployment

| ID | Sev | Status | Change | Verification | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-016 | Med | Open — Approval (WAF) | Exclude polling from the rate rule; Count mode first; `SizeRestrictions_BODY` override | Staging load test from one IP | SM-035 | Yes |
| SM-017 | Med | Open — Approval | Plan on PR, apply the approved plan; production restricted to `main` with reviewers; deploy role in Terraform with OIDC `sub` condition; rollback runbook and rehearsal; richer smoke tests | Staging deploy and rollback rehearsal | P-2 | Yes |
| SM-024 | Low | Open — Approval (Terraform) | Separate migrate role; scan gate; pin Actions to SHAs; checksum for the CA bundle; document state-bucket access | `terraform plan` review | SM-028 | Yes |
| SM-032 | Info | Open | Verify the CloudFront cache key for RSC and HTML, and its cookies | Staging header tests | Staging | Yes |
| SM-040 | Low | Open — Approval (Terraform) | Separate `api` and `worker` task roles; `ANTHROPIC_API_KEY` to the worker only, `TURNSTILE_SECRET` to the API only | IAM policy simulator on staging | — | Yes |
| SM-041 | Info | Open — Decision | Decide on customer-managed KMS keys before launch (changing the RDS key later needs a snapshot and restore) | `terraform plan` review | — | Yes |

## Finding record fields (brief §11)

| Field | Current value for every finding SM-001 to SM-042 |
|---|---|
| Evidence | `SECURITY_FINDINGS.md` and `PERFORMANCE_REPORT.md`, per finding |
| Root cause | `INITIAL_AUDIT_REPORT.md` Appendix A, per finding |
| Proposed fix | The "Change" column above |
| Files changed | **None.** No remediation has started |
| Regression tests | The "Regression test" or "Verification" column above. **None written yet** |
| Verification status | **Not started.** No test or scan has been executed (no toolchain on the audit machine) |
| Remaining risk | The full risk described in the finding, until it is fixed and verified |

## Fix log

None yet. For each fix, record: finding ID, root cause, files changed, migration or infrastructure impact, regression test added, commands run, actual results, remaining risk.
