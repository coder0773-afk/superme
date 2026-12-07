# Super Me — Security, Privacy and Reliability Findings

Audit date: 2026-12-06. Stage 1, read-only. No application code, migrations, Terraform or workflows were changed.

## How to read this register

- **Finding IDs** (`SM-###`) are shared by every report in `docs/audit/`. `REMEDIATION_TRACKER.md` tracks their status.
- **Severity:** Critical, High, Medium, Low, Informational.
- **Status:**
  - **Confirmed**: the defect is shown by the code or configuration itself.
  - **Potential**: a plausible risk that depends on runtime or library behaviour we have not yet observed.
  - **Requires live-environment verification**: can only be settled against deployed AWS or GitHub settings.
- **Nothing was executed.** This machine has no Node.js, pnpm, Docker, PostgreSQL, Redis or Terraform (see `INITIAL_AUDIT_REPORT.md` §2). Every finding comes from code and configuration inspection, apart from SM-007, which inspected a file. "Confirmed" means confirmed by static analysis. Each finding lists the regression test that must reproduce it before any fix is called complete.
- **Not yet deployed.** The repository states that the Terraform and Docker images have never been applied to a real AWS account (`README.md`, `infra/README.md`). No finding is known to be exploitable in production today. Several are **release blockers**.

## Summary

| ID | Severity | Status | Title |
|---|---|---|---|
| SM-001 | **Critical** | Confirmed | Privacy changes are not enforced across web tasks: per-task ISR cache plus single-task revalidation |
| SM-002 | High | Confirmed | Privacy depends on asynchronous cache invalidation with no fail-safe or alert |
| SM-003 | High | Confirmed | OTP attempt counter is not atomic, and the verify endpoint is not throttled, which enables brute force |
| SM-004 | High | Confirmed | Client IP comes from a spoofable `X-Forwarded-For` (`trustProxy: true`) |
| SM-005 | High | Confirmed | AI drafting can be abused for cost and denial of service: anonymous limits can be bypassed and there is no global budget |
| SM-006 | Medium | Confirmed | Plaintext OTP codes and email addresses are kept in BullMQ job payloads, and console transport logs the code |
| SM-007 | Medium | Confirmed — Verified Fixed (locally) | `dump.rdb` (Redis snapshot with OTP codes, emails, IPs) is in the repository root |
| SM-008 | Medium | Confirmed gap / Potential XSS | Editor and draft-update input skip URL, email and phone validation |
| SM-009 | Medium | Confirmed | The verified account email is published on the public profile by default, without notice |
| SM-010 | Medium | Confirmed | Email enumeration through `consent_required` on `/auth/otp/verify` |
| SM-011 | Medium | Confirmed | "Public link" handles can be guessed and enumerated (name plus 4 base-36 characters from `Math.random`, no throttling) |
| SM-012 | Medium | Confirmed | The web target group's ALB health check depends on the API, Postgres and Redis |
| SM-013 | Medium | Confirmed | No ECS health checks for the API and worker tasks |
| SM-014 | Medium | Confirmed | No alarms for queue failures, invalidation failures, AI, SES or WAF |
| SM-015 | Medium | Confirmed | Expensive public endpoints are unauthenticated, uncached and unthrottled |
| SM-016 | Medium | Potential | WAF rate rule counts draft polling, so users behind shared or CGNAT IPs can be blocked; managed rules may block profile saves |
| SM-017 | Medium | Requires live verification | Deployment controls: auto-approved full `terraform apply`, production deploys from any ref, deploy role not in the repo, no rollback runbook |
| SM-018 | Low | Confirmed | Turnstile fails open and skips hostname and action checks |
| SM-019 | Low | Confirmed | Sessions slide forever with no absolute lifetime; cookie lacks the `__Host-` prefix |
| SM-020 | Low | Confirmed | Two concurrent correct OTP verifications both succeed; a new-user race returns 500 |
| SM-021 | Low | Confirmed | `COOKIE_SECRET` is both the OTP HMAC key and an unused cookie-signing secret; no rotation process |
| SM-022 | Low | Confirmed | Anyone can lock a person out of sign-in by requesting codes for their email |
| SM-023 | Low | Confirmed | `/api/revalidate` is reachable from the internet (protected by a secret) |
| SM-024 | Low | Confirmed | Least-privilege and supply-chain gaps (migrate role, non-gating ECR scan, unpinned Actions, unchecked `ADD`) |
| SM-025 | Low | Confirmed | Database integrity: no FK on `published_version_id`, duplicated handle state, races that return 500 |
| SM-026 | Low | Confirmed | Draft lifecycle: claimed drafts expire after 7 days; lost jobs leave drafts stuck in `queued`; refine is not idempotent |
| SM-027 | Low | Confirmed | AI gateway hardening: nested schema not strict, up to 6 provider calls per draft, delimiter injection |
| SM-028 | Low | Confirmed | CI has no lint, dependency audit, secret scan or IaC scan |
| SM-029 | Low | Confirmed | The integration test resets whichever database `TEST_DATABASE_URL` points at, without a guard |
| SM-030 | Low | Confirmed | The story text stays in `localStorage` after sign-out |
| SM-031 | Informational | Confirmed | Sentry is effectively disabled; no request correlation IDs |
| SM-032 | Informational | Requires live verification | CloudFront cache key versus Next.js RSC requests and cookies |
| SM-033 | Informational | Legal review | DPDP technical items for qualified legal review |
| SM-039 | Medium | Confirmed config; runtime behaviour Potential | No timeouts on Redis, Postgres or HTTP in the API, so a Redis or database outage leaves requests hanging |
| SM-040 | Low | Confirmed | API and worker share one IAM role and one set of secrets |
| SM-041 | Informational | Accepted Risk | Encryption uses AWS-managed keys only; logs and SNS are not encrypted with a customer-managed key |
| SM-042 | Informational | Confirmed | Audit trail covers only 4 kinds of action |
| SM-043 | High | Confirmed (local); **Verified Fixed** locally | The production web image proxies `/api/v1` to `localhost:4000`: the rewrite destination is fixed at build time and the image is built without `API_INTERNAL_URL` |

Performance findings SM-034 to SM-038 are in `PERFORMANCE_REPORT.md`.

---

## Critical

### SM-001 — Privacy changes are not enforced across web tasks (per-task ISR cache)

- **Severity:** Critical. Release blocker: "No private profile exposure through API, Next.js, ISR or CloudFront".
- **Status:** Confirmed. Reproduced locally on 2026-12-06 with two standalone web instances (`apps/web/test/privacy-cache.test.ts`): 8 of 10 checks failed on the unfixed code. **Remediation: Fixed — Pending Verification** (two-instance web suite 10/10; API meta test passes against Postgres and Redis; CloudFront/ALB staging verification pending). See the fix log in `REMEDIATION_TRACKER.md`.
- **Component:** web (Next.js ISR), worker (revalidation), edge (CloudFront), ECS.
- **Evidence:**
  - `apps/web/app/[handle]/page.tsx:15` sets `export const revalidate = 86400`, so each profile page is cached for 24 hours. `apps/web/lib/server-api.ts:17` tags the data fetch with `profile:<handle>`.
  - `apps/web/next.config.ts` sets no `cacheHandler` or `cacheHandlers`. Next.js therefore keeps its ISR and data cache **on each task's local filesystem and memory**.
  - `infra/terraform/ecs.tf:49` sets `WEB_INTERNAL_URL = "http://web:3000"`, a Service Connect alias that load-balances to **one** web task per request.
  - `apps/api/src/worker.ts:25-43` (`runRevalidate`) sends **one** `POST /api/revalidate` to that alias, so `revalidateTag` / `revalidatePath` (`apps/web/app/api/revalidate/route.ts:13-14`) clear the cache on a single task only.
  - `infra/terraform/envs/production.tfvars` sets `web_count = 2`, and `ecs.tf:229-237` autoscales web up to `max_tasks = 10`.
  - `infra/terraform/edge.tf:138-146`: the default CloudFront behaviour uses `Managed-UseOriginCacheControlHeaders-QueryStrings`, so it caches whatever `s-maxage` Next.js returns for ISR pages.
- **Scenario:**
  1. Alice's profile is public. Web tasks A and B have both rendered and cached it.
  2. Alice switches to **private** (`PUT /me/profile/mode`). The API is correct from that moment (`profiles.service.ts:123`).
  3. The worker's revalidate POST reaches task A only. CloudFront is invalidated.
  4. The next visitor's request misses CloudFront and goes through the ALB to task B. Task B still holds the old public HTML and RSC payload, serves it, and CloudFront **caches it again** for `s-maxage`.
  5. Alice's "private" profile stays publicly served for up to 24 hours, and longer if stale-while-revalidate applies at the edge.
- **Other paths with the same exposure:**
  - Hiding fields (email, phone, sections) through `PUT /me/profile`.
  - Account deletion (`deleteAccount`).
  - The share image (`[handle]/opengraph-image.tsx`), which uses the same tagged fetch.
  - In reverse, a private-to-public change can keep serving a cached 404 from the other tasks. This is an availability problem, not a privacy one.
- **Impact:** Personal data the owner has explicitly withdrawn stays publicly accessible. That breaks the product's core privacy promise ("a profile made private disappears within about a minute", README) and the DPDP expectation that withdrawal takes effect. It affects every user who changes privacy or deletes their account while more than one web task runs, which is always the case in production.
- **Remediation:** Make privacy an authorisation property on the read path. Do not treat it as a cache-invalidation feature. Options, which can be combined:
  1. **Shared cache:** configure a shared Next.js cache handler backed by the existing Redis, or a dedicated logical DB, so a single `revalidateTag` applies to every task.
  2. **Fan-out:** have the worker revalidate every web task (discover task IPs) instead of one Service Connect alias. This is fragile during scale-out, so prefer option 1.
  3. **Fail-safe read path:** shorten the edge and ISR lifetime for profile pages, and/or add a cheap authoritative check. For example, keep a per-handle "privacy epoch" in Redis that the page or middleware compares against the cached render, refusing to serve a render older than the latest privacy change.
  4. Keep CloudFront invalidation, but treat it as an optimisation, not as the enforcement mechanism.
- **Regression tests:**
  - Integration or e2e test with **two** Next.js instances sharing one API: make a profile public, warm both instances, switch to private, then assert every instance returns 404 within the agreed SLA.
  - Repeat for hiding a field, account deletion and the OG image.
  - Concurrent-reads test: issue reads in a loop during the privacy change; no public 200 may appear after the API commit plus the SLA.
- **AWS access needed:** No for the fix and the local two-instance test. **Yes** for final verification behind CloudFront and the ALB with `web_count >= 2`.

---

## High

### SM-002 — Privacy depends on asynchronous invalidation with no fail-safe or alert

- **Severity:** High.
- **Status:** Confirmed, and by test on the unfixed code: a Redis failure after the commit returned **500** and no purge was recorded. **Remediation: Fixed — Pending Verification.** A transactional purge outbox is drained by the worker until each purge succeeds, with a `purge.stuck` alarm. Local tests and a real-worker smoke test pass; the CloudFront invalidation and the alarm still need checking on staging. Since SM-001, privacy no longer depends on purges at all. See the fix log in `REMEDIATION_TRACKER.md`.
- **Component:** worker, web, edge, monitoring.
- **Evidence:**
  - `profiles.service.ts:35-37`: the `revalidate()` call is enqueued **after** the database commit. If Redis is down at that moment, the enqueue throws and the user gets a 500 even though the privacy change already committed. No purge is ever queued.
  - `queues.ts:17`: revalidate jobs get 3 attempts with exponential backoff from 1 second (about 7 seconds in total). After that the job is only logged (`worker.ts:58`). There is no alarm (see SM-014) and no reconciliation.
  - `worker.ts:26` silently returns `'skipped'` when `REVALIDATE_SECRET` is unset. Production config refuses to start without it (`config.ts`), but staging and other environments do not.
  - Next.js ISR sends `s-maxage` together with `stale-while-revalidate`. If CloudFront honours it, the edge can serve stale content after expiry until an invalidation arrives. This needs live verification.
- **Scenario:** The web tier is redeploying, or `/api/revalidate` returns 5xx for about 10 seconds. The revalidate job fails three times and is dropped. The private profile is served from ISR and CloudFront for up to 24 hours, and nobody is alerted.
- **Impact:** Same data exposure as SM-001, even with a single web task.
- **Remediation:**
  - Use a transactional outbox: write a `cache_purge` row in the same database transaction as the privacy change, and have the worker drain it until it succeeds.
  - Allow more attempts, with a dead-letter queue and an alarm.
  - Rely on the authoritative read-path check from SM-001 option 3, so a failed purge cannot bypass privacy.
  - Make a missing `REVALIDATE_SECRET` a startup error in every non-development environment.
- **Regression tests:**
  - Make the revalidate endpoint fail N times and assert that privacy still holds and that an alert metric is emitted.
  - Make Redis unavailable at enqueue time and assert the purge is not lost.
- **AWS access needed:** Partly, to verify CloudFront's stale-while-revalidate behaviour.

### SM-003 — OTP attempt counter is not atomic, and verification is not throttled

- **Severity:** High. Leads to account takeover.
- **Status:** Confirmed in code and by test: the unfixed code evaluated 50 of 50 concurrent guesses. **Remediation: Verified Fixed (locally)**: atomic Lua verify plus a per-IP limit; `apps/api/test/otp.test.ts` passes 8/8 against Redis 7.4. See the fix log in `REMEDIATION_TRACKER.md`.
- **Component:** `apps/api/src/auth/otp.service.ts` (`verify`), `auth.controller.ts`, WAF.
- **Evidence:**
  - `otp.service.ts:44-59`: `verify()` does `GET otp:<email>`, compares in JavaScript, then `TTL` and `SET` with `attempts + 1`. This read-modify-write is not atomic. N concurrent wrong guesses all read the same `attempts` value, and later writes overwrite earlier ones, so the 5-attempt cap does not bound concurrent guesses.
  - `auth.controller.ts:33-47`: `POST /auth/otp/verify` has **no** per-IP, per-email or global rate limit and no Turnstile check. Only `otp/request` is protected.
  - `edge.tf:229-276`: the WAF limit is 100 requests per 5 minutes **per IP**, which a distributed attacker spreads across many IPs. Rate-based rules also react with a delay.
  - Codes are 6 digits (`crypto.ts:10`), so there are 10⁶ possibilities. Each new code resets `attempts` to 0 (`otp.service.ts:37-38`).
- **Scenario:** An attacker requests a code for `victim@example.com`, then sends thousands of concurrent `verify` guesses from many IPs within the 10-minute life of the code. Each burst reads `attempts < 5`. With roughly 100k guesses per code window the success chance is about 10%. Repeating up to 5 codes per hour gives a real chance of taking over the account: the attacker can read the export, edit or delete the profile, and change privacy.
- **Impact:** Full account takeover for any email address, including the victim's personal data export.
- **Remediation:**
  - Make verification atomic: a Lua script, or `WATCH`/`MULTI`, or `HINCRBY` on an attempts field followed by a compare. Increment **before** comparing, and delete on success in the same atomic step (this also fixes SM-020).
  - Add a per-email verify counter (for example 10 per hour across codes) and a per-IP verify limit. These depend on SM-004 being fixed.
  - Optionally require Turnstile on verify after N failures.
  - Consider a global anomaly alarm on the ratio of failed to successful verifications.
- **Regression tests:**
  - Fire 50 concurrent wrong `verify` calls for one code; assert at most 5 are evaluated and the rest return `too_many_attempts`.
  - Fire concurrent correct and wrong calls; assert exactly one session is created.
  - Assert the per-email verify cap holds across reissued codes.
- **AWS access needed:** No.

### SM-004 — Client IP is spoofable through `X-Forwarded-For`

- **Severity:** High. It enables SM-005, and it weakens SM-003 limits and consent evidence.
- **Status:** Confirmed in code and configuration, and by test: on the unfixed code, 21 code requests with rotating `X-Forwarded-For` all succeeded (limit 20). **Remediation: Fixed — Pending Verification.** Local tests pass; the real CloudFront → ALB header chain (2 trusted hops) still has to be confirmed on staging (AWS checklist #4). See the fix log in `REMEDIATION_TRACKER.md`.
- **Component:** `apps/api/src/app.ts:37`, `apps/api/src/common/request.ts:6`, Terraform edge.
- **Evidence:**
  - `trustProxy: true` makes Fastify trust **every** hop and use the **left-most** `X-Forwarded-For` address as `req.ip`.
  - The request chain is browser → CloudFront → ALB → Next.js rewrite proxy → API.
  - The origin request policy `Managed-AllViewerExceptHostHeader` (`edge.tf:112`) forwards viewer headers, and each proxy appends to `X-Forwarded-For`. So the left-most value is whatever the client sent.
- **Scenario:** The attacker sends `X-Forwarded-For: <random>` on each request.
- **Impact:**
  - The per-IP limits `otp:ip` (20/h) and `draft:ip` (30/day) are bypassed (`otp.service.ts:36`, `drafts.service.ts:251`).
  - The `consents.ip`, `sessions.ip` and `audit_log.ip` values can be forged. These are the DPDP consent evidence (`auth.service.ts`, `audit.service.ts`).
  - Turnstile receives a forged `remoteip`.
  - Redis memory grows from rate-limit keys for arbitrary IPs. They expire, but `noeviction` makes any memory pressure fatal for OTP and queues.
- **Remediation:**
  - Set `trustProxy` to the exact number of trusted hops (CloudFront, ALB, Next.js, so 3; verify on staging) or to the known proxy CIDRs.
  - Better: have the web tier pass one canonical client-IP header derived from `CloudFront-Viewer-Address` (enable it in the origin request policy). Have the API read only that header, and only from the internal network.
  - Strip any client-supplied value of that header at the edge.
- **Regression tests:**
  - With `X-Forwarded-For: 1.2.3.4` and a spoofed canonical header, the API-derived IP equals the real peer or edge-provided address.
  - The per-IP OTP limit holds when `X-Forwarded-For` rotates.
- **AWS access needed:** Yes, to confirm the CloudFront and ALB header behaviour and the hop count on staging.

### SM-005 — AI drafting abuse: cost and denial of service

- **Severity:** High.
- **Status:** Confirmed, and by test on the unfixed code: anonymous drafts were accepted without or with a forged Turnstile token, and one draft attempt made 3 provider calls on a 529. **Remediation: Fixed — Pending Verification** (local tests pass; the Turnstile widget in the create flow and the CloudWatch alarm need checking on staging). See the fix log in `REMEDIATION_TRACKER.md`.
- **Component:** `apps/api/src/drafts/*`, worker, WAF.
- **Evidence:**
  - `drafts.controller.ts:17-21`: a missing or overlong `sm_anon` cookie mints a fresh anonymous identity. The per-anonymous limit (3 per day, `drafts.service.ts:250`) is keyed to a cookie the client throws away.
  - The per-IP limit (30 per day, `drafts.service.ts:251`) can be spoofed (SM-004).
  - `POST /drafts` has no Turnstile or proof-of-work.
  - There is no global or daily budget and no circuit breaker in `AiGateway`.
  - Each draft can make up to 6 provider calls: SDK `maxRetries: 2` (`ai-gateway.ts:25`) × 2 BullMQ attempts (`queues.ts:21`), each up to `max_tokens: 2000`.
  - `POST /drafts/:id/refine` allows 15 per draft per day (`drafts.service.ts:273`), so cost multiplies per draft.
  - The worker runs `concurrency: 8` on a single task (`worker.ts:53`).
- **Scenario:** A script without cookies, using rotating `X-Forwarded-For` values, posts 4,000-character stories. The only remaining brake is the WAF limit of 100 requests per 5 minutes per real IP, roughly 28,800 drafts per IP per day.
- **Impact:**
  - Unbounded Anthropic spend.
  - The single worker's drafts queue backs up, so real users time out after 90 seconds (`create-flow.tsx:71`).
  - The email queue shares the same worker process.
- **Remediation:**
  - Require Turnstile, or a signed short-lived proof, on anonymous `POST /drafts`.
  - Fix SM-004.
  - Add a global daily token or cost budget in Redis, checked in `AiGateway` with a fail-closed or fallback mode, and alarm on it.
  - Set a per-draft refine cap that also counts across drafts per user.
  - Consider SDK `maxRetries: 0` and letting BullMQ own retries.
- **Regression tests:**
  - Draft creation without cookies and with rotating `X-Forwarded-For` is rate-limited.
  - When the budget is exhausted the API returns 429 or 503, or falls back to the local drafter, and records a metric.
  - Count provider calls per job using a mocked client.
- **AWS access needed:** No, apart from WAF tuning.

---

## Medium

### SM-006 — Plaintext OTP codes and emails in BullMQ payloads

- **Severity:** Medium.
- **Status:** Confirmed. `dump.rdb` contains such jobs (see SM-007). **Remediation: Verified Fixed (locally)**: the code is sealed with AES-256-GCM in the job, email jobs are removed once sent, the console transport no longer logs the code (and is refused in production). `apps/api/test/email-otp.test.ts` passes 5/5. See the fix log in `REMEDIATION_TRACKER.md`.
- **Component:** `otp.service.ts:40`, `queues.ts:17,22`, `jobs/email.ts:38`.
- **Evidence:**
  - `queues.email.add('otp', { to: email, template: 'otp', data: { code } })` puts the plaintext code and the email in a Redis job hash.
  - `removeOnComplete: 1000` and `removeOnFail: 5000` keep up to 6,000 such payloads.
  - The design claims "only an HMAC of the code is stored" (`otp.service.ts:14`).
  - In `console` mode, `sendEmail` logs `subject="<code> is your Super Me code"` together with the recipient (`email.ts:38`).
- **Scenario:** Anyone with Redis read access, or with an ElastiCache snapshot (retained 3 days, `data.tf:65`) or an exported RDB, can read currently valid codes and email addresses.
- **Impact:** Bypasses OTP hashing; personal data sits in a cache tier.
- **Remediation:**
  - Use `removeOnComplete: true` (or `{ age: 600 }`) and short `removeOnFail` retention for the email queue.
  - Better: do not put the code in the job. Encrypt the code with a key the worker holds (AES-GCM), or have the worker generate and send the code while the API stores only the HMAC.
  - Never log subjects for the OTP template. Refuse `EMAIL_TRANSPORT=console` when `NODE_ENV=production`.
- **Regression tests:**
  - After `otp/request`, scan Redis (test DB) for the 6-digit code value; assert none is found.
  - In console mode, assert the log line does not contain the code.
- **AWS access needed:** No.

### SM-007 — Redis snapshot `dump.rdb` committed in the repository root

- **Severity:** Medium. Hygiene and data-handling risk.
- **Status:** Confirmed. Inspected read-only: key prefixes and counts only, values redacted. **Remediation: Verified Fixed (locally)**: file deleted with owner approval, snapshots ignored by Git and Docker, local Redis persistence off, CI fails if a snapshot is tracked. See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:**
  - `dump.rdb` (9.7 KB, `REDIS0010`) contains:
    - BullMQ queues `drafts`, `email`, `revalidate` and `maintenance`;
    - 4 email jobs with `"code":"<6 digits>"` values and recipient addresses (all `@example.com`, so apparently local test data);
    - 2 refine `"instruction"` payloads (user-written text);
    - rate-limit keys that embed IP addresses (`rl:otp:ip:<IP>`, `rl:draft:ip:<IP>`).
  - `.gitignore` and `.dockerignore` do not exclude `*.rdb`. The Dockerfiles copy only `packages/` and `apps/*`, so the file is **not** in the images.
- **Impact:** If the folder is pushed to a remote, shared, or created on a machine that held real data, codes, emails and user text leak. It is also evidence for SM-006.
- **Remediation:**
  - Delete the file (owner approval needed).
  - Add `*.rdb` and `dump.rdb` to `.gitignore` and `.dockerignore`.
  - Disable RDB persistence in local `docker-compose` Redis, or mount it to a volume outside the repository.
  - Add secret and PII scanning to CI (SM-028).
- **Regression test:** CI check that fails if `*.rdb` files are tracked.
- **AWS access needed:** No.

### SM-008 — Editor and draft-update input skip URL, email and phone validation

- **Severity:** Medium.
- **Status:** The validation gap is Confirmed, and by test on the unfixed code: `PUT /drafts/:id` accepted a `javascript:` link (200), and a client-set photo reached the public profile. Script execution is Potential. **Remediation: Fixed — Pending Verification**: one shared validator for links, email and phone; client `photo` ignored; the public view drops unsafe stored values. CSP: `script-src-attr 'none'` added and verified in the browser; `'unsafe-inline'` for script elements stays because nonces would end caching of public profiles (documented limit). See the fix log in `REMEDIATION_TRACKER.md`.
- **Component:** `packages/shared/src/schema.ts:9-14,37,39`, `profiles.service.ts:79`, `drafts.service.ts:279-284`, `apps/web/components/ProfileView.tsx:61,68,82`, `Avatar.tsx:7`, `next.config.ts` (CSP).
- **Evidence:**
  - `sanitizeDraft` checks URLs (`isUrl`: http or https only), emails and phones, but **only for AI and rule-based output**.
  - `DraftUpdateBody` and `ProfileUpdateBody` use `ProfileContentSchema`, where `social.*`, `featured[].url`, `contact.email`, `contact.phone` and `photo` are only length-limited strings (`s(200)`, `s(80)`, `s(300)`).
  - These values are rendered as `href` and `img src` on the **public** page.
  - The CSP allows `script-src 'self' 'unsafe-inline'`, so it would not stop a `javascript:` URL.
  - React 19 is expected to neutralise `javascript:` in `href`. This must be verified, because it would be the only control.
- **Scenario:**
  - The owner (or an attacker who has taken over an account) sets `social.website = "javascript:fetch('/api/v1/me/export')…"`.
  - Visitors who click it would run script on the site origin. That origin is the same origin as the session cookie, so the script could call `/api/v1/me/export` or change privacy as the visitor.
  - `photo` can point at an arbitrary URL (blocked today by CSP `img-src 'self' data: blob:`).
  - `mailto:` with injected parameters is also possible.
- **Impact:** Possible stored XSS against visitors who are signed in, and misleading or unsafe links on profiles.
- **Remediation:**
  - Move URL, email and phone validation into the shared Zod schema with `.refine(isUrl)` and similar, so the editor, draft update and AI paths share **one** validator.
  - Allow only `https:` and `http:`.
  - Reject `photo` from clients until upload exists (it is a Later-phase feature).
  - Remove `'unsafe-inline'` from `script-src` where feasible, or at least add `require-trusted-types-for` in report-only mode first.
- **Regression tests:**
  - Shared unit tests: `javascript:`, `data:`, `vbscript:`, mixed-case and whitespace-prefixed schemes, encoded payloads and over-long URLs are rejected.
  - API test: `PUT /me/profile` and `PUT /drafts/:id` with those values return 400.
  - e2e test: the rendered `href` values on the public page are only `http`, `https` or `mailto` with a valid address.
- **AWS access needed:** No.

### SM-009 — Account email auto-published on the public profile

- **Severity:** Medium. Privacy by default.
- **Status:** Confirmed. **Remediation: Verified Fixed (locally).** The owner chose an explicit opt-in (2026-12-07): the sign-in email goes on the profile only if the user ticks a box on the publish step. See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:**
  - `profiles.service.ts:54`: `contact.email = d.content.contact.email || contactEmail`, where `contactEmail` is the verified sign-in email.
  - `VisibilitySchema.email` defaults to `true` (`schema.ts:49`).
  - The publish step tells the user "You can hide … contact details … later" (`create-flow.tsx:247`). It does not say the sign-in email will be shown.
- **Scenario:** A user who wrote no email in the story publishes as `indexed`. Their login email appears publicly and is indexed by search engines.
- **Impact:** Personal data disclosed without an informed choice, and email harvesting.
- **Remediation:** Do not inject the account email. If it should remain a feature, make it an explicit opt-in on the publish step, with `visibility.email` defaulting to `false` when the email came from the account. This is a product-semantics change and needs owner approval.
- **Regression test:** Publish a draft with no contact email; assert the public DTO's `contact.email` is empty unless the user opted in.
- **AWS access needed:** No.

### SM-010 — Email enumeration through `consent_required`

- **Severity:** Medium.
- **Status:** Confirmed, and by test on the unfixed code: a wrong code for an unknown email returned `consent_required` but `wrong_code` for a known one. **Remediation: Verified Fixed (locally)**: the code is checked before the account lookup. See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:** `auth.controller.ts:38-40` checks `userExists(email)` **before** checking the code. If an unknown email is sent without the consent flags, the response is `consent_required`. If a known email is sent, the response is `code_expired` or `wrong_code`. No code and no Turnstile check are needed.
- **Scenario:** Script `POST /auth/otp/verify {email, code:"000000"}` across an email list to find out who has a Super Me account.
- **Impact:** Reveals membership of a personal-profile service, and helps phishing.
- **Remediation:** Verify the code first. Only after a correct code, and only for a new account, return `consent_required` without consuming the code. The existing UX of "code not used up" is kept. Also equalise response timing.
- **Regression test:** For an unknown and a known email with a wrong code, the responses are identical (`wrong_code` or `code_expired`) and have the same status.
- **AWS access needed:** No.

### SM-011 — "Public link" handles can be guessed and enumerated

- **Severity:** Medium.
- **Status:** Confirmed in code. Enumeration speed through CloudFront needs live measurement. **Remediation: In Progress.** New handles use an 8-character suffix from a secure generator (owner decision, 2026-12-07), and a WAF rule limits profile-page requests to 1,000 per 5 minutes per IP (validated, not applied). **Fixed — Pending Verification.** See the fix log in `REMEDIATION_TRACKER.md` and AWS checklist #34.
- **Evidence:**
  - `handle.ts:18-23`: the handle is `slug(name)` plus 4 base-36 characters (about 1.68 million options) from `Math.random`.
  - `/:handle` and `/api/v1/public/profiles/:handle` have no WAF or application rate limit (`edge.tf:229-276` covers only auth and drafts).
  - 200 versus 404 is an oracle.
  - The product promises that "Public link" profiles are reachable only by people who have the link.
- **Scenario:** Knowing a person's name, an attacker iterates suffixes against `/api/v1/public/profiles/<name>-xxxx` (uncached, so it hits the database) to discover their unlisted profile.
- **Impact:** Unlisted profiles can be discovered, and the database is loaded by the scan.
- **Remediation:**
  - Use `crypto.randomInt` and a longer suffix for free handles (at least 8 base-32 characters), or keep the name handle and add an unguessable token for link-only profiles. This changes product semantics and needs approval.
  - Add a WAF rate rule on 404s per IP for `/api/v1/public/*` and `/*`.
  - Do not expose `/public/*` through the browser rewrite; the web server could call the API internally only.
- **Regression tests:** Unit test of suffix entropy and the generator source; API test that `/api/v1/public/...` is not reachable from the browser route, if the rewrite is restricted.
- **AWS access needed:** Yes, for WAF tuning.

### SM-012 — ALB health check of the web tier depends on API, database and Redis

- **Severity:** Medium. Reliability, with cascading failure.
- **Status:** Confirmed. **Remediation: Fixed — Pending Verification.** The ALB now checks a web-only `/api/healthz`, with a 60-second grace period for new web tasks. Verified locally; the Terraform change is validated but not applied. See the fix log in `REMEDIATION_TRACKER.md` and AWS checklist #31.
- **Evidence:** `edge.tf:57`: the web target group's `health_check.path = "/api/v1/health"`. Next.js rewrites that to the API readiness probe (`health.controller.ts:17-23`), which runs `select 1` and `PING`.
- **Scenario:** An RDS failover (about 60 to 120 seconds) or a Redis blip happens. Every web target fails its health check, and ECS replaces all web tasks. Cached public profiles, which need no database, go down with it, and each replacement cold-starts with an empty ISR cache.
- **Impact:** A data-tier hiccup becomes a full site outage.
- **Remediation:** Point the ALB at a web-only liveness route (for example `/healthz` served by Next.js without upstream calls). Keep API readiness for deep checks and alarms. Set `health_check_grace_period_seconds` on the web service.
- **Regression test:** With the API stopped, the web health route still returns 200 and cached profile pages still render.
- **AWS access needed:** Yes, to verify.

### SM-013 — No ECS health checks for the API and worker

- **Severity:** Medium.
- **Status:** Confirmed. **Remediation: Fixed — Pending Verification.** The API task has an ECS liveness check; the worker writes a heartbeat while Redis answers and its consumers run, and an ECS check fails when it is stale. Verified locally; the Terraform change is validated but not applied. See the fix log in `REMEDIATION_TRACKER.md` and AWS checklist #32.
- **Evidence:**
  - `ecs.tf:77-83,98-103`: the container definitions have no `healthCheck`.
  - ECS **ignores** the Dockerfile `HEALTHCHECK`.
  - The worker shares the API image, whose `HEALTHCHECK` probes port 4000; the worker does not listen there.
  - The API is not behind an ALB, and Service Connect does not health-check.
- **Scenario:** An API task with a stuck event loop or a dead Redis connection keeps receiving Service Connect traffic. A hung worker stops processing OTP emails and revalidations, and nothing notices.
- **Impact:** Silent outage of sign-in emails and privacy purges (SM-002).
- **Remediation:**
  - Add an ECS `healthCheck` to the API task (`/health/live`).
  - Give the worker a heartbeat, for example a file touched by an interval and checked by the `healthCheck` command, or a tiny HTTP liveness server.
  - Alarm on the age of the oldest waiting job (SM-014).
- **Regression test:** Worker liveness fails when its Redis connection is closed. Covered by unit and integration tests around the heartbeat.
- **AWS access needed:** Yes, to verify.

### SM-014 — Missing alarms for queues, invalidation, AI, SES and WAF

- **Severity:** Medium.
- **Status:** Confirmed. **Remediation: Fixed — Pending Verification.** The worker logs queue depth and age every minute; Terraform adds alarms for queue age, a silent worker, failed jobs, draft fallbacks and rescues, ECS task counts, SES reputation and WAF blocks, with a runbook in `docs/ops/ALERTS.md`. Validated but not applied; alarm owners still to be assigned. See the fix log in `REMEDIATION_TRACKER.md` and AWS checklist #33.
- **Evidence:**
  - `monitoring.tf` alarms only on ALB 5xx and p95, RDS CPU and connections, and Redis memory.
  - Job failures are `console.error` lines only (`worker.ts:58`). There are no metric filters.
  - There is no alarm on queue depth or age, revalidate failures (privacy), SES bounces and complaints, AI error or fallback rate, WAF blocks, or ECS task restarts.
- **Impact:** SM-001, SM-002, SM-005 and SM-013 would go unnoticed.
- **Remediation:**
  - CloudWatch metric filters on the structured `job.failed`, `draft.fallback` and `revalidate` logs, with alarms.
  - BullMQ queue metrics (waiting, failed, age) published by the worker.
  - SES event destination for bounces and complaints.
  - WAF `BlockedRequests` alarm.
  - Document alert ownership and the first response for each alarm.
- **Regression test:** Not applicable in code. Verify by forcing a failure in staging and observing the alarm.
- **AWS access needed:** Yes.

### SM-015 — Expensive public endpoints are unauthenticated, uncached and unthrottled

- **Severity:** Medium.
- **Status:** Confirmed, and by test on the unfixed build: `GET /api/v1/public/sitemap` through the web origin returned 200. **Remediation: Fixed — Pending Verification**: the web proxy forwards only `auth`, `drafts`, `me` and `health`; `/public/*` is no longer reachable from browsers. `/health` stays exposed until the ALB moves to a web-only check (SM-012). See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:**
  - The browser rewrite exposes the whole API (`next.config.ts:57`), and CloudFront disables caching for `/api/*` (`edge.tf:149-158`). As a result these are directly reachable by anyone:
    - `GET /api/v1/public/sitemap`: up to 50,000 rows per call (`profiles.service.ts:134-140`);
    - `GET /api/v1/health`: database and Redis round trip;
    - `GET /api/v1/public/profiles/:handle`: a 3-table join.
  - The WAF rate rule does not cover them.
- **Impact:** Cheap requests amplify database load and can be used for denial of service. Handle enumeration (SM-011) also uses this path.
- **Remediation:** Do not proxy `/public/*` or `/health` to browsers. Keep them on the internal Service Connect path used by the Next.js server. Rate-limit them if they must be exposed, and paginate or stream the sitemap.
- **Regression test:** `GET /api/v1/public/sitemap` through the web origin returns 404 or 403. The sitemap page still renders.
- **AWS access needed:** No for the code; yes to verify WAF.

### SM-016 — WAF rate rule versus legitimate traffic

- **Severity:** Medium.
- **Status:** Potential. Requires live verification. **Remediation: Fixed — Pending Verification.** Draft polling has its own higher limit, sign-in and draft writes have separate budgets, the 8 KB body limit no longer applies to profile and draft saves, and a `waf_count_mode` switch runs all blocking rules in Count (on for staging). Validated, not applied; thresholds still to be confirmed by a staging load test. See the fix log in `REMEDIATION_TRACKER.md` and AWS checklist #34.
- **Evidence:**
  - `edge.tf:229-276`: 100 requests per 5 minutes per IP on `/api/v1/auth/*` and `/api/v1/drafts*`, **including** `GET /drafts/:id` polling every 900 ms (`create-flow.tsx:65-73`).
  - One draft plus three refines can use 100 or more polls.
  - Indian mobile carriers commonly use CGNAT, so many users share one IP.
  - `AWSManagedRulesCommonRuleSet` blocks request bodies over 8 KB (`SizeRestrictions_BODY`) and may flag profile text with its XSS and LFI rules. A full `ProfileContent` JSON can approach 8 KB.
- **Impact:** Legitimate users are blocked during sign-up or editing.
- **Remediation:**
  - Exclude `GET /api/v1/drafts/*` from the rule, or give it its own higher limit.
  - Consider rate-limiting by a header or token combination.
  - Run the managed rules in Count mode first on staging, and override `SizeRestrictions_BODY` for `/api/v1/me/profile` and `/api/v1/drafts`.
  - Long term, replace polling with SSE or long-polling.
- **Regression test:** A staging load test of the create flow from a single IP with N simultaneous users; measure the WAF block rate.
- **AWS access needed:** Yes.

### SM-017 — Deployment pipeline controls

- **Severity:** Medium.
- **Status:** Requires live verification of the GitHub and AWS settings. **Remediation: Fixed — Pending Verification (2026-12-07)**: application-only Deploy with a plan check, a reviewed Infra workflow, deploy and infra roles in Terraform with environment-scoped OIDC trust, a rollback path and runbook, and a wider smoke test. See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:**
  - `.github/workflows/deploy.yml:49,66`: full `terraform apply -auto-approve` on every push to `main` (staging). Any Terraform change merged to `main` is applied without a reviewed plan.
  - `deploy.yml:7`: `workflow_dispatch` can target `production` from **any ref** unless the `production` environment restricts deployment branches.
  - The OIDC deploy role and its policy are **not** in Terraform. Its scope and its trust condition (`sub` restricted to repo, branch and environment) cannot be audited from the repository.
  - There is no documented or tested rollback; the README only mentions forward deploys.
  - The smoke test checks `/` and `/api/v1/health` only.
- **Impact:** Unreviewed infrastructure changes in production; a possibly over-privileged CI role.
- **Remediation:**
  - Run `terraform plan` on pull requests, with a saved plan applied after approval.
  - Restrict the production environment to `main` with required reviewers.
  - Codify the deploy role in Terraform with least privilege and an OIDC `sub` condition.
  - Document and rehearse rollback: previous task definition plus a backward-compatible migration.
  - Extend smoke tests to a public profile and a privacy check.
- **Regression test:** A staging rehearsal of deploy and rollback.
- **AWS access needed:** Yes (GitHub settings and IAM).

---

## Low

### SM-018 — Turnstile fails open and is incomplete

- **Status:** Confirmed, and by test on the unfixed code: a Cloudflare 500 page, an unreadable answer or a network error let the request through, and tokens for another hostname or form were accepted. **Remediation: Verified Fixed (locally)**: fail closed (503) with a `TURNSTILE_FAIL_OPEN` incident switch, hostname and action checked; drafts were already covered by SM-005. See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:** `turnstile.service.ts:13-22` catches every non-HTTP error, including a JSON parse error on a Cloudflare 5xx page, and **allows** the request. It does not check `hostname` or `action` in the response. It is applied only to `otp/request`.
- **Impact:** Bot protection disappears during Cloudflare incidents or when responses are malformed.
- **Remediation:**
  - Fail closed in production, or after N consecutive failures fall back to stricter per-email limits.
  - Validate `hostname` against `APP_ORIGIN` and set and check `action`.
- **Regression test:** Mock fetch to return HTML 500; assert behaviour matches the chosen policy. Mock a mismatched hostname; assert it is rejected.
- **AWS access needed:** No.

### SM-019 — Session lifetime and cookie prefix

- **Status:** Confirmed, and by test on the unfixed code: a 91-day-old but active session was accepted, and renewal ran past 90 days. **Remediation: Fixed — Pending Verification**: a 90-day absolute lifetime, and the `__Host-sm_session` cookie with in-place migration from `sm_session`. Re-authentication (owner decision 2026-12-07): account deletion needs a fresh code emailed to the account; export stays one click. Verified locally (API 104/104, Playwright 6/6). See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:**
  - `session.service.ts:316-318` extends `expiresAt` by 30 days on activity (touched at most hourly), with no absolute maximum.
  - The cookie is `sm_session` (`cookies.ts:4`), with no `__Host-` prefix. Its attributes are otherwise correct: `HttpOnly`, `SameSite=Lax`, `Secure` in production, `Path=/`, no `Domain`.
- **Impact:** A stolen session token stays valid indefinitely while it is being used.
- **Remediation:** Add an absolute lifetime (for example 90 days from `created_at`) and re-authentication for sensitive actions (export, delete). Rename the cookie with the `__Host-` prefix, with a migration path for existing sessions.
- **Regression test:** A session older than the absolute limit is rejected even if it was recently active.
- **AWS access needed:** No.

### SM-020 — Concurrent correct OTP verifications both succeed

- **Status:** Confirmed.
- **Evidence:** `otp.service.ts:45` (`GET`) and `:58` (`DEL`) are not atomic. Two parallel requests with the right code both pass. For a new email, both `signIn` transactions insert into `users`, and one fails on `users_email_uq`, which returns 500.
- **Remediation:** Covered by the atomic consume in SM-003. Use `INSERT … ON CONFLICT` for the user row.
- **Regression test:** Two parallel correct verifications produce one 200 and one `code_expired`, and no 500.
- **AWS access needed:** No.

### SM-021 — Secret reuse and missing rotation

- **Status:** Confirmed.
- **Evidence:**
  - `otp.service.ts:27` uses `COOKIE_SECRET` as the OTP HMAC key.
  - `@fastify/cookie` is registered with the secret (`app.ts:43`), but no cookie is set with `signed: true`, so `.env.example`'s "Signs anonymous draft cookies" is inaccurate. That is acceptable, because the tokens are 256-bit random values.
  - There is no documented rotation. `secrets.tf` uses `ignore_changes`.
- **Remediation:** Use a dedicated `OTP_HMAC_KEY`, support key rotation (try the current and previous keys), and document the rotation runbook.
- **Regression test:** A code issued under the previous key still verifies during the rotation window.
- **Remediation: Fixed — Pending Verification (2026-12-07)**: dedicated `OTP_HMAC_KEY` with `OTP_HMAC_KEY_PREVIOUS` for rotation, Terraform-generated, runbook in `docs/ops/SECRETS.md`. `apps/api/test/otp-key-rotation.test.ts` passes 6/6. See the fix log in `REMEDIATION_TRACKER.md`.
- **AWS access needed:** Partly (Secrets Manager).

### SM-022 — Victim sign-in lockout

- **Status:** Confirmed. **Accepted Risk (owner decision, 2026-12-07):** CLAUDE.md §6.1 requires that a new code cancels the previous one, and the owner chose to keep that rule. The exposure is bounded by the mitigations listed in the `REMEDIATION_TRACKER.md` fix log.
- **Evidence:** Anyone can call `otp/request` for any email. That replaces the victim's current code (`otp.service.ts:38`) and uses up the victim's 5 codes per hour (`:35`).
- **Impact:** A targeted user cannot sign in for up to an hour; the abuse is limited to 5 emails per hour.
- **Remediation:** Keep the earlier codes valid in parallel (store a small set), and make the per-email cap depend on the requester, using Turnstile plus a real IP once SM-004 is fixed.
- **Regression test:** After a third party requests a code, the victim's earlier unexpired code still works, if that design is chosen.
- **AWS access needed:** No.

### SM-023 — `/api/revalidate` is reachable from the internet

- **Status:** Confirmed. **Remediation: Fixed — Pending Verification.** The route refuses any request that came through CloudFront (it carries `x-origin-verify`), even with the right secret, and a WAF rule always blocks the path. Verified locally; the WAF rule is validated but not applied. See the fix log in `REMEDIATION_TRACKER.md` and AWS checklist #35.
- **Evidence:** The CloudFront `/api/*` behaviour forwards `/api/revalidate` to Next.js. It is protected by a 48-character secret compared in constant time (`route.ts`), so the risk is low.
- **Remediation:** Block `/api/revalidate` at CloudFront or WAF and allow it only through Service Connect, or move it to a separate internal port.
- **Regression test:** A request through the public origin returns 403.
- **AWS access needed:** Yes, to verify.

### SM-024 — Least-privilege and supply-chain gaps

- **Status:** Confirmed. **Remediation: Fixed — Pending Verification**: migrate task has its own role with no permissions, the deploy scans images with a pinned Trivy before pushing, every Action is pinned to a commit SHA, the RDS CA bundle is vendored with a recorded checksum, and the state-bucket lockdown is documented in `infra/README.md`. Needs `terraform plan` and a first deploy (AWS checklist #36). See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:**
  - `ecs.tf:114`: the `migrate` task uses the app role, which allows `ses:SendEmail` and `cloudfront:CreateInvalidation`. It needs neither.
  - The ECR `scan_on_push` result does not block deployment.
  - GitHub Actions are pinned by tag, not by SHA.
  - `apps/api/Dockerfile:22` uses `ADD` for the RDS CA bundle from a URL without a checksum.
  - The Redis `auth_token` and other `random_password` values live in Terraform state; the state is encrypted, but access to it must be restricted.
- **Remediation:**
  - Give the migrate task its own role with no permissions.
  - Gate the deploy on ECR scan findings (or run Trivy in CI).
  - Pin Actions to SHAs.
  - Vendor the CA bundle with a checksum.
  - Document the state bucket policy.
- **Regression test:** `terraform plan` review; CI scan gate.
- **AWS access needed:** Yes, to verify.

### SM-025 — Database integrity gaps

- **Status:** Confirmed, and by test on the unfixed code: two simultaneous first publishes by one user gave a 500, two users drawing the same handle gave a 500, a version row could be updated in place, and an expired draft was published. **Remediation: Verified Fixed (locally)**: migration `0002_integrity` (foreign key plus an immutability trigger), conflict-safe profile and handle creation, and an expiry check. See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:**
  - `profiles.published_version_id` has no foreign key (`0000_init.sql:65`, `schema.ts:39`).
  - `profile_versions` is immutable only by convention; there is no trigger or `REVOKE UPDATE`.
  - `profiles.handle` and `handles` hold overlapping state without a constraint linking them.
  - `allocateHandle` checks and then inserts (`profiles.service.ts:40-47`); a concurrent collision surfaces as 500.
  - Two concurrent first publishes for the same user end with one failing on `profiles_user_uq` (500).
  - `publishFromDraft` does not check `drafts.expires_at`.
- **Remediation:** In forward migrations only:
  - add a deferrable foreign key `profiles.published_version_id → profile_versions.id`;
  - add a trigger that blocks `UPDATE` on `profile_versions`;
  - insert the handle with `ON CONFLICT DO NOTHING RETURNING` in a retry loop;
  - upsert the profile with `ON CONFLICT (user_id)`.
- **Regression tests:**
  - Concurrent publish tests return 200 or 409, never 500.
  - Updating a `profile_versions` row raises an error.
- **AWS access needed:** No.

### SM-026 — Draft lifecycle

- **Status:** Confirmed. **Remediation: Verified Fixed (locally).** Owned drafts are kept 30 days (owner decision, 2026-12-07); only unexpired drafts can be claimed; cleanup is batched and skips rows being claimed; a sweeper rescues stuck drafts; duplicate generate and refine jobs are ignored. See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:**
  - `expiresAt` is set to 7 days at creation (`drafts.service.ts:256`) and is not extended when the draft is claimed (`auth.service.ts:365`). Hourly maintenance deletes user drafts as well (`worker.ts:45-50`), unbounded in a single statement.
  - If a draft job is lost (Redis flush or failover without persistence), the draft stays `queued` forever. The client gives up after 90 seconds, and nothing re-enqueues it.
  - A duplicate refine job applies the instruction twice.
  - If a worker dies twice during the same draft job, BullMQ's stalled-job handling (default `maxStalledCount: 1`) fails the job **without** running `runDraft`'s `catch` block. The rule-based fallback never runs, and the draft stays in `generating` forever (`jobs/drafts.ts:10`).
- **Remediation:**
  - Extend expiry on claim (product decision).
  - Delete in batches.
  - Add a sweeper that re-enqueues or fails drafts stuck in `queued` or `generating` for more than N minutes.
  - Use idempotency keys (`jobId`) for refine.
- **Regression tests:** A stuck draft older than N minutes is re-enqueued or marked `failed`. A duplicate `jobId` is ignored.
- **AWS access needed:** No.

### SM-027 — AI gateway hardening

- **Status:** Confirmed, and by test on the unfixed prompt: a story containing `</story>` closed its block early, and nested schema objects were open. **Remediation: Fixed — Pending Verification**: all schema objects are closed with length hints, and delimiter tags in user text are neutralised (prompt `draft-v4`). Output sanitising was already in place and is now regression-tested. See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:**
  - `DRAFT_JSON_SCHEMA` sets `additionalProperties: false` only at the top level (`prompt.ts:9`).
  - User text is wrapped in `<story>…</story>` but is not escaped, so a story containing `</story>` can break out of the delimiter.
  - Up to 6 provider calls per draft (SM-005).
  - **Mitigation already present:** every model path runs `sanitizeDraft` (`ai-gateway.ts:54`), and the fallback path runs `localDraft`, which calls `sanitizeDraft` itself (`local-draft.ts:86`). Output is therefore bounded and schema-valid. The AI gateway is the only Anthropic importer (verified by grep).
- **Remediation:**
  - Make the nested schemas strict.
  - Escape or neutralise the delimiter tags in user input.
  - Add `maxLength` hints to the schema.
  - Record a cost estimate per job.
- **Regression tests:**
  - A story containing `</story>` and injected instructions still produces a schema-valid profile containing only the user's facts (mocked model).
  - Malformed tool output (non-object, extra keys, wrong types) is sanitised or rejected.
- **AWS access needed:** No.

### SM-028 — CI security gaps

- **Status:** Confirmed. **Remediation: In Progress.** Secret scanning (a `secrets` job running gitleaks over the full git history) and a dependency-audit gate (an `audit` job failing on high or critical advisories in production dependencies) are in CI; see the fix log in `REMEDIATION_TRACKER.md`. Lint, Terraform validation and scanning, and image scanning are still missing.
- **Evidence:**
  - Root `package.json:11` defines `lint` as `pnpm -r lint`, but no workspace package defines `lint`, so it is a no-op. CI does not run it either.
  - There is no `pnpm audit`, secret scan (gitleaks), Terraform validation or scan (`terraform validate`, tfsec or checkov), or image scan in `ci.yml`.
- **Remediation:** Add ESLint (typescript-eslint, Next.js plugin, security plugin), `pnpm audit --prod` (failing on high or critical), gitleaks, `terraform fmt -check`, `terraform validate`, tfsec or checkov, and Trivy on the built images.
- **Regression test:** CI fails on a seeded test secret, or on a known-vulnerable dependency in a throwaway branch.
- **AWS access needed:** No.

### SM-029 — Destructive test reset without a guard

- **Status:** Confirmed. **Remediation: Verified Fixed (locally)**: a Vitest setup file refuses to run the API suites unless the test database name ends in `_test`, both hosts are local or CI service names, and the Redis database is numbered and not 0. See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:** `apps/api/test/api.test.ts:52` runs `drop schema if exists public cascade` against `TEST_DATABASE_URL` and `flushdb` on `TEST_REDIS_URL`, and nothing checks that these point at a test database.
- **Impact:** A mis-set variable on a developer or CI machine wipes a real database.
- **Remediation:** Refuse to run unless the database name ends in `_test` and the host is in an allowlist (localhost or a CI service), and the Redis DB index is not 0.
- **Regression test:** The test setup aborts when the URL is not a test URL.
- **AWS access needed:** No.

### SM-030 — Story text kept in `localStorage` after sign-out

- **Status:** Confirmed, and by test on the unfixed build: the saved story was still in `localStorage` after sign-out. **Remediation: Verified Fixed (locally)**: both sign-out actions clear it, and the review step has a "Start over" button (owner decision 2026-12-07) that clears the story and draft from the browser after a confirm. See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:** `create-flow.tsx:59` stores the story and draft state in `localStorage`. It is cleared on publish and on account deletion, but **not** on sign-out (`Header.tsx:27`). No session secrets are stored in the browser.
- **Impact:** On a shared device, the next person can read the previous user's story.
- **Remediation:** Clear the create-flow key on sign-out, and add a "discard draft" control.
- **Regression test:** e2e test: sign out, then the `localStorage` key is gone.
- **AWS access needed:** No.

---

## Informational

### SM-031 — Observability plumbing

- **Status:** Confirmed. **Remediation: Verified Fixed (locally)** for correlation IDs: the web tier mints `x-request-id`, the API logs and returns it and stamps it into job data as `rid`, and worker logs carry it. Sentry is left optional (not added); see the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:**
  - `sentry.ts` imports `@sentry/node` dynamically, but the package is not a dependency, so Sentry is off.
  - No request or job correlation ID is passed web → API → worker. Fastify's `reqId` stays local.
  - Logs redact cookie and authorization headers (`app.ts`); the draft job logs no story text (`drafts.ts`). Both are good.
- **Remediation:**
  - Add an `x-request-id` header generated at the edge or web tier, propagate it to the API and the job data, and include it in every log line.
  - If Sentry is wanted, add the dependency with `sendDefaultPii: false` and a `beforeSend` scrubber.

### SM-032 — CloudFront cache key versus Next.js RSC and cookies

- **Status:** Requires live verification.
- **Evidence:**
  - The default behaviour uses `Managed-UseOriginCacheControlHeaders-QueryStrings`. Next.js App Router varies responses on the `RSC`, `Next-Router-State-Tree` and `Next-Router-Prefetch` headers, which are not in that cache key. Next.js also adds an `_rsc` query parameter, and the query string *is* in the key, which should prevent HTML and RSC payloads being mixed up.
  - Whether that policy also includes cookies in the key affects the cache hit ratio, not privacy.
- **Action:** On staging, request `/<handle>` with and without `RSC: 1` (and without `_rsc`), and confirm that HTML is never served the RSC payload and the reverse. Record the cache policy's actual header and cookie configuration.

### SM-033 — DPDP technical items for legal review

- **Status:** Needs qualified legal review. No compliance claim is made.
- **Observations:**
  - `consents` and `audit_log` rows, including IP and user agent, are kept indefinitely after account deletion (`profiles.service.ts:155-165` deletes the profile, drafts and sessions and anonymises the email only).
  - Story text is sent to Anthropic, a third-party processor outside India; the notice must disclose this.
  - The export omits `audit_log` entries about the user.
  - The `account-deleted` email template exists but is never queued.
  - Redis keys containing the email (`otp:*`, `rl:otp:email:*`) are not purged on deletion; they expire within 1 hour.
  - Database backups are kept 14 days and ElastiCache snapshots 3 days. The 30-day backup-erasure statement in the deletion email is consistent with this.
  - CloudWatch logs keep IPs and URLs for 30 days.
- **Action:** Legal decision on retention periods and basis, processor disclosure and export scope. Then implement retention jobs.
- **Done without a legal decision (2026-12-07, verified locally):** the export includes the account's own audit entries; the `account-deleted` email is sent; Redis keys holding the address are removed on deletion. See the fix log in `REMEDIATION_TRACKER.md`. Retention of `consents` and `audit_log` after deletion, and the processor disclosure, remain open for legal review.

---

## Addendum — findings from the second-pass brief (2026-12-06)

### SM-039 — No timeouts on Redis, Postgres or HTTP in the API (Medium)

- **Status:** Confirmed in configuration, and by test on the unfixed code: with Redis or Postgres stopped or hanging, `/health` and `otp/request` did not answer within 9 s, and a stopped database gave 500. **Remediation: Verified Fixed (locally)**: bounded Redis and Postgres waits, a statement timeout, a request timeout, a bounded readiness probe and 503 `unavailable` for outages. `apps/api/test/dependency-timeouts.test.ts` passes 6/6. See the fix log in `REMEDIATION_TRACKER.md`.
- **Component:** `apps/api/src/infra/infra.module.ts:17`, `packages/db/src/client.ts`, `apps/api/src/app.ts`, `apps/web/lib/server-api.ts`.
- **Evidence:**
  - The API's Redis client uses `maxRetriesPerRequest: null` (`infra.module.ts:17`). That setting is required only for BullMQ **Worker** connections. With it, every command (rate limits, OTP, `PING` in `/health`) waits forever while Redis is unreachable, instead of failing.
  - The `pg.Pool` has no `connectionTimeoutMillis` (the default `0` means wait forever) and no `statement_timeout`.
  - The Fastify adapter sets no `requestTimeout` or `connectionTimeout`.
  - `fetchPublicProfile` and `fetchSitemap` call the API with no `AbortSignal` timeout.
  - The worker's own `fetch` calls do use timeouts (`worker.ts:30`), and so does Turnstile.
- **Scenario:** An ElastiCache failover or an RDS failover lasting 30 to 120 seconds happens. API requests pile up in memory instead of failing fast, and the `/health` readiness probe hangs, which feeds SM-012. Next.js ISR renders that are waiting on the API hang as well. Recovery is slower and memory pressure can crash tasks.
- **Business impact:** A short dependency blip turns into a longer, wider outage: sign-in and drafting stop, and public pages that are not cached also stop.
- **Remediation:**
  - Use a separate ioredis client for the API with a finite `maxRetriesPerRequest` (for example 2) and `commandTimeout`. Keep `maxRetriesPerRequest: null` only for the BullMQ connections.
  - Set pool `connectionTimeoutMillis` (for example 5 s) and a per-role `statement_timeout`.
  - Set Fastify `requestTimeout`.
  - Add `AbortSignal.timeout()` to the web server's fetches.
  - Give the readiness probe a bounded `Promise.race`.
- **Regression tests:**
  - Integration test with Redis stopped (or pointed at a black-hole port): `POST /auth/otp/request` returns 503 within N seconds, and `/health` returns 503 within N seconds.
  - Same test with Postgres stopped.
- **AWS access needed:** No. Live failover verification is AWS checklist #7.

### SM-040 — API and worker share one IAM role and one set of secrets (Low)

- **Status:** Confirmed. **Remediation: Fixed — Pending Verification**: separate `api` (no policy), `worker` (SES and CloudFront) and `migrate` (no policy) task roles; the API task gets `COOKIE_SECRET`, `REDIS_URL`, `TURNSTILE_SECRET`; the worker gets `COOKIE_SECRET`, `REDIS_URL`, `REVALIDATE_SECRET`, `ANTHROPIC_API_KEY`. `apps/api/test/process-secrets.test.ts` passes 4/4. Needs the IAM check on staging (AWS checklist #36).
- **Evidence:**
  - `ecs.tf:72,93`: the `api` and `worker` task definitions both use `aws_iam_role.app`, which allows `ses:SendEmail` and `cloudfront:CreateInvalidation`, and both receive every app secret (`ecs.tf:52-55`), including `ANTHROPIC_API_KEY`.
  - The API itself never sends email, never calls Anthropic and never invalidates CloudFront. It only enqueues jobs.
- **Business impact:** If the internet-facing API process were compromised, the attacker would also get the AI key (spending), email sending (phishing from the brand's domain) and CDN invalidation.
- **Remediation:**
  - Split the roles into `api` (no AWS permissions needed) and `worker` (SES plus CloudFront).
  - Inject `ANTHROPIC_API_KEY` into the worker only.
  - Inject `TURNSTILE_SECRET` into the API only.
- **Regression test:** `terraform plan` review. On staging, the API task cannot call `ses:SendEmail` (an IAM policy simulator check).
- **AWS access needed:** Yes.

### SM-041 — Encryption uses AWS-managed keys only (Informational)

- **Status:** Confirmed. No `kms_key_id` appears anywhere in `infra/terraform`. **Accepted Risk (owner decision, 2026-12-07):** launch on AWS-managed keys. Revisit before storing data with stricter contractual or regulatory key-control needs; moving RDS to a customer key later needs a snapshot and restore (planned downtime).
- **Evidence:**
  - RDS (`storage_encrypted = true`), ElastiCache at rest, Secrets Manager and ECR all use AWS-managed default keys.
  - The CloudWatch log groups (`ecs.tf:25-29`) and the SNS topic (`monitoring.tf:1`) have no KMS encryption configured.
- **Business impact:** Encryption at rest is in place, but key access cannot be scoped or audited separately, and the keys cannot be revoked independently. That is usually acceptable at launch.
- **Remediation:** Decide on the threat model. If the extra controls are wanted, use one customer-managed key per environment for RDS, ElastiCache, Secrets Manager and CloudWatch Logs, with a key policy limited to the task and execution roles. Changing the RDS key requires a snapshot and restore, so plan it before launch.
- **Regression test:** `terraform plan` review.
- **AWS access needed:** Yes.

### SM-042 — Audit trail covers only 4 kinds of action (Informational)

- **Status:** Confirmed, and by test on the unfixed code: edits, cover changes, exports, sign-outs and lockouts left no audit row, and an audit failure did not stop the change. **Remediation: Verified Fixed (locally)**: those actions are audited (names, not values), and security-relevant audit rows are written in the same transaction as the change. See the fix log in `REMEDIATION_TRACKER.md`.
- **Evidence:**
  - `audit.record` is called only for `user.signup`/`user.signin` (`auth.service.ts:48`), `profile.publish` (`profiles.service.ts:70`), `profile.mode` (`:97`) and `user.delete` (`:163`).
  - These are **not** audited:
    - profile edits, including visibility changes (`update`);
    - data export;
    - sign-out and sign-out-everywhere;
    - OTP lockouts and failures;
    - cover shuffle.
  - Audit writes are best-effort (`audit.service.ts` swallows errors) and happen outside the business transaction.
- **Business impact:** Incident investigation (for example after an account takeover through SM-003) cannot show what an attacker exported or changed.
- **Remediation:**
  - Audit `profile.update` (field names only, not values), `user.export`, `session.revoke` and `session.revoke_all`, and `otp.lockout`.
  - For security-relevant events, write the audit row inside the same transaction.
  - Pair this with the retention decision in SM-033.
- **Regression test:** API test that each listed action creates exactly one audit row with no personal-content values.
- **AWS access needed:** No.

### Areas checked in the second pass with no new finding

| Area | Result | Evidence |
|---|---|---|
| Mass assignment | No issue | Zod 4 `z.object` drops unknown keys by default. Request bodies expose no `userId`, `plan`, `handle`, `status` or `publishedVersionId`. Owner IDs always come from the session. |
| GET and HEAD side effects | No issue | No GET route changes business state. `GET /me` may refresh the session's `last_seen_at` and expiry, which is the intended sliding renewal. |
| Session fixation | No issue | Every successful verification creates a fresh 256-bit token (`session.service.ts:create`). Client-supplied tokens are never adopted. |
| Session renewal after expiry or revocation | No issue | `resolve` filters `expires_at > now()` and joins an active user before renewing. Revoked sessions are deleted rows. |
| Helmet (API) | Acceptable | `contentSecurityPolicy: false` on a JSON-only API, `crossOriginResourcePolicy: same-site`. Browser-facing headers (CSP, HSTS, nosniff, referrer, permissions) are set by Next.js (`next.config.ts`). See SM-008 for `'unsafe-inline'`. |
| `dangerouslySetInnerHTML` | Safe as used | `Cover.tsx` renders `coverSvg`, built only from a numeric hash and constant palettes (no user strings reach the markup). JSON-LD escapes `<` (`[handle]/page.tsx:64`). |
| Markdown or rich text | Not applicable | All profile text is rendered as React text nodes. There is no HTML or markdown rendering, so no allowlist HTML sanitiser is needed. The remaining risk is URLs only (SM-008). |
| SQL injection | No issue | All queries go through Drizzle builders or tagged `sql` templates (parameterised). There is no `sql.raw`. |
| Route 53 | No issue | Alias records only; DNS validation records for ACM; SPF, DKIM and DMARC for SES. |

## Addendum — found during remediation (2026-12-06)

### SM-043 — Production web image proxies `/api/v1` to `localhost:4000` (High)

- **Status:** Confirmed locally: a standalone build ignores `API_INTERNAL_URL` at runtime. No AWS environment exists yet, so nothing deployed is affected; it would break the first deploy (AWS checklist #23). **Remediation: Verified Fixed (local Docker build)**: the Dockerfile bakes `API_INTERNAL_URL=http://api:4000`, and a build guard fails any image that would proxy elsewhere. Confirm on the first staging deploy (AWS checklist #23).
- **Component:** `apps/web/next.config.ts` (`rewrites`), `apps/web/Dockerfile`, `.github/workflows/deploy.yml:39-40`.
- **Evidence:**
  - `next.config.ts` builds the rewrite destination from `process.env.API_INTERNAL_URL ?? 'http://localhost:4000'`. Next.js evaluates `rewrites()` during `next build` and stores the result in `.next/routes-manifest.json` and `required-server-files.json`. The standalone server does not evaluate it again at startup.
  - `apps/web/Dockerfile` has no `API_INTERNAL_URL` build argument, and `deploy.yml` passes only `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. So the image's manifest says `"destination": "http://localhost:4000/:path*"`.
  - The ECS task definition sets `API_INTERNAL_URL=http://api:4000` at runtime (`ecs.tf:144`). That value is used by server-side `fetch` (`lib/site.ts`), but **not** by the rewrite.
  - Reproduced: a standalone server started with `API_INTERNAL_URL=http://127.0.0.1:4977` sent `/api/v1/me` to `localhost:4000` and returned **500**. The mock API on 4977 received nothing.
- **Scenario:** After the first deploy, every browser call through `/api/v1/*` fails with 500: drafting, sign-in, publishing, the editor and account actions. Server-rendered public profiles still work, which can hide the outage from a quick look. CI does not catch it because CI builds with `API_INTERNAL_URL=http://localhost:4000` and runs the API there. Correction: the existing `deploy.yml` smoke test (`curl -fsS $SITE_URL/api/v1/health`) would catch it, but only **after** the services have rolled out. The outage would reach users and need a rollback.
- **Impact:** All write and sign-in functionality is down in production. Availability only; no data exposure.
- **Remediation** (needs approval because it changes the build or deploy workflow):
  - **Option A**, smallest: add `ARG API_INTERNAL_URL=http://api:4000` (and the matching `ENV`) to the build stage of `apps/web/Dockerfile`, and/or `--build-arg` in `deploy.yml`. The image is then tied to the Service Connect name, which is the same in every environment.
  - **Option B**, runtime-configurable: proxy `/api/v1/*` from a route handler or `proxy.ts` using `API_INTERNAL_URL` at request time, with a body size limit and header allowlist. This is more code and needs its own tests.
  - Either way, add a post-deploy smoke test that calls `/api/v1/health` (or `GET /api/v1/me`) through CloudFront (SM-017).
- **Regression test:** a test that builds the image (or runs `next build` with production build arguments) and asserts the routes manifest destination is `http://api:4000`. A deploy smoke test that calls an API route through the site URL.
- **AWS access needed:** Not for the fix. Yes, to confirm the currently deployed image (if any) and for the smoke test.
