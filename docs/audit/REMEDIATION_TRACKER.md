# Super Me — Remediation Tracker

Last updated: 2026-12-07. Stage 1 audit complete; remediation in progress (one commit per finding; see the status column and the fix log).

Status values: Open · In Progress · Fixed — Pending Verification · Verified Fixed · Accepted Risk · Not Applicable.
"Approval" marks a change to product semantics, a destructive step, or something that needs AWS or GitHub access, and so needs an explicit owner decision before work starts.

## Prerequisite (before any fix can be verified)

| Step | Why | Status |
|---|---|---|
| P-1. Install Node 22 and pnpm 10 (corepack) and Docker on the dev machine, or use a dev container | No build, typecheck or test could run during the audit | Done (2026-12-06): Node 22.23.5 and pnpm 10.28.0 (user-local install), Docker 29.10.1 running Postgres 17 and Redis 7 for the test suites |
| P-2. Initialise git (`git init`, first commit of the current tree) | The folder has no git history, so diffs and rollback are impossible. CLAUDE.md §4 requires reviewing diffs | Done (2026-12-06, approved): baseline commit `7a36cbe`; each fix since is its own commit |
| P-3. Run the baseline: `pnpm install --frozen-lockfile`, `pnpm -r build`, `pnpm -r typecheck`, the shared unit tests, the API integration tests and Playwright | Record the green or red baseline before any change | Done (2026-12-06): install, build, typecheck and shared unit tests green; API integration tests and Playwright run once Docker Postgres and Redis were up. Latest run (2026-12-07): API 78/78, web 29/29, shared 14/14, Playwright 4/4 |
| P-4. Run `pnpm audit --prod` and gitleaks | Dependency and secret status is unverified | Done (2026-12-07). `pnpm audit --prod`: no known vulnerabilities; full audit: 1 moderate, dev-only (esbuild via drizzle-kit). **gitleaks 8.30.1** (release checksum verified), default rules, `--redact`: `gitleaks git` over all 22 commits found **no leaks**. `gitleaks dir` over the working tree (including untracked and ignored files) found 13 hits, all in `apps/web/.next/` build output: the per-build preview-mode and server-action keys that `next build` generates. That folder is git-ignored and excluded by `.dockerignore`, and the app uses neither draft mode nor server actions, so these are not secrets of the app. No `.env` files are present. CI scanning: added under SM-028 (2026-12-07) |

## Phased plan

Phases follow CLAUDE.md §3. Each fix is a small, separate change with its own regression test. Unrelated items are never combined.

### Phase A — Hygiene (fast, low risk)

| ID | Sev | Status | Change | Regression test | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-007 | Med | Verified Fixed (locally) | Delete `dump.rdb`; add `*.rdb` to `.gitignore` and `.dockerignore`; disable local Redis RDB persistence | CI check: no `*.rdb` tracked | P-2 | No |
| SM-029 | Low | Verified Fixed (locally; see fix log) | Guard test DB and Redis URLs (`_test` DB, local or CI host, Redis DB not 0) | Setup aborts on a non-test URL | P-1 | No |
| SM-028 | Low | Fixed — Pending Verification (CI jobs passed on GitHub 2026-12-08: secret scan, dependency audit, Terraform checks, ESLint, all test suites; image scan waits for the first deploy; branch protection not yet set; see fix logs) | Add ESLint, `pnpm audit`, gitleaks, `terraform fmt`/`validate`, tfsec or checkov, and Trivy to CI | Seeded secret or vulnerable dependency fails CI on a throwaway branch | P-1, P-2 | No |

### Phase B — Critical privacy (release blocker)

| ID | Sev | Status | Change | Regression test | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-001 | **Crit** | Fixed — Pending Verification (local web and API tests pass; staging/CloudFront check remaining; see fix log; implemented as an authoritative proxy check plus epoch-keyed renders instead of a shared cache handler) | Shared Next.js cache handler on Redis, so revalidation reaches every web task. Add a fail-safe privacy guard on the profile and OG read path (privacy epoch or mode check) | Two Next.js instances: public, then private, gives 404 on **every** instance within the SLA; also hide-field, delete and OG image; concurrent reads during the change | P-1, P-3 | Final verification yes |
| SM-002 | High | Fixed — Pending Verification (outbox and alarm; staging: CloudFront invalidation and alarm; see fix log) | Transactional purge outbox, drained until success; dead-letter queue plus metric; missing `REVALIDATE_SECRET` is a startup error outside development | Revalidate endpoint fails N times and privacy still holds; Redis down at enqueue and the purge is not lost | SM-001 design | Partly (CloudFront SWR) |

### Phase C — High security

| ID | Sev | Status | Change | Regression test | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-003 | High | Verified Fixed (locally against Redis 7.4; fix log; per-email cap deliberately not added) | Atomic OTP verify in a Lua script (increment first, then compare, then delete on success); per-email and per-IP verify limits | 50 concurrent wrong guesses give at most 5 evaluated; per-email cap across reissued codes | — | No |
| SM-020 | Low | Verified Fixed (atomic consume in SM-003; `ON CONFLICT` not needed while only one verify can pass) | (Same change as SM-003.) User insert with `ON CONFLICT` | 2 parallel correct verifications give one 200 and no 500 | SM-003 | No |
| SM-004 | High | Fixed — Pending Verification (local tests pass; staging header chain, AWS checklist #4; see fix log) | `trustProxy` set to the hop count or CIDRs; one canonical client-IP header from `CloudFront-Viewer-Address`, trusted only from internal callers | Spoofed `X-Forwarded-For` ignored; per-IP limit holds with rotated `X-Forwarded-For` | — | Yes (confirm the hop chain on staging) |
| SM-005 | High | Fixed — Pending Verification (local tests pass; staging: widget and alarm; see fix log) | Turnstile on anonymous draft creation; global daily AI budget in Redis plus alarm; SDK `maxRetries: 0`; cross-draft refine cap | Cookie-less, `X-Forwarded-For`-rotating draft spam is limited; budget exhaustion gives 429 or fallback; provider call count per job | SM-004 | No |
| SM-006 | Med | Verified Fixed (locally against Redis 7.4; see fix log) | No plaintext code in the job (encrypt, or generate in the worker); `removeOnComplete` true and short `removeOnFail` for email; never log the OTP subject; refuse console transport in production | Redis scan finds no code after `otp/request`; console log contains no code | — | No |

### Phase D — Data integrity and privacy

| ID | Sev | Status | Change | Regression test | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-008 | Med | Fixed — Pending Verification (validation, public filter and CSP `script-src-attr` verified locally; `unsafe-inline` for script elements is an accepted limit, see fix log) | URL, email and phone refinements in `ProfileContentSchema`; reject client `photo`; plan CSP tightening (report-only first) | Unit: bad schemes rejected; API: 400 on `PUT /me/profile` and `/drafts/:id`; e2e: rendered `href` values are safe | — | No |
| SM-009 | Med | Verified Fixed (locally; owner chose opt-in, 2026-12-07; see fix log) | Stop auto-publishing the account email, or make it an explicit opt-in | Publish with no contact email gives an empty public email | — | No |
| SM-010 | Med | Verified Fixed (locally; see fix log) | Check the code before the consent check; identical responses for known and unknown emails | Same status and code for both | SM-003 | No |
| SM-011 | Med | Fixed — Pending Verification (owner chose longer secure suffix, 2026-12-07; generator verified locally; WAF `limit-profile-lookups` validated, not applied; staging check AWS #34; see fix log parts 1 and 2) | CSPRNG and longer suffix, or a token for link-only profiles; WAF 404 rate rule | Entropy unit test; enumeration rate-limited | SM-015 | WAF yes |
| SM-025 | Low | Verified Fixed (locally; migration 0002 to run on staging first; see fix log) | Forward migration: FK on `published_version_id`, trigger blocking version `UPDATE`; conflict-safe handle and profile inserts | Concurrent publish gives 200 or 409, never 500; version `UPDATE` raises | P-3 | No |
| SM-026 | Low | Verified Fixed (locally; owner chose 30 days for owned drafts, 2026-12-07; see fix log) | Extend expiry on claim; batched cleanup; stuck-draft sweeper; refine `jobId` | Stuck draft is recovered; duplicate job ignored | — | No |
| SM-030 | Low | Verified Fixed (locally, Playwright; sign-out clears the story, and "Start over" added 2026-12-07; see fix log) | Clear the create-flow `localStorage` on sign-out | e2e: key removed | — | No |
| SM-033 | Info | Partly fixed (technical items verified locally); retention, processor disclosure and export scope await legal review | Retention policy for consents and audit, processor disclosure, export scope, send the deletion email | Per legal decision | Legal | No |

### Phase E — Reliability and architecture

| ID | Sev | Status | Change | Regression test | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-012 | Med | Fixed — Pending Verification (route and test verified locally; Terraform validated, not applied; staging check AWS #31; see fix log) | Web-only `/healthz`; point the ALB at it; health-check grace period | API down, and the web health check and cached profiles still serve | — | Yes |
| SM-013 | Med | Fixed — Pending Verification (heartbeat and check script verified locally; Terraform validated, not applied; staging check AWS #32; see fix log) | ECS `healthCheck` for the API; worker heartbeat plus `healthCheck` | Heartbeat fails when Redis is closed | — | Yes |
| SM-014 | Med | Fixed — Pending Verification (queue stats verified locally; alarms validated, not applied; owners to assign in docs/ops/ALERTS.md; staging check AWS #33; see fix log) | Metric filters and alarms: job failures, revalidate failures, queue age, AI fallback, SES bounces, WAF blocks; runbook with owners | Forced failure in staging raises an alarm | SM-031 | Yes |
| SM-015 | Med | Fixed — Pending Verification (allowlist verified locally; `/health` stays reachable until SM-012; see fix log) | Restrict the browser rewrite to an allowlist (`auth`, `drafts`, `me`); keep `/public` and `/health` internal | `/api/v1/public/sitemap` from the browser gives 404; the sitemap page works | — | No |
| SM-018 | Low | Verified Fixed (locally; staging: real widget hostname and action, AWS #27; see fix log) | Turnstile: fail-closed policy in production, check `hostname` and `action` | Mocked 5xx and hostname mismatch | — | No |
| SM-019 | Low | Fixed — Pending Verification (all parts verified locally; cookie swap needs staging, AWS checklist #29) | Absolute session lifetime; re-authentication for export and delete; `__Host-` cookie (migration path) | Old session rejected despite activity | — | No |
| SM-021 | Low | Fixed — Pending Verification | Dedicated `OTP_HMAC_KEY` with previous-key rotation; runbook | Old-key code verifies during the window | — | Secrets yes |
| SM-022 | Low | Accepted Risk (owner decision 2026-12-07: keep CLAUDE.md §6.1; see fix log) | Multi-code validity or a requester-aware cap | Victim's earlier code still works | SM-004 | No |
| SM-023 | Low | Fixed — Pending Verification (route check verified locally; WAF rule validated, not applied; staging check AWS #35; see fix log) | Block `/api/revalidate` at CloudFront or WAF | Public request gives 403 | — | Yes |
| SM-027 | Low | Fixed — Pending Verification (mocked-model tests pass; one real-model call to confirm the schema is accepted; see fix log) | Strict nested tool schema; escape delimiter tags; cost per job | Injection and malformed-output tests (mocked model) | — | No |
| SM-031 | Info | Verified Fixed (locally; Sentry left optional, see fix log) | Request and job correlation IDs; optional Sentry with scrubbing | Log line carries `request_id` end to end | — | No |
| SM-039 | Med | Verified Fixed (locally; failover timing on staging, AWS #7; see fix log) | Finite Redis retries and `commandTimeout` for the API client (BullMQ keeps `null`); pg `connectionTimeoutMillis` and `statement_timeout`; Fastify `requestTimeout`; web fetch timeouts; bounded readiness probe | Redis or Postgres stopped gives 503 within N s on `otp/request` and `/health` | — | No |
| SM-042 | Info | Verified Fixed (locally; retention still follows SM-033; see fix log) | Audit `profile.update`, `user.export`, session revocations and `otp.lockout`; write security events inside the transaction | One audit row per action, with no content values | SM-033 | No |

### Phase F — Performance (measure first; see PERFORMANCE_REPORT §5)

| ID | Sev | Status | Change (only after a measured baseline) | Verification | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-034 | Med | Fixed — measured locally (2 → 0 browser API calls per anonymous profile view); origin load to confirm on staging | Call `/me` on profile pages only when a signed-in hint cookie exists | Before and after: origin requests per profile view | P-3 | Staging |
| SM-035 | Low | Open — needs measurement | Polling backoff, or SSE | Database queries per second during N create flows | — | No |
| SM-036 | Low | Open — needs measurement | Size pools against concurrency and RDS `max_connections` | Pool wait time under burst | — | Staging |
| SM-037 | Low | Open | Version and audit retention; batched deletes | `EXPLAIN` plus row growth | SM-033 | No |
| SM-038 | Info | Open — needs measurement | Queue-depth scaling for the worker | Scale-out test | SM-014 | Yes |

### Phase G — Infrastructure and deployment

| ID | Sev | Status | Change | Verification | Depends on | AWS? |
|---|---|---|---|---|---|---|
| SM-016 | Med | Fixed — Pending Verification (WAF rules validated, not applied; staging runs them in Count mode; load test AWS #34; see fix log) | Exclude polling from the rate rule; Count mode first; `SizeRestrictions_BODY` override | Staging load test from one IP | SM-035 | Yes |
| SM-017 | Med | Fixed — Pending Verification (needs the GitHub environments, the first apply and a staging deploy-and-rollback rehearsal) | Plan on PR, apply the approved plan; production restricted to `main` with reviewers; deploy role in Terraform with OIDC `sub` condition; rollback runbook and rehearsal; richer smoke tests | Staging deploy and rollback rehearsal | P-2 | Yes |
| SM-024 | Low | Fixed — Pending Verification | Separate migrate role; scan gate; pin Actions to SHAs; checksum for the CA bundle; document state-bucket access | `terraform plan` review | SM-028 | Yes |
| SM-032 | Info | Open | Verify the CloudFront cache key for RSC and HTML, and its cookies | Staging header tests | Staging | Yes |
| SM-040 | Low | Fixed — Pending Verification | Separate `api` and `worker` task roles; `ANTHROPIC_API_KEY` to the worker only, `TURNSTILE_SECRET` to the API only | IAM policy simulator on staging | — | Yes |
| SM-043 | **High** | Verified Fixed (local Docker build; first staging deploy to confirm; see fix log) | Bake `API_INTERNAL_URL=http://api:4000` into the web image (Dockerfile `ARG`/`ENV` and/or `deploy.yml --build-arg`), or proxy `/api/v1` at runtime; add a deploy smoke test through CloudFront | Routes-manifest destination check; `curl /api/v1/me` through the site (AWS #23) | — | Smoke test only |
| SM-041 | Info | Accepted Risk (owner, 2026-12-07) | Decide on customer-managed KMS keys before launch (changing the RDS key later needs a snapshot and restore) | `terraform plan` review | — | Yes |

## Finding record fields (brief §11)

| Field | Current value for every finding SM-001 to SM-042 |
|---|---|
| Evidence | `SECURITY_FINDINGS.md` and `PERFORMANCE_REPORT.md`, per finding |
| Root cause | `INITIAL_AUDIT_REPORT.md` Appendix A, per finding |
| Proposed fix | The "Change" column above |
| Files changed | Per fix, in the fix log below |
| Regression tests | The "Regression test" or "Verification" column above; tests written are listed per fix in the fix log |
| Verification status | Per finding, in the status column and the fix log. Baseline and prerequisite results: P-1 to P-4 above |
| Remaining risk | The full risk described in the finding, until it is fixed and verified |

## Fix log

For each fix, record: finding ID, root cause, files changed, migration or infrastructure impact, regression test added, commands run, actual results, remaining risk.

### SM-001 — Privacy not enforced across web tasks (2026-12-06) — Fixed, Pending Verification

- **Root cause:** each web task keeps its own ISR and data cache (24 h), and the worker's purge reaches only one task. A task the purge missed keeps serving the old public render. CloudFront could then cache it again, with a 1-year stale-while-revalidate window.
- **Design chosen:** visibility is checked on every origin request, before any cache is consulted. The earlier proposal (a shared Redis cache handler) was not used. A shared cache still depends on the purge succeeding, and it adds a new Redis dependency to the web tier. This design makes the purge an optimisation rather than the control (it also covers the read-path part of SM-002).
  - `apps/web/proxy.ts` (Next 16 Proxy) calls the new `GET /public/profiles/:handle/meta` uncached, with a 3 s timeout.
  - Private, missing or deleted profile: 404 with `no-store`.
  - API unreachable or 5xx: 503 with `no-store` (fail closed).
  - Visible profile: rewrites to `/profile-render/<handle>/<epoch>`. The epoch is a hash of published version, mode, cover seed and `updated_at`. A cached render for an older state therefore cannot be served on any task.
  - The share image is rendered fresh on each request.
  - Profile ISR is shortened from 24 h to 60 s, and `expireTime: 300` bounds CloudFront's stale-while-revalidate window.
- **Files changed:**
  - API: `apps/api/src/profiles/profiles.service.ts` (`visibleRow`, `epoch`, `getPublicMeta`; `epoch` added to `getPublic`) and `apps/api/src/profiles/profiles.controller.ts` (meta route; `no-store` on both public profile routes).
  - Shared: `packages/shared/src/schema.ts` (`PublicProfileDto.epoch`, `PublicProfileMetaDto`) and `packages/shared/src/constants.ts` (`profile-render` reserved).
  - Web: `apps/web/proxy.ts` (new), `apps/web/lib/profile-route.ts` (new), `apps/web/lib/server-api.ts`, and `apps/web/app/[handle]/opengraph-image.tsx`.
  - Web routes: `apps/web/app/[handle]/page.tsx` and `profile-chrome.tsx` moved to `apps/web/app/profile-render/[handle]/[epoch]/`; `apps/web/app/profile-render/missing/page.tsx` is new.
  - Web config and tests: `apps/web/next.config.ts`, `apps/web/package.json` (vitest and scripts), `apps/web/vitest.config.ts`, `apps/web/test/privacy-cache.test.ts` and `apps/api/test/api.test.ts`.
- **Compatibility:**
  - Public URLs are unchanged (`/<handle>` and `/<handle>/opengraph-image`). The canonical URL, Open Graph and JSON-LD output are unchanged.
  - API contract: additive only (the `epoch` field and the meta route).
  - No database migration. No Terraform change.
  - The handle `profile-render` is now reserved. Any existing account that holds it would need a rename; this can be checked with a query before deploying.
- **Operational impact:**
  - Every profile request that misses CloudFront now costs one cheap indexed API query, and the API must be up to serve profiles (fail-closed by design).
  - 404s are now `no-store`, so requests for non-existent handles reach the API. This raises the importance of SM-015 and SM-016 (throttling and WAF).
  - Share images are no longer cached at the origin.
- **Regression tests:**
  - `apps/web/test/privacy-cache.test.ts` runs two standalone web instances against a mock API and covers 10 cases:
    - public→private with the purge reaching one task, and with no purge at all;
    - hiding a field without a purge;
    - 20 concurrent reads after a privacy change;
    - private→public;
    - the share image of a private profile;
    - fail-closed when the API is down;
    - the edge cache lifetime bound;
    - direct requests to the internal render path;
    - redirect of mixed-case handles.
  - `apps/api/test/api.test.ts` adds "public privacy check (SM-001)": the epoch changes on edit, cover shuffle and mode change; private gives 404; both routes return `no-store`.
- **Commands run and results:**
  - Before the fix: `pnpm --filter @superme/web test:privacy` gave 8 failed / 2 passed, reproducing the finding. Observed failures:
    - task B served the profile (200) after it was made private;
    - the hidden email was still shown;
    - a stale 404 was served after the profile went public again;
    - the share image of a private profile was served;
    - the response was 200 rather than 503 with the API down;
    - `s-maxage` was 86400.
  - After the fix:
    - `next build` plus the privacy suite: **10 passed**.
    - `pnpm -r typecheck`: pass.
    - `pnpm -r build`: pass. Profile renders are ISR (●), and `/profile-render/missing` and the share image are dynamic.
    - `pnpm --filter @superme/shared test`: 7 passed.
    - API test (run 2026-12-06 against Postgres 17 and Redis 7.4 in Docker): `api.test.ts` **12 passed**, including "public privacy check (SM-001)".
- **Found during the fix:** Next.js treats a proxy rewrite as external, and loops, when the server binds `127.0.0.1`, because NextURL renames loopback IPs to `localhost`. Production binds `0.0.0.0` (`apps/web/Dockerfile`) and is unaffected. The test binds `0.0.0.0` to match. Do not set `HOSTNAME=127.0.0.1` for the web server.
- **Remaining risk / still to verify:**
  1. ~~Run the API integration test against Postgres and Redis~~ Done: passes.
  2. In staging with `web_count >= 2` behind CloudFront and the ALB, measure the actual edge exposure window after a privacy change. Expected at most about 60 s plus a 300 s stale window. The worker's CloudFront invalidation usually clears it sooner.
  3. Optional Terraform cap on CloudFront `max_ttl` for profile paths. Needs approval.
  4. Load-test the extra meta call per origin request, together with SM-034 and SM-035.
  5. The purge path itself (SM-002: outbox and alerting) is still open. It now affects freshness only, not privacy.

### SM-003 (+ SM-020) — OTP verify not atomic, not throttled (2026-12-06) — Verified Fixed (locally)

- **Root cause:** `OtpService.verify` ran GET, compare and SET as separate Redis commands. Concurrent wrong guesses all saw the same attempt count, so the 5-try cap did not hold. Two concurrent correct codes both passed (SM-020). `POST /auth/otp/verify` had no rate limit.
- **Change:**
  - Verification is now one Redis Lua script (`VERIFY_SCRIPT` in `apps/api/src/auth/otp.service.ts`): read, check the lock, compare the HMAC, then either delete (success) or increment and re-store with the remaining TTL (wrong). Redis runs it without interleaving, so each guess is counted and a code is used at most once.
  - New per-IP verify limit: `LIMITS.otpVerifyPerIpPerHour = 60`, checked before the script runs.
  - The stored format (JSON with `h`, `attempts`, `sentAt`) and all error codes and messages are unchanged.
- **Deliberately not done:** a per-email verify cap. The atomic counter already bounds guessing to 5 codes × 5 tries = 25 per email per hour (a success chance of about 1 in 40,000 per hour). A tighter per-email cap would let anyone lock a victim out of sign-in with a few bad guesses. Revisit if monitoring shows targeted guessing.
- **Files changed:** `apps/api/src/auth/otp.service.ts`, `apps/api/src/auth/auth.controller.ts` (passes the client IP to verify), `packages/shared/src/constants.ts`, and the new test `apps/api/test/otp.test.ts`.
- **Compatibility:**
  - No migration and no infrastructure change.
  - Codes issued before the deploy remain valid, because the format is unchanged.
  - Uses `EVAL` (Lua with cjson), which ElastiCache for Redis 7 supports.
  - The per-IP limit uses `req.ip`, which can be spoofed until SM-004 is fixed. The per-code attempt limit does not depend on the IP.
- **Regression tests** (`apps/api/test/otp.test.ts`, needs Redis only):
  - 50 concurrent wrong guesses: exactly 5 evaluated; the other 45 are refused unevaluated (`too_many_attempts` once, then `code_expired`, because the locked code is deleted, as before), and the real code is then refused.
  - 20 concurrent correct submissions: exactly 1 succeeds, and a replay fails.
  - A correct guess racing 29 wrong ones: at most 1 success and at most 5 wrong attempts evaluated.
  - After 5 wrong tries even the right code fails; a wrong try does not extend the expiry; expired codes are refused.
  - A new code invalidates the previous one.
  - The per-IP limit applies across emails, and other IPs are unaffected.
  - The existing `api.test.ts` "locks after 5 tries" test still describes the behaviour.
- **Commands run and results:**
  - `pnpm -r build`: pass. `pnpm -r typecheck`: pass. The test files type-check (`tsc` with test included).
  - `vitest run test/otp.test.ts` against Redis 7.4.12 (Docker): **8 passed**, 3 runs out of 3. `vitest run test/api.test.ts` against Postgres 17 and Redis: **12 passed**.
  - The same OTP tests against the **unfixed** `verify()` (temporary copy of the HEAD version, since removed): **4 failed**. All 50 concurrent wrong guesses were evaluated (cap: 5), 20 of 20 concurrent correct submissions succeeded (should be 1), 29 wrong guesses were evaluated in the race, and there was no per-IP limit. This confirms the tests detect the vulnerability.
- **Remaining risk:**
  - Verified locally only. ElastiCache uses the same Redis 7 `EVAL`; no AWS-specific behaviour is involved.
  - A distributed attack across many IPs is still bounded only by the per-code limit (25 guesses per email per hour). Consider an alarm on the ratio of failed to successful verifications (SM-014).

### Local test environment (2026-12-06)

- Docker Desktop 4.101.0 (Engine 29.10.1) was installed with WSL2 on the audit machine.
- The repository's `docker-compose.yml` services ran with the host ports remapped by a session-only override (not in the repo): Postgres on `127.0.0.1:55432` and Redis on `127.0.0.1:56379`. The machine already runs native PostgreSQL 16 and 17 Windows services that hold `0.0.0.0:5432`.
- Test command: `TEST_DATABASE_URL=postgres://superme:superme@127.0.0.1:55432/superme_test TEST_REDIS_URL=redis://127.0.0.1:56379/15 pnpm --filter @superme/api test`, with `C:\Program Files\PostgreSQL\17\bin` on `PATH` for `psql`.

### SM-004 — Client IP spoofable through `X-Forwarded-For` (2026-12-06) — Fixed, Pending Verification

- **Root cause:** the API ran Fastify with `trustProxy: true`, so `req.ip` was the left-most `X-Forwarded-For` entry, which the client controls. CloudFront and the ALB append to that header, and Next's rewrite proxy passes it on unchanged. Every per-IP limit (OTP send, OTP verify, drafts), the Turnstile `remoteip`, and the IPs recorded in sessions, consents and the audit log could be forged.
- **Change:**
  - **Web.** New `apps/web/lib/client-ip.ts`. `proxy.ts` now runs on every path except `_next/static` and `_next/image`, which includes `/api/v1/*` in any case and with any extension. On each request it deletes any client-sent `x-superme-client-ip`. It then sets that header from `X-Forwarded-For` entry `length - hops`, which is the address the outermost trusted proxy appended.
    - `TRUSTED_PROXY_HOPS` defaults to 2 in production (CloudFront, then the ALB) and 0 otherwise.
    - Values that are not plain IP addresses are dropped.
  - **API.** `trustProxy: false`. `clientIp()` (`apps/api/src/common/request.ts`) uses `x-superme-client-ip` only when it passes `net.isIP`, and otherwise falls back to the socket peer.
  - **Why the API can trust this header:** Terraform makes the API reachable only inside the `app` security group, through Service Connect. The ALB accepts only the CloudFront prefix list and forwards only to web on port 3000. Every external request therefore passes through `proxy.ts`, which overwrites the header.
- **Files changed:** `apps/web/lib/client-ip.ts` (new), `apps/web/proxy.ts`, `apps/api/src/app.ts` and `apps/api/src/common/request.ts`.
  - Tests: `apps/web/test/client-ip.test.ts` (new, unit), `apps/web/test/client-ip-proxy.test.ts` (new, end to end) and `apps/web/test/standalone.ts` (new; shared standalone-server helper, used by the privacy test). Also `apps/web/test/privacy-cache.test.ts` (uses the helper), `apps/web/package.json` (`test:standalone` script) and `apps/api/test/api.test.ts`.
- **Compatibility:**
  - No API contract or database change. No Terraform change; the default hop count matches the current Terraform chain.
  - Local development (`pnpm dev`, no proxies) uses the socket address, as before.
  - The proxy now also runs on public files such as `/favicon.ico` and `/robots.txt`. That costs one header copy and no API call.
- **Regression tests:**
  - Web unit tests (6):
    - the CloudFront-appended address is chosen whatever the client prepends;
    - IPv6;
    - fewer entries than hops;
    - no proxies;
    - invalid values, `ip:port`, and over-long values are rejected;
    - hop defaults.
  - Web end to end (4; standalone build, mock API on the build-time rewrite target):
    - a spoofed `X-Forwarded-For` and a spoofed `x-superme-client-ip` are both replaced by the real viewer address;
    - rotating prefixes do not change the address;
    - a spoofed header is removed when no address can be derived;
    - `.json` and upper-case paths cannot skip the rewrite.
  - API (2): `clientIp()` ignores `X-Forwarded-For` and validates the header; 21 OTP requests with rotating `X-Forwarded-For` hit the per-IP limit (the 21st returns 429).
- **Commands run and results:**
  - Fixed code:
    - `pnpm -r build` and `pnpm -r typecheck`: pass. Shared: 7/7.
    - `apps/api`: `vitest run test/api.test.ts` gives **14/14**, and `otp.test.ts` gives **8/8** (Postgres 17 and Redis 7.4 in Docker).
    - `apps/web`: `next build && vitest run` gives **20/20** (SM-001 privacy 10, SM-004 end-to-end 4, unit 6).
  - Original code (temporary `git show HEAD:` copies of `proxy.ts`, `app.ts` and `request.ts`, restored afterwards and the diff confirmed): **all 6 new end-to-end and API tests fail**. The API received the spoofed `6.6.6.6`, and 21 rotating-`X-Forwarded-For` OTP requests all returned 200.
- **Remaining risk / still to verify:**
  1. On staging, confirm the real header chain is CloudFront → ALB (2 hops, ALB XFF mode append), as in AWS checklist #4. If it differs, set `TRUSTED_PROXY_HOPS`.
  2. The trust in `x-superme-client-ip` rests on network isolation. If the API is ever exposed (an ALB rule, a public task), the header can be forged. Defence in depth for later: an HMAC or shared-secret header from the web tier, or `CloudFront-Viewer-Address`.
  3. A request that bypassed CloudFront would get the left-most entry. This is blocked by the ALB's prefix-list security group and `x-origin-verify` rule.
- **Found during this fix:** SM-043 (the production web image proxies `/api/v1` to `localhost:4000`). Recorded as a new High finding; not fixed, because it needs approval.

### SM-043 — Web image proxies `/api/v1` to `localhost:4000` (2026-12-06) — Verified Fixed (local Docker build)

- **Root cause:** Next.js evaluates `rewrites()` during `next build` and stores the destination in the routes manifest. The web Dockerfile did not provide `API_INTERNAL_URL` at build time, so the image always proxied `/api/v1/*` to the fallback `http://localhost:4000`. The runtime `API_INTERNAL_URL` in the ECS task definition only affects server-side `fetch`.
- **Change:**
  - `apps/web/Dockerfile`: `ARG API_INTERNAL_URL=http://api:4000` in the build stage. This is the Service Connect name, which is the same in every environment, and it is not a secret.
  - After `next build`, the new guard `apps/web/scripts/check-api-rewrite.mjs` runs. It fails the image build if the `/api/v1` rewrite does not point at `API_INTERNAL_URL`, or if that is a loopback address (unless `ALLOW_LOOPBACK_API=1`).
  - `deploy.yml` is **unchanged**: the Dockerfile default applies, and the existing post-rollout smoke test already calls `/api/v1/health` through the site.
- **Files changed:** `apps/web/Dockerfile`, `apps/web/scripts/check-api-rewrite.mjs` (new), `apps/web/scripts/check-api-rewrite.d.mts` (new, types for the test) and `apps/web/test/check-api-rewrite.test.ts` (new).
- **Compatibility:** no application, API or Terraform change. Local `pnpm dev` and CI builds are unaffected; the guard runs only in the Docker build. To point an image at a different API, pass `--build-arg API_INTERNAL_URL=...`.
- **Regression tests and verification:**
  - Guard unit tests: 4 cases. It passes for `http://api:4000`. It fails for the old `localhost` destination, for a loopback URL unless allowed, and for a missing rewrite or setting.
  - `docker build -f apps/web/Dockerfile .` (linux/amd64; deploy builds arm64 on an ARM runner) succeeds, and the build log shows `API rewrite check passed: /api/v1/* -> http://api:4000`.
  - End to end on a Docker network: the built web image with a stand-in container aliased `api` listening on 4000.
    - `GET /api/v1/health` through the web container returns **200** and reaches `api:4000/health`. Before the fix: 500, reproduced on the standalone build.
    - The same run confirms SM-004 in the real image. With `X-Forwarded-For: 6.6.6.6, 203.0.113.7, 198.51.100.1` and a spoofed `x-superme-client-ip: 6.6.6.6`, the API received `203.0.113.7`.
  - The same build with `--build-arg API_INTERNAL_URL=http://localhost:4000` **fails** at the guard.
  - Web suite: **24/24**.
- **Remaining risk:**
  - Confirm on the first staging deploy (AWS checklist #23). The arm64 build was not run locally.
  - The smoke test runs after rollout. A pre-rollout check would need the image to be started in CI; that is optional now that the build guard exists.
- **Cleanup:** the test images and containers (`superme-web:sm043`, `sm043-*`, network `sm043net`) were removed. The `node:22-bookworm-slim` base image remains in the local Docker cache.

### SM-005 — AI drafting abuse: cost and denial of service (2026-12-06) — Fixed, Pending Verification

- **Root cause:**
  - Nothing bounded total model spend.
  - Anonymous drafts relied on a cookie the client can throw away, plus a per-IP limit (spoofable until SM-004).
  - `POST /drafts` had no bot check.
  - The SDK retried twice inside each of the 2 queue attempts, so one draft could cost up to 6 calls.
- **Change** (numbers approved by the owner 2026-12-06):
  1. **Bot check:** anonymous `POST /drafts` requires a Turnstile token, using the existing `TurnstileService`, which fails open only when Cloudflare is unreachable. Signed-in users are exempt; they are limited per account. The create page shows the widget before sign-in, and re-mounts it after each attempt because tokens are single-use.
  2. **Global daily budget:** `AI_DAILY_CALL_BUDGET`, default **2,000 model calls per UTC day**, is shared by all workers through a Redis counter (`RedisAiBudget`) and checked inside `AiGateway` before every provider call.
     - It counts first drafts, refinements and retries alike: every call costs money.
     - When the budget is exhausted, or Redis does not answer within 2 s, the gateway uses the offline drafter (`model = local-rules-budget`). People still get a profile, and no paid call is made.
     - The first refusal each day logs `ai.budget_exhausted`; a failed check logs `ai.budget_unavailable`.
  3. **Alert:** a CloudWatch log metric filter and alarm on each of those log lines, sent to the existing SNS alarm topic (`infra/terraform/monitoring.tf`).
  4. **Retries:** SDK `maxRetries: 0`. BullMQ's 2 attempts remain, so there are at most 2 provider calls per draft.
- **Files changed:**
  - API: `apps/api/src/ai/ai-budget.ts` (new), `apps/api/src/ai/ai-gateway.ts`, `apps/api/src/worker.ts`, `apps/api/src/config.ts`, `apps/api/src/drafts/drafts.controller.ts` and `apps/api/src/auth/auth.module.ts` (exports `TurnstileService`).
  - Web and docs: `apps/web/app/create/create-flow.tsx`, `infra/terraform/monitoring.tf`, `.env.example` and `README.md`.
  - Tests: `apps/api/test/ai-gateway.test.ts` (new) and `apps/api/test/drafts-turnstile.test.ts` (new).
- **Compatibility and product impact:**
  - **API contract:** `POST /drafts` accepts an optional `turnstileToken`. Anonymous callers get `400 bot_check` without a valid token **when `TURNSTILE_SECRET` is set**. Development, CI and e2e (no secret) are unaffected.
  - **Budget fallback:** past the budget, drafts are plainer (rule-based) for the rest of the UTC day, and refinements apply only simple deterministic edits.
  - No migration.
  - **Terraform:** 2 new metric filters and 2 alarms. Source only: `terraform validate` passes, **nothing applied**.
  - `AI_DAILY_CALL_BUDGET` is not set in `ecs.tf`, so the default of 2000 applies.
- **Regression tests:**
  - `ai-gateway.test.ts` (7), using a fake provider through an injected `fetch`, so no network or key is involved:
    - exactly one provider request per attempt on 529, 500 or 429;
    - a successful call is sanitised and counted once;
    - an exhausted budget means no provider call for draft or refine;
    - with no key, no budget is spent.
  - Redis budget, also in `ai-gateway.test.ts`:
    - exactly `limit` calls across two instances racing, with a single alert;
    - the key has a TTL;
    - the count resets at the UTC day boundary;
    - it fails closed when Redis errors or hangs (2 s timeout).
  - `drafts-turnstile.test.ts` (4; full app with a Turnstile secret, Cloudflare stubbed):
    - no token gives 400 and no anonymous cookie is set;
    - a forged token gives 400;
    - a valid token gives 201;
    - a signed-in user needs no token.
- **Commands run and results:**
  - Fixed code:
    - `pnpm -r build` and `pnpm -r typecheck`: pass. The test files type-check.
    - `apps/api`: `vitest run` gives **33/33** across 4 files (Postgres 17 and Redis 7.4 in Docker).
    - `apps/web`: `vitest run` gives **24/24**. Shared: 7/7.
    - `terraform validate` (hashicorp/terraform:1.9, run in a throwaway container copy): valid. `terraform fmt -check` reports only pre-existing alignment in `locals.alarms`, which I left untouched.
  - Original code (temporary `git show HEAD:` copies of the gateway, drafts controller and auth module, restored afterwards):
    - the Turnstile tests fail: anonymous drafts were accepted without or with a forged token;
    - a stubbed 529 provider received **3** requests per attempt (6 per draft).
- **Not run:** the Playwright e2e suite. Its browsers are not installed here, and CI runs it. It runs without a Turnstile site key, so the create flow takes the same path as before, but the widget path is unverified in a browser.
- **Remaining risk / still to verify:**
  1. On staging with real Turnstile keys, the widget appears on the write step, a draft can be created, and a retry after an error gets a fresh token.
  2. The alarm fires: set `AI_DAILY_CALL_BUDGET=1` on staging and create 2 drafts.
  3. The 2,000-call default is a cost ceiling, not a measured figure. Revisit with real cost per draft (PERFORMANCE_REPORT).
  4. Per-user and anonymous refine caps are unchanged (15 per draft per day); the global budget bounds their total.
  5. Turnstile fails open if Cloudflare is unreachable. During such an outage only the per-cookie and per-IP limits and the global budget apply.

### SM-002 — Purges lost silently; no alert (2026-12-06) — Fixed, Pending Verification

- **Root cause:**
  - The purge was enqueued to Redis **after** the database commit. If Redis failed at that moment, the user got a 500 although the change had committed, and no purge existed.
  - Revalidate jobs had 3 attempts (about 7 s in total) and were then only logged. There was no alarm and no reconciliation.
- **Change:**
  1. **Outbox table:** new `purge_outbox` table, migration `0001_purge_outbox.sql`, generated by drizzle-kit; `0000` is untouched.
     - Every visible change writes its purge row **inside the same transaction**: publish, edit, mode, cover shuffle and account deletion.
     - `setMode` and `shuffleCover` were single statements; they are now wrapped in a transaction.
  2. **Best-effort nudge after commit:** the API queues a `drain` job, but a failure is only logged (`purge.nudge_failed`) and never fails the request.
  3. **Worker drain** (`apps/api/src/jobs/purge.ts`), run by the nudge and by a job scheduler every 15 s:
     - claims due rows with `FOR UPDATE SKIP LOCKED` plus a 2-minute lease, so no transaction is held during the HTTP calls;
     - purges the web cache and then CloudFront;
     - deletes the row on success;
     - on failure, backs off exponentially (5 s doubling, capped at 15 min, and in practice no sooner than the next 15 s drain) and **never gives up**;
     - from the 5th attempt each failure logs `purge.stuck`. A rollout or crash mid-purge just lets the lease expire, and the row is retried.
  4. **Old-format jobs:** `purge` jobs already queued by the previous version are still processed directly.
  5. **Alarm:** a `purge-stuck` CloudWatch metric filter and alarm on the SNS topic (`infra/terraform/monitoring.tf`). Terraform source only: `terraform validate` passes, **not applied**.
  6. **`REVALIDATE_SECRET`:** no change was needed. Every ECS environment, staging included, runs with `NODE_ENV=production`, where `config.ts` already refuses to start without it.
- **Files changed:** `packages/db/src/schema.ts` (`purgeOutbox`), `packages/db/migrations/0001_purge_outbox.sql` (new), `packages/db/migrations/meta/0001_snapshot.json` (new) and `packages/db/migrations/meta/_journal.json`.
  - API: `apps/api/src/jobs/purge.ts` (new), `apps/api/src/profiles/profiles.service.ts`, `apps/api/src/worker.ts` and `apps/api/src/infra/queues.ts`.
  - Infrastructure and tests: `infra/terraform/monitoring.tf` and `apps/api/test/purge-outbox.test.ts` (new).
- **Migration and rollout:**
  - The migration is additive: one new table and index. `deploy.yml` runs migrations before rolling out services, so the new code finds the table.
  - **Rollback:** the previous version ignores the table. Pending rows then wait until a version with the drain is deployed again, which affects freshness only. Dropping the table is safe once it is empty.
  - No change to an API contract.
- **Regression tests** (`apps/api/test/purge-outbox.test.ts`, 8, Postgres 17 and Redis 7.4 in Docker):
  - every visible change records a purge (publish, edit, mode, cover, delete);
  - **a Redis failure after commit gives 200, and the purge row exists**;
  - the purge row rolls back with a failed transaction;
  - a successful drain deletes the row;
  - 6 failures retry with backoff, logging `purge.retry` ×4 and `purge.stuck` ×2, then success deletes the row;
  - 4 concurrent drainers over 30 rows purge each row exactly once;
  - an expired lease (crashed drainer) is picked up again;
  - backoff values.
  - Privacy when purges fail is covered by the SM-001 web test "public → private with NO purge at all: still 404 everywhere".
- **Commands run and results:**
  - `pnpm -r build` and `pnpm -r typecheck`: pass. Test files type-check.
  - `apps/api` `vitest run`: **41/41** (5 files). `apps/web` `vitest run`: **24/24**. Shared: 7/7.
  - `terraform validate`: valid. The `fmt` differences are only pre-existing lines.
  - Original `profiles.service.ts` (temporary `git show HEAD:` copy, restored afterwards): the recording tests **fail**. A Redis failure after commit returned **500**, and no purge was recorded.
  - Real worker smoke test: `node dist/worker.js` against Docker Postgres and Redis, with a mock web `/api/revalidate`.
    - An outbox row's first purge failed (503) and logged `purge.retry`; the scheduled drain retried it at about 17 s, it succeeded, and the row was deleted.
    - A legacy `purge` job was processed at about 2 s.
    - Graceful SIGTERM shutdown was not exercised: on Windows the signal terminates the process.
- **Remaining risk / still to verify:**
  1. On staging (AWS checklist #26): a real CloudFront invalidation and the `purge-stuck` alarm.
  2. CloudFront `stale-while-revalidate` behaviour (checklist #3). The window is already capped by `expireTime: 300` (SM-001).
  3. The outbox has no row-age metric. The stuck alarm covers persistent failure; a backlog gauge could come later with the observability work (SM-014).
  4. Graceful worker shutdown on Linux/ECS still needs checking (checklist #22).

### SM-006 — Plaintext OTP codes in queue payloads and logs (2026-12-06) — Verified Fixed (locally)

- **Root cause:** `OtpService.send` put the plain code in the BullMQ job, which Redis kept for up to 1,000 completed and 5,000 failed jobs, and the console transport logged the email subject, which contains the code.
- **Change:**
  1. **Sealed code:** `seal`/`open` helpers in `common/crypto.ts` use AES-256-GCM, with a key derived by HKDF from `COOKIE_SECRET` for the purpose `otp-email-job`. The worker already receives `COOKIE_SECRET` (`ecs.tf` `api_secrets`), so no infrastructure change is needed. Altered values or a different key are refused.
  2. **Retention:** the email queue now removes jobs once sent and keeps at most 100 failed ones. This also covers the welcome and account-deletion emails, which hold an address.
  3. **Logging:** the console transport logs `to` and `template`, never the subject. Only with `NODE_ENV=development` does it also print the code, since there is no inbox locally.
  4. **Production:** `config.ts` refuses `EMAIL_TRANSPORT=console`.
  5. **Rollout:** jobs queued by the previous version with a plain `code` are still sent.
- **Files changed:** `apps/api/src/common/crypto.ts`, `auth/otp.service.ts`, `jobs/email.ts`, `infra/queues.ts`, `config.ts`; new test `apps/api/test/email-otp.test.ts`.
- **Migration and infrastructure:** none. No API contract change.
- **Regression tests** (5, Redis 7.4 in Docker):
  - after `send`, a scan of every key, hash, list and sorted set in Redis does not contain the code, and the worker still decodes it;
  - an altered sealed value, or one read with another key, throws;
  - an old-format job still renders;
  - the console log line has no code outside development;
  - production config refuses the console transport.
- **Commands run and results:** `tsc --noEmit` passes; `apps/api` `vitest run` **46/46** (6 files). With the original `otp.service.ts` (temporary `git show HEAD:` copy, restored), the Redis-scan test **fails**.
- **Remaining risk:**
  - The recipient address is still in the job while it waits, because it is needed to send it.
  - Rotating `COOKIE_SECRET` makes codes queued at that moment undeliverable; the user just asks for a new one. Rotation is covered by SM-021.
  - Old jobs already in a deployed Redis keep their plain codes until they age out. Those codes expire after 10 minutes.

### SM-039 — No timeouts on Redis, Postgres or HTTP in the API (2026-12-06) — Verified Fixed (locally)

- **Root cause:**
  - The API's Redis client used `maxRetriesPerRequest: null`, a setting only BullMQ's blocking worker connection needs, so every command waited for Redis to come back.
  - The pg pool had no connection timeout and no `statement_timeout`.
  - The readiness probe waited on both dependencies without a bound.
  - Outage errors surfaced as 500 `internal`.
- **Change:**
  1. **Redis:** the API client (`infra.module.ts` `API_REDIS_OPTIONS`) gives up after 2 retries, with a 2 s command timeout and a 5 s connect timeout. The worker's BullMQ connection keeps `null`.
  2. **Postgres:** `createDb` takes optional timeouts. Every pool waits at most 5 s for a connection. `statement_timeout` is 10 s in the API and 30 s in the worker. Migrations and the seed script keep no statement timeout.
  3. **Fastify:** `requestTimeout` is 30 s.
  4. **Readiness:** `/health` bounds each check to 2 s.
  5. **Errors:** `dependencyDown()` in `app.ts` recognises Redis and Postgres outage errors, following drizzle's `cause` chain. They now return **503** `unavailable` with `Retry-After: 5` and a warning log, instead of 500 with a stack trace. Other errors are unchanged.
  6. **Web:** the server-side fetches already had `AbortSignal.timeout` (added with SM-001); no change.
- **Files changed:** `packages/db/src/client.ts`, `apps/api/src/infra/infra.module.ts`, `app.ts`, `health.controller.ts`, `worker.ts`; new test `apps/api/test/dependency-timeouts.test.ts`.
- **Migration and infrastructure:** none.
- **API contract:** outage responses change from 500 `internal` to 503 `unavailable`. The web client already shows the `message` of any error.
- **Regression tests** (6). A closed port stands for a stopped service; a TCP server that accepts and never replies stands for a hung one or a failover.
  - Redis refused: `/health` 503 in under 4 s, `otp/request` 503 `unavailable`.
  - Redis hanging: the same.
  - Postgres hanging: `/health` 503 in under 4 s, a profile read 503 in under 8 s.
  - Postgres refused: 503, not 500.
  - `pg_sleep` past the statement timeout is cancelled.
  - Constraint errors and bugs are not classed as outages.
- **Commands run and results:**
  - `pnpm -r typecheck`: pass. `apps/api` `vitest run`: **52/52** (7 files).
  - With the original four files (temporary `git show HEAD:` copies, restored and rebuilt): **6/6 fail**. The requests were still open after 9 s, and a stopped database gave 500.
- **Remaining risk:**
  - Real ElastiCache and RDS failover timings still need checking on staging (AWS checklist #7).
  - 10 s is a guess at a safe statement ceiling. Revisit it with real query timings (SM-036).
  - Requests in flight during a blip fail with 503 rather than waiting. That is intended.

### SM-010 — Email enumeration through `consent_required` (2026-12-06) — Verified Fixed (locally)

- **Root cause:** `AuthController.verify` looked the account up before checking the code, so a wrong code revealed whether an email had an account.
- **Change:**
  - Without consent flags, the code is checked first, in a new "confirm only" mode of the atomic verify script (wrong tries still count). Only after a correct code is the account looked up.
    - A new account gets `consent_required`, and the code stays usable.
    - An existing account then uses the code up with the normal atomic call, so the code still works only once.
  - With consent flags the flow is unchanged: one atomic verify.
  - The wrong-code path no longer queries the database, so its timing no longer depends on whether the account exists.
  - `otp/request` never looked accounts up, so code requests already answered the same for every email.
- **Product behaviour:**
  - The web form (`AuthForm.tsx`) already handles `consent_required` by showing the consent box and resending the same code, so the experience is unchanged.
  - The only difference: someone new who types a **wrong** code is told it is wrong before being asked for consent.
- **Files changed:** `apps/api/src/auth/auth.controller.ts`, `auth/otp.service.ts` (`consume` option); `apps/api/test/api.test.ts` (2 tests).
- **Regression tests:**
  - A wrong code for a known and an unknown email gives identical status and body.
  - A new account gets `consent_required` after a correct code; the same code then signs in once and is refused a second time.
  - The existing consent tests and the SM-003 OTP tests still pass.
- **Commands run and results:**
  - `apps/api` `vitest run`: **54/54**.
  - With the original controller and OTP service (temporary `git show HEAD:` copies, restored), the enumeration test **fails**.
- **Remaining risk:** accounts that need consent and those that don't still differ, but only after a correct code, which only the inbox owner has.

### SM-008 — Editor and draft-update input skip URL, email and phone validation (2026-12-07) — Fixed, Pending Verification

- **Root cause:**
  - URL, email and phone checks lived only in `sanitizeDraft`, so they applied to AI output and not to `PUT /drafts/:id` or `PUT /me/profile`.
  - `photo` was ignored on profile edits but not on draft updates, and publishing copies the draft.
- **Change:**
  1. **Shared schema** (`packages/shared/src/schema.ts`): `ProfileContentSchema` validates `social.*`, `featured[].url`, `contact.email` and `contact.phone`. The editor, both update endpoints and the AI path now share one validator.
     - **Links:** a bare address is completed to `https://`, then it must parse as http(s) with a dotted hostname and no `user:password@` part. Because anything without an http(s) scheme is prefixed with `https://`, an accepted value can never be `javascript:`, `data:` or similar.
     - **Email:** `isEmail` was tightened to reject query, markup and quoting characters (`x@y.co?bcc=…` used to pass), so the address is safe after `mailto:`.
     - **Phone:** digits, spaces, `+`, `( )`, `.` and `-` only.
  2. **Photo:** `DraftsService.update` keeps the draft's own `photo` and ignores the client's, as `ProfilesService.update` already did.
  3. **Public view:** `publicContent` drops links, contact values and a photo that fail these checks. This covers content saved before this fix without a data migration.
- **Product behaviour:**
  - The editor already validates with the shared schema before saving, so a bad link now shows a field message instead of being saved.
  - Previously saved invalid values make the next save fail until the owner corrects them.
  - Bare addresses such as `linkedin.com/in/x` are still accepted and saved with `https://`.
- **Files changed:** `packages/shared/src/schema.ts`, `util.ts` (`isEmail`, `isUrl`), `public-view.ts`, `shared.test.ts`; `apps/api/src/drafts/drafts.service.ts`; `apps/api/test/api.test.ts`.
- **Regression tests:**
  - **Shared (4):** `javascript:` in mixed case, with leading whitespace, with an embedded tab or with `//`; `data:`, `vbscript:`, entity-encoded, `file:`, `ftp:`, `mailto:`, `localhost` and over-long values are rejected on social and featured links. Bare addresses are completed. Email and phone injection is rejected. The public view drops unsafe stored values.
  - **API (2):** `PUT /drafts/:id` and `PUT /me/profile` return 400 for a `javascript:` link, a `data:` featured URL and a `?bcc=` email. A client photo is not stored on the draft and does not appear on the public profile.
- **Commands run and results:**
  - Shared **11/11**; `apps/api` **56/56**; `apps/web` `next build` and **24/24**; `pnpm -r typecheck` passes.
  - With the original shared files and draft service (temporary `git show HEAD:` copies, rebuilt, then restored), both API tests **fail**: the link was accepted with 200, and the photo was published.
- **Remaining risk / still open:**
  1. **CSP:** `script-src 'unsafe-inline'` is still in place. Tightening it (nonces, plus `require-trusted-types-for` in report-only first) is a separate change that needs a browser test pass. Tracked as the open part of this finding.
  2. The rendered `href` values have not yet been checked with Playwright end to end. That is the remaining verification item.

### SM-015 — Internal public endpoints reachable through the browser proxy (2026-12-07) — Fixed, Pending Verification

- **Root cause:**
  - The `/api/v1/:path*` rewrite forwarded every API route to anyone, including the internal `/public/*` reads the web server uses: the sitemap (up to 50,000 rows), profile reads and profile metadata.
  - CloudFront does not cache `/api/*`.
- **Change:**
  - `apps/web/lib/browser-api.ts` defines the routes browsers may reach. `proxy.ts`, which already handles every `/api/v1` request for SM-004, returns 404 `not_found` with `no-store` for anything else, before the rewrite.
  - Allowed: `auth`, `drafts`, `me` (every path in `lib/api.ts` plus the data-export link) and `health`.
  - The first segment must match exactly and case-sensitively, so encoded, mixed-case and empty segments are refused.
  - The web server's own reads (sitemap, profile render, privacy check) call the API's internal address directly and are unaffected.
- **Why `health` stays:**
  - The ALB web target group's health check (`edge.tf:57`) and the deploy smoke test (`deploy.yml:72`) both use `/api/v1/health`.
  - Blocking it now would mark every web task unhealthy.
  - Remove it from the list together with SM-012, which needs a Terraform change and approval.
  - Since SM-039 it is bounded to 2 s per dependency.
- **Files changed:** `apps/web/lib/browser-api.ts` (new), `apps/web/proxy.ts`; tests `apps/web/test/browser-api.test.ts` (new) and `apps/web/test/client-ip-proxy.test.ts`. The SM-004 probes moved from `/api/v1/probe-*` to `/api/v1/me/probe-*`, because made-up first segments are now refused.
- **Migration and infrastructure:** none.
- **API contract:** browsers lose `/api/v1/public/*`, which the app never called.
- **Regression tests:**
  - **Unit (2):** allowlist decisions for normal, mixed-case, encoded, empty and look-alike segments.
  - **Standalone production build with a mock API (2):**
    - 12 spellings of `/public/*` and unknown routes return 404 `no-store`, and none reaches the API. These include `/API/v1`, `/Public`, `%70ublic`, `../`, `%2e%2e` and `//`; Next first redirects `//` with a 308, then refuses the normalised path.
    - `auth`, `drafts`, `me`, `me/export` and `health` still reach the API.
- **Commands run and results:**
  - `apps/web` `next build` plus `vitest run`: **28/28**.
  - With the original `proxy.ts` (temporary `git show HEAD:` copy, rebuilt, then restored and rebuilt), the e2e test **fails**: `/api/v1/public/sitemap` returned 200.
  - **Live local stack:**
    - `/api/v1/public/sitemap` returns 404; `/api/v1/health` 200; `/api/v1/me` 401 when signed out.
    - `/sitemap.xml` 200, and it listed a profile about 2 s after it was switched to `indexed`, through the purge outbox.
- **Remaining risk:**
  1. `/api/v1/health` is still public until SM-012.
  2. The sitemap query is still unpaginated, but it now runs only for the web server, at most once an hour plus purges. Revisit with SM-037.
  3. Confirm on staging that CloudFront forwards these paths as tested (AWS checklist #28).

### SM-018 — Turnstile fails open and is incomplete (2026-12-07) — Verified Fixed (locally)

- **Root cause:**
  - `TurnstileService.check` swallowed every non-HTTP error, so a Cloudflare 5xx page, an unreadable answer or a network failure passed the check.
  - It ignored the `hostname` and `action` in Cloudflare's answer.
- **Change:**
  1. **Fail closed:** if siteverify can't be reached, returns a non-2xx status, or returns no boolean `success`, the request gets **503 `bot_check_unavailable`**, and `turnstile.unavailable` is logged with `policy: closed`.
  2. **Incident switch:** `TURNSTILE_FAIL_OPEN=true` (new, default `false`) admits requests instead. Rate limits and the AI budget still apply then.
  3. **Hostname:** must equal the `APP_ORIGIN` host.
  4. **Action:** the widget now sets `action`: `otp` on the sign-in form and `draft` on the create flow. The API requires the action that matches the endpoint, so a token solved for one form is refused on the other.
  5. **Coverage:** `otp/request` and anonymous `POST /drafts` (SM-005).
- **Product behaviour:**
  - During a Cloudflare outage, sign-in codes and anonymous drafts are refused with a "try again in a minute" message, unless operations set the switch.
  - Signed-in users are unaffected.
  - Terraform does not set the variable, so production fails closed by default.
- **Files changed:** `apps/api/src/auth/turnstile.service.ts`, `auth/auth.controller.ts`, `drafts/drafts.controller.ts`, `config.ts`; `apps/web/components/Turnstile.tsx` (`action` prop), `components/AuthForm.tsx`, `app/create/create-flow.tsx`; `.env.example`, `README.md`; `apps/api/test/drafts-turnstile.test.ts` (stub returns hostname and action; 4 new tests).
- **Regression tests:**
  - A token solved on another hostname is refused.
  - A `draft` token is refused on `otp/request`, and an `otp` token on drafts; the matching token passes.
  - A Cloudflare HTML 500, an unreadable JSON answer or a network error gives 503 `bot_check_unavailable` on both endpoints.
  - With `TURNSTILE_FAIL_OPEN=true`, an outage admits the request, but forged or wrong-action tokens are still refused while Cloudflare answers.
- **Commands run and results:**
  - `apps/api` `vitest run`: **60/60**. `pnpm -r typecheck`: pass.
  - With the original service (temporary `git show HEAD:` copy, restored), all **4 new tests fail**.
- **Remaining risk / staging (AWS checklist #27):**
  - Confirm that the real widget sends `action` and that siteverify returns the production hostname.
  - If staging uses Cloudflare's test keys, their answers carry a fixed test hostname and will be refused. Use a real site key for staging, with the staging domain added.

### SM-019 — Session lifetime and cookie prefix (2026-12-07) — Fixed, Pending Verification (partial)

- **Root cause:**
  - `SessionService.resolve` extended `expires_at` by 30 days on every hourly touch with no ceiling, so a token in use (stolen or not) never expired.
  - The browser cookie was fixed at 30 days and never refreshed, so the server's sliding expiry only ever benefited a replayed token.
  - The cookie had no `__Host-` prefix, so a sibling subdomain could plant one.
- **Change:**
  1. **Absolute lifetime:** a session is refused 90 days (`SESSION_MAX_DAYS`) after `created_at`, however recently it was used. Renewal sets `expires_at` to the earlier of now + 30 days and `created_at` + 90 days.
  2. **Cookie name:** with `COOKIE_SECURE=true` (production) the session cookie is `__Host-sm_session`. It is Secure, `Path=/`, with no Domain, and still `HttpOnly` and `SameSite=Lax`. Locally over http it stays `sm_session`, because browsers reject `__Host-` without HTTPS.
  3. **Migration:** a valid `sm_session` cookie is still accepted. The same request re-issues it as `__Host-sm_session`, limited to the session's remaining server-side lifetime, and clears the old name. Sign-out clears both names.
- **Not done (needs a product decision):** re-authentication (a fresh email code) before data export and account deletion. It adds a step to those flows.
- **Files changed:** `apps/api/src/common/cookies.ts`, `auth/session.service.ts`, `auth/session.guard.ts`; `apps/api/test/api.test.ts` (3 tests; the test `Browser` can now carry its own client IP).
- **Migration and infrastructure:** none; `sessions.created_at` already exists.
- **Rollout and rollback:**
  - Rolling out signs nobody out.
  - Rolling **back** to a version without this change signs out anyone whose cookie was already swapped, because the old code reads only `sm_session`. They sign in again with an email code.
  - Sessions already older than 90 days end at the next request after deploy.
- **Regression tests:**
  - A session created 91 days ago, used a minute ago and not yet expired gets 401.
  - A renewal at day 80 caps `expires_at` at day 90.
  - With secure cookies:
    - sign-in sets `__Host-sm_session` (Secure, HttpOnly, `Path=/`, no Domain) and no `sm_session`;
    - an old `sm_session` cookie gets 200, is re-issued under the new name with at most 30 days' max-age, and the old name is cleared;
    - after sign-out the token is refused.
- **Commands run and results:**
  - `apps/api` `vitest run`: **63/63**.
  - With the original three files (temporary `git show HEAD:` copies, restored), all **3 tests fail**: the old session was accepted, renewal ran to day 110, and there was no prefixed cookie.
- **Remaining risk:**
  - Re-authentication for sensitive actions is still open.
  - Confirm on staging that browsers receive `__Host-sm_session` through CloudFront and that sessions survive a deploy (AWS checklist #29).

### SM-027 — AI gateway hardening (2026-12-07) — Fixed, Pending Verification

- **Root cause:**
  - The tool schema closed only the top-level object.
  - User text was placed inside `<story>`/`<request>` tags unescaped, so a story containing `</story>` could end its own block and add text that looked like instructions.
- **Change** (`packages/shared/src/prompt.ts`, `PROMPT_VERSION` raised to `draft-v4` so drafts record the new prompt):
  1. **Schema:** `DRAFT_JSON_SCHEMA` is built from small helpers. Every object, nested ones included, has `additionalProperties: false`. Strings carry `maxLength` and arrays `maxItems`, matching the shared Zod limits. `yearsExp` is bounded to 0–60, and social keys come from `SOCIAL_KEYS`.
  2. **Delimiters:** `neutraliseTags` rewrites any `<story…>`, `</story>`, `<request…>` or `</request>` in user text (any case, spacing or attributes) with look-alike brackets `‹ ›`. It is applied to the story, the refine request and the current-profile JSON. Other text is unchanged, for example `<3`, `a<b` and `<storytelling>`.
  3. **Unchanged, now covered by tests:** every model answer goes through `sanitizeDraft`, which drops unknown keys, wrong types, unsafe links (with the SM-008 validators) and a model-supplied photo.
  4. **Cost per job:** input and output tokens were already stored on each draft and logged on `draft.ready`, so cost is computable from them. I did not hard-code provider prices I can't verify.
- **Files changed:** `packages/shared/src/prompt.ts`, `shared.test.ts`; `apps/api/test/ai-gateway.test.ts`.
- **Migration and infrastructure:** none.
- **Regression tests:**
  - **Shared (3):**
    - an attack story and an attack refine request leave exactly one opening and one closing tag of each kind;
    - ordinary text is untouched;
    - a walk over the whole schema finds every object closed and every free string length-limited.
  - **Gateway with a mocked model (3):**
    - the model receives the attack text inside its block, with the strict schema;
    - a hostile tool answer becomes a schema-valid profile without the extra keys, the `javascript:`/`data:` links, the `?bcc=` email or the photo; the payload included extra keys (`isAdmin`, `mode`, `userId`), nested extra keys, wrong types and over-long items;
    - a non-object tool answer is rejected, so the job retries or fails instead of saving junk.
- **Commands run and results:**
  - Shared **14/14**; `apps/api` **66/66**; `pnpm -r typecheck` passes.
  - With the original `prompt.ts` (temporary `git show HEAD:` copy, rebuilt, then restored), the 2 shared prompt tests and the gateway injection test **fail**. The output test passes on both, as the audit expected.
- **Remaining risk:**
  - No real model call was made: there is no API key here.
  - One staging draft should confirm that the provider accepts the stricter schema (`maxLength`/`maxItems` hints) and that output quality is unchanged (AWS checklist #30).
  - Prompt injection can still steer the wording of the user's own profile, by design. It cannot escape the schema or the sanitiser.

### SM-029 — Destructive test reset without a guard (2026-12-07) — Verified Fixed (locally)

- **Root cause:** six API test files run `drop schema public cascade` and/or `flushdb` against `TEST_DATABASE_URL` and `TEST_REDIS_URL`, and nothing checked what those pointed at.
- **Change:**
  - `apps/api/test/test-env-guard.ts`, run before every test file through `setupFiles` in `apps/api/vitest.config.ts`, throws unless:
    - the test database is `postgres://` and its name ends in `_test`;
    - the test Redis uses a numbered database other than 0;
    - both hosts are `localhost`, `127.0.0.1`, `::1`, or the CI/compose service names `postgres` and `redis`. Another host must be named explicitly in `TEST_ALLOWED_HOSTS`.
  - The guard checks the same defaults the test files fall back to.
  - Error messages show the host, database name and index, never credentials.
  - CI already matches: `superme_test` on localhost, Redis falling back to database 15.
- **Files changed:** `apps/api/vitest.config.ts`; new `apps/api/test/test-env-guard.ts`, `setup-guard.ts`, `test-env-guard.test.ts`.
- **Regression tests (3):**
  - local, CI-service and default targets pass;
  - a non-`_test` name, an RDS host, an ElastiCache host, Redis database 0, no Redis database and a non-postgres URL are each refused;
  - an extra host passes only when listed, and the password never appears in the message.
- **Commands run and results:**
  - `apps/api` `vitest run`: **69/69** (8 files).
  - Run against the local **dev** database (`.../superme`): the suite stopped at setup with "test database name must end in `_test`", and the dev data was untouched.
- **Remaining risk:** web tests use only mock servers and reset nothing, so they need no guard. The guard can't recognise a production database that someone named `*_test` on localhost.

### SM-030 — Story text kept in `localStorage` after sign-out (2026-12-07) — Verified Fixed (locally)

- **Root cause:** the create flow saves the story and draft state under `sm.create.v1`. Publishing and account deletion cleared it, but neither sign-out action did.
- **Change:**
  - New `apps/web/lib/create-store.ts` (`CREATE_FLOW_KEY`, `clearCreateFlow()`), now also the single source of the key for `create-flow.tsx`.
  - "Sign out" (`Header.tsx`) and "Sign out everywhere" (`dashboard/page.tsx`) call it.
- **Not done:** a "discard draft" button in the create flow, which is a small UI addition. It can come with the next product change.
- **Files changed:** `apps/web/lib/create-store.ts` (new), `app/create/create-flow.tsx`, `components/Header.tsx`, `app/dashboard/page.tsx`, `e2e/flow.spec.ts`.
- **Regression test:** in the Playwright flow, an unfinished story is left in `localStorage` before signing out; after sign-out the key is gone.
- **Commands run and results:**
  - `next build` and web `vitest run`: **28/28**.
  - **First full Playwright run on this machine:** installed Chrome through `PW_CHROMIUM_PATH`, against the local production build, API and worker (seeded example profile). **4/4 passed**, desktop and mobile. It covers the whole flow on all fixes so far, including the SM-010 consent step, SM-008 validation in the editor and SM-015's proxy limits.
  - With the original `Header.tsx` (temporary `git show HEAD:` copy, rebuilt, then restored and rebuilt): the new assertion **fails**, because the story was still there.
- **Remaining risk:** a browser that closes without signing out keeps the story, as before. That is the owner's own device and data.

### SM-025 — Database integrity gaps (2026-12-07) — Verified Fixed (locally)

- **Root cause:**
  - `profiles.published_version_id` had no foreign key.
  - `profile_versions` was immutable by convention only.
  - The first publish checked `handles` and then inserted into `profiles` and `handles` without conflict handling, so a concurrent first publish by the same user, or another user drawing the same handle, failed with a unique violation (500). Since only `handles` was checked, a handle present only in `profiles` could also collide.
  - `publishFromDraft` ignored `drafts.expires_at`.
- **Change:**
  1. **Migration `packages/db/migrations/0002_integrity.sql`**, generated by drizzle-kit from the schema change plus a hand-written trigger. `0000` and `0001` are untouched.
     - **Foreign key:** `profiles.published_version_id → profile_versions.id` (`NO ACTION`). Deleting a profile still cascades to its versions.
     - **Trigger:** `profile_versions_no_update`, `BEFORE UPDATE`, raises SQLSTATE `23001`. `DELETE` stays allowed, for cascades and future retention (SM-037).
  2. **`ProfilesService.createProfile`** replaces `allocateHandle`. Each attempt runs in a savepoint: insert the profile with `ON CONFLICT DO NOTHING`, then the handle the same way.
     - If the handle is taken, the savepoint is undone and another handle is drawn, up to 8 tries, then 503 `handle_alloc` as before.
     - If the user's profile already exists (a concurrent first publish), the existing profile is updated instead.
  3. **Expiry:** `publishFromDraft` only finds drafts whose `expires_at` is in the future. Otherwise 404, the same as a missing draft.
- **Files changed:** `packages/db/src/schema.ts`, `migrations/0002_integrity.sql`, `meta/0002_snapshot.json`, `meta/_journal.json`; `apps/api/src/profiles/profiles.service.ts`; `apps/api/test/api.test.ts` (4 tests).
- **Migration impact and rollout:**
  - **Additive.** Adding the foreign key validates existing rows. Run this read-only pre-check on staging and production first; it must return 0: `select count(*) from profiles p where published_version_id is not null and not exists (select 1 from profile_versions v where v.id = p.published_version_id)`. It was 0 on the local dev database, whose 8 profiles migrated cleanly.
  - `deploy.yml` runs migrations before the services roll out.
  - **The old code is compatible:** it inserts a version before pointing the profile at it and never updates versions.
  - **Rollback:** the previous version runs unchanged against the migrated schema. If the database objects ever must go, `DROP TRIGGER profile_versions_no_update ON profile_versions; DROP FUNCTION profile_versions_immutable(); ALTER TABLE profiles DROP CONSTRAINT profiles_published_version_id_profile_versions_id_fk;` removes them without touching data. That needs approval.
- **Regression tests:**
  - Two simultaneous first publishes by one user give 200 or 409, never 500, with exactly one profile and one handle.
  - Two users forced to draw the same handle at the same moment both get 200 with different handles.
  - `UPDATE` of a version raises `23001` and the row is unchanged. Pointing a profile at a missing version raises `23503`. Account deletion still works.
  - An expired draft gives 404 on publish.
- **Commands run and results:**
  - `apps/api` `vitest run`: **73/73** (8 files).
  - With the original service, schema and migrations (no `0002`; temporary `git show HEAD:` copies, restored), all **4 tests fail**: two real 500s, an updatable version row, and an expired draft that published.
  - Dev database migrated. Playwright **4/4** against the migrated stack, with no API errors logged.
- **Remaining risk:** `profiles.handle` and `handles` still overlap. They are kept consistent in one transaction, but no constraint links them. A composite constraint would need a data review first.

### SM-042 — Audit trail covers only 4 kinds of action (2026-12-07) — Verified Fixed (locally)

- **Root cause:** only sign-up/sign-in, publish, mode and delete were audited, all best effort after the change had committed.
- **Change:**
  1. **`AuditService.recordIn(tx, …)`** writes inside the caller's transaction: no audit row, no change. `record(…)` stays best effort.
  2. **New events:**
     - `profile.update`: changed field **names** only, compared key-order-independently because Postgres `jsonb` reorders keys;
     - `profile.cover`;
     - `user.export`, written before the export is read, so no audit means no export;
     - `session.revoke` and `session.revoke_all` (with the number of sessions ended);
     - `otp.lockout`: once, on the try that uses up the last attempt. The address is identified by a keyed hash (`email:` plus 24 hex digits of an HMAC), never stored.
  3. **Moved into their transactions:** `profile.publish`, `profile.mode`, `user.delete`, plus the new `profile.update`, `profile.cover` and session events. Sign-in and sign-up stay best effort.
- **Product behaviour:** if the audit table can't be written, edits, mode changes, publishing, deletion, export and sign-out now fail instead of going through unrecorded. With a healthy database this changes nothing.
- **Files changed:** `apps/api/src/infra/audit.service.ts`, `profiles/profiles.service.ts`, `profiles/profiles.controller.ts`, `auth/session.service.ts`, `auth/auth.controller.ts`, `auth/otp.service.ts`; `apps/api/test/api.test.ts` (3 tests).
- **Migration and infrastructure:** none; `audit_log` already exists.
- **Regression tests:**
  - **One user's full journey:** publish, edit (headline plus visibility), mode, cover, export, sign-out-everywhere from a second browser and sign-out from a third. Each leaves exactly one row:
    - `profile.update` records `{ fields: ['headline', 'visibility'] }`;
    - `session.revoke_all` records `{ sessions: 2 }`;
    - no row contains the headline text, the email address or story words.
  - Six wrong tries record exactly one `otp.lockout` whose subject is a hash, not the address.
  - With a test-only `CHECK` constraint blocking `profile.mode` audit rows, the mode change returns 500 and the profile's mode is unchanged (rolled back).
- **Commands run and results:**
  - `apps/api` `vitest run`: **76/76**.
  - With the original six files (temporary `git show HEAD:` copies, restored), all **3 tests fail**.
- **Remaining risk:** `audit_log` has no retention or size bound yet. That needs the retention decision in SM-033 and the batched cleanup in SM-037.

### SM-031 — Observability plumbing: correlation IDs (2026-12-07) — Verified Fixed (locally)

- **Root cause:** nothing tied a browser request to the API's log lines or to the worker jobs it queued. Fastify's request id stayed inside one process and was not returned.
- **Change:**
  1. **Web tier (`apps/web/proxy.ts`):** every proxied `/api/v1/*` request gets a fresh `x-request-id` (`crypto.randomUUID()`), overwriting anything the browser sent, so clients cannot plant ids in the logs.
  2. **API (`common/request-context.ts`, `app.ts`):**
     - Fastify's `genReqId` uses the incoming id only if it matches `^[A-Za-z0-9-]{8,64}$`, otherwise a new UUID. Fastify's own log lines therefore carry it as `reqId`.
     - Every response, including errors, returns `x-request-id`, so a user-reported failure can be found in the logs.
     - An `AsyncLocalStorage` holds the id for the request; the error filter's warning and error lines start with `[req <id>]`.
  3. **Queues (`infra/queues.ts`):** jobs added during a request get `rid` in their data (drafts, email, revalidate). Jobs added outside a request (schedulers) are not stamped. `rid` is optional on every job type, so jobs queued by the previous version still run.
  4. **Worker:** `job.failed`, `draft.ready`, `draft.fallback` and the console email line include `rid`.
- **Not done:** Sentry stays optional and is not added as a dependency. If it is wanted, add `@sentry/node` with `sendDefaultPii: false` and a `beforeSend` scrubber (a product and cost decision).
- **Files changed:** `apps/api/src/common/request-context.ts` (new), `app.ts`, `infra/queues.ts`, `jobs/drafts.ts`, `jobs/email.ts`, `worker.ts`; `apps/web/proxy.ts`; tests in `apps/api/test/api.test.ts` (2) and `apps/web/test/client-ip-proxy.test.ts` (1).
- **Migration and infrastructure:** none. CloudWatch log queries can now filter on `reqId`/`rid` (feeds the alarms in SM-014).
- **Regression tests:**
  - Responses (including a 404) carry an id; a well-formed incoming id is kept; short, oversized, HTML and spaced values are replaced.
  - A draft created with `x-request-id: corr-draft-0001` queues a job whose `data.rid` is that id; a job added outside a request has no `rid`.
  - Through the built web server: the API receives a UUID minted by the web tier, not the planted `x-request-id`, and two requests get different ids.
- **Commands run and results:**
  - `apps/api` `tsc --noEmit` clean; `vitest run`: **78/78**.
  - `apps/web` `tsc --noEmit` clean; `next build`; `vitest run`: **29/29**.
  - With the original `app.ts`, `queues.ts` and `proxy.ts` (temporary `git show HEAD:` copies, web rebuilt, then restored and rebuilt), all **3 new tests fail**.
- **Remaining risk:** logs are plain `console` JSON plus Nest text lines, not one structured format; a log-format pass belongs with SM-014.

### SM-028 (part 1) — Secret scanning in CI (2026-12-07) — In Progress

- **Root cause:** CI ran build and tests only; nothing stopped a committed secret.
- **Change:** a new `secrets` job in `.github/workflows/ci.yml`, running next to `test` on every pull request and push to `main`:
  - checks out the **full** history (`fetch-depth: 0`), so a secret added in one commit and deleted in a later one is still caught;
  - downloads the gitleaks 8.30.1 Linux CLI and checks it against a SHA-256 written into the workflow, not one fetched from the same place. No third-party action is used (the gitleaks GitHub Action needs a licence key for organisation accounts);
  - runs `gitleaks git . --redact`: any finding exits 1 and fails the job; secret values are hidden in the log;
  - on failure, uploads the redacted JSON report as an artifact;
  - the job has `permissions: contents: read` only.
- **Not changed:** the `test` job and `deploy.yml`. Making `secrets` a required check is a branch-protection setting in GitHub, outside the repo.
- **Files changed:** `.github/workflows/ci.yml`.
- **Migration and infrastructure:** none. Needs outbound HTTPS to `github.com` from the runner, as `actions/checkout` already does.
- **Verification (local; the workflow itself has not run on GitHub yet):**
  - Both workflow files parse as YAML; `ci.yml` has jobs `secrets` and `test`.
  - The install step, run as written in Git Bash: the downloaded tarball matches the pinned checksum (`OK`); a wrong checksum exits 1.
  - Planted-secret test, in a throwaway repo in the scratchpad: a randomly generated GitHub-token-shaped value committed and then deleted is found (`github-pat`), gitleaks exits **1**, and the report holds the value only as `REDACTED`. The same repo before that commit exits **0**.
  - This repository, with the exact command the job runs: **no leaks**, exit **0**.
- **Remaining for SM-028:** ESLint (no linter is configured yet), `pnpm audit --prod` gate (done in part 2), `terraform fmt -check`/`validate`, tfsec or checkov, Trivy on built images. Each is a separate workflow change for approval. First run on GitHub: confirm the `secrets` job passes, then mark it required in branch protection.

### SM-028 (part 2) — Dependency-audit gate in CI (2026-12-07) — In Progress

- **Root cause:** CI never checked dependencies against known advisories.
- **Change:** a new `audit` job in `.github/workflows/ci.yml`, alongside `secrets` and `test`:
  - `pnpm audit --prod --audit-level high` fails the build on a high or critical advisory in a **production** dependency, as the SM-028 remediation specifies. It reads `pnpm-lock.yaml`; no install is needed.
  - `pnpm audit || true` then prints the full report, dev dependencies included, for information only.
  - pnpm comes from `packageManager` (`pnpm@10.28.0`), Node from `.nvmrc`; the job has `permissions: contents: read`.
- **Deliberately not gated:** dev-only advisories and moderate or low ones. Today's only advisory is moderate and dev-only (esbuild via drizzle-kit), so the gate starts green. Gating dev dependencies too (they run in CI and in the Docker build stage) is a stricter option for a later decision.
- **Files changed:** `.github/workflows/ci.yml`.
- **Migration and infrastructure:** none. The audit queries the npm registry, so a registry outage fails the job; re-running it is the remedy.
- **Verification (local; the workflow itself has not run on GitHub yet):**
  - `ci.yml` parses as YAML; jobs `secrets`, `audit`, `test`.
  - This repository, the gate command: **exit 0**. `--audit-level moderate` on the full tree exits 1 on the esbuild advisory, confirming the report is live.
  - Throwaway projects in the scratchpad, lockfile only, pinned to pnpm 10.28.0:
    - `lodash@4.17.15` as a **production** dependency: 3 high and 2 moderate advisories, gate **exit 1**;
    - the same as a **dev** dependency: gate **exit 0**;
    - the information step exits 0 in both cases.
  - A first attempt at this check was invalid: without `packageManager`, corepack picked a pnpm version that failed to start, and both cases "failed" for that reason. Repeated with the version pinned (results above).
- **Remaining for SM-028:** ESLint, `terraform fmt -check`/`validate`, tfsec or checkov, Trivy. After the first GitHub run, mark `audit` as a required check in branch protection.

### SM-009 — Account email auto-published on the public profile (2026-12-07) — Verified Fixed (locally)

- **Owner decision (2026-12-07):** opt-in, hidden by default.
- **Root cause:** `publishFromDraft` filled an empty contact email with the verified sign-in email, and `visibility.email` defaults to shown, so the sign-in address became public without the user choosing it.
- **Change:**
  - `POST /me/profile/publish` takes an optional `showAccountEmail` (default `false`). The controller passes the sign-in email to `publishFromDraft` only when it is `true`.
  - `publishFromDraft`'s `contactEmail` defaults to `''`; it still only fills an **empty** email, so an address the user wrote is never replaced.
  - Publish step (`create-flow.tsx`): when the draft has no email, an unticked checkbox, "Show my sign-in email (…) on my profile so people can contact me". The preview shows the email only when ticked.
- **Compatibility:** existing published profiles are unchanged. A client that does not send the field (the previous web build during a rollout) now publishes without the sign-in email, which is the safe direction. API contract: one new optional field.
- **Files changed:** `apps/api/src/profiles/profiles.controller.ts`, `profiles.service.ts`; `apps/web/app/create/create-flow.tsx`; `apps/api/test/api.test.ts` (3 tests).
- **Migration and infrastructure:** none.
- **Regression tests:**
  - A draft with no email, published without the field or with `false`: stored and public contact email are empty.
  - With `showAccountEmail: true`: the sign-in email is stored and shown.
  - A draft with its own email, published with `true`: its own email is kept.
- **Commands run and results:** `apps/api` and `apps/web` `tsc --noEmit` clean; the 3 tests pass. With the original controller and service (temporary `git show HEAD:` copies, restored), the first test **fails** (the sign-in email was published); the other two describe unchanged behaviour and pass on both.
- **Remaining risk:** none known for new publishes. Profiles published before this change may already show the sign-in email; users can hide it in the editor. Notifying them is a product choice.

### SM-011 (part 1) — Guessable "Public link" handles: secure 8-character suffix (2026-12-07) — In Progress

- **Owner decision (2026-12-07):** longer random suffix for new handles; existing links keep working.
- **Root cause:** `autoHandle` used 4 base-36 characters from `Math.random` (about 1.7 million options per name), so someone who knows a person's name could find their unlisted profile by trying suffixes.
- **Change (`packages/shared/src/handle.ts`):**
  - 8 characters from a 32-symbol alphabet without i, l, o, u: about 1.1 trillion options per name.
  - Bytes from Web Crypto `getRandomValues` (Node 22 and browsers), one symbol per byte from its low 5 bits, which is unbiased because 256 is a multiple of 32.
  - The name part is shortened to 21 characters so handles stay within the 30-character limit.
- **Compatibility:** only new handles change. Existing handles, redirects and links are untouched; the handle format check already accepted these handles. UI and README examples now show 8 characters.
- **Files changed:** `packages/shared/src/handle.ts`, `shared.test.ts`; `apps/web/app/create/create-flow.tsx`, `app/page.tsx` (examples); `apps/web/e2e/flow.spec.ts` and `apps/api/test/api.test.ts` (expected handle pattern); `README.md`.
- **Migration and infrastructure:** none for this part.
- **Regression test (shared):** a long name stays within 30 characters and valid; 2,000 handles all have 8-symbol suffixes from the alphabet, none repeat, and all 32 symbols occur; `Math.random` is never called; fixed bytes map to the expected symbols.
- **Commands run and results:**
  - `packages/shared` `vitest run`: **15/15**. With the original `handle.ts` (temporary `git show HEAD:` copy, restored) the new test **fails**.
  - `apps/api` `tsc --noEmit` clean, `vitest run`: **81/81** (the flow test now expects an 8-character suffix).
  - `apps/web` `tsc --noEmit` clean, `next build`, `vitest run`: **29/29**; Playwright **4/4** against the local stack.
- **Remaining (part 2, Terraform):** a WAF rate rule on profile lookups, so guessing is also slowed at the edge. Older handles keep their 4-character suffix; owners who want a stronger link can republish from a new story. Whether to offer a "new link" button is a product choice.

### SM-022 — Victim sign-in lockout (2026-12-07) — Accepted Risk

- **Owner decision (2026-12-07):** keep CLAUDE.md §6.1 ("issuing a new OTP invalidates the previous one"). The audit's suggested fix, keeping several codes valid at once, contradicts that rule and is not implemented.
- **Risk accepted:** someone who knows a user's email can request codes for it, which cancels the user's current code; after 5 requests in an hour the user cannot get a new code until the hour passes.
- **Mitigations in place (all verified locally under their own findings):**
  - every code request passes the Turnstile bot check, which now fails closed and checks hostname and action (SM-005, SM-018);
  - per-IP limit of 20 code requests per hour, keyed on the real client address the web tier forwards, not a spoofable header (SM-004);
  - 30-second resend cooldown and 5 codes per email per hour (`LIMITS`, `packages/shared/src/constants.ts`);
  - each code is single-use and limited to 5 wrong tries (SM-003, SM-020); lockouts are audited (SM-042).
- **Residual exposure:** a targeted attacker who solves the bot check from several addresses can block one user's sign-in for up to an hour at a time. No data is exposed and existing sessions are unaffected.
- **Revisit if:** support reports of lockouts appear, or the audit log shows repeated `otp.lockout` rows or code requests for the same address from many IPs. The fallback then is a requester-aware per-email cap, which does not conflict with §6.1.
- **Files changed:** this tracker and `SECURITY_FINDINGS.md` only. No code change, so no regression test.

### SM-026 — Draft lifecycle (2026-12-07) — Verified Fixed (locally)

- **Owner decision (2026-12-07):** a draft owned by an account is kept 30 days; anonymous drafts stay at 7.
- **Root cause:**
  - the 7-day expiry set at creation was never extended when a signed-in user took over the draft;
  - claiming did not check expiry;
  - hourly cleanup was one unbounded `DELETE` that waited on any row a sign-in was claiming;
  - nothing recovered a draft whose job was lost (Redis failover, or a worker killed twice so BullMQ fails the job without running the fallback);
  - a re-delivered job redid its work: generate overwrote the person's edits, refine applied its instruction twice.
- **Change:**
  1. **Expiry:** `LIMITS.ownedDraftTtlDays = 30`. Claiming at sign-in sets `expires_at` to 30 days from then, and only claims drafts that have not expired (`auth.service.ts`). Drafts started while signed in get 30 days (`drafts.service.ts`).
  2. **Cleanup (`jobs/maintenance.ts`, `deleteExpired`):** batches of 500 (`FOR UPDATE SKIP LOCKED`, oldest first), at most 100 batches per run, for drafts and sessions. A row locked by a claim is skipped and picked up next run.
  3. **Sweeper (`jobs/drafts.ts`, `sweepStuckDrafts`):** every 5 minutes (new `draft-sweep` scheduler on the maintenance queue). Drafts in `queued` or `generating` for over 15 minutes get the fallback: a refine keeps its content with the usual "couldn't apply" message; a first draft gets the rule-based version. The write happens only if the row is unchanged since it was read (compared at millisecond precision, because Postgres keeps microseconds), so a job finishing at the same moment is never overwritten. At most 100 per run.
  4. **Duplicate jobs:** `generate` jobs get `jobId: generate-<draft>`; `refine` jobs get `jobId: refine-<draft>-<queued ms>` and carry `queuedAt`. `runDraft` returns `duplicate` without calling the model when a generate finds the draft already ready, or a refine finds it became ready after `queuedAt`. A retry after a failed attempt still runs, because the failure puts the draft back to `queued`.
- **Compatibility:** no migration. Jobs queued by the previous version carry no `queuedAt`; such refine jobs run as before. Anonymous-draft behaviour is unchanged apart from the expiry check on claim.
- **Files changed:** `packages/shared/src/constants.ts`; `apps/api/src/auth/auth.service.ts`, `drafts/drafts.service.ts`, `infra/queues.ts`, `jobs/drafts.ts`, `jobs/maintenance.ts` (new), `worker.ts`; `apps/api/test/api.test.ts` (6 tests).
- **Regression tests:**
  - Claim sets about 30 days (was 7); a draft started while signed in gets 30 days.
  - A draft past its expiry is not claimed at sign-in.
  - After the person edits a ready draft, a repeated generate job returns `duplicate` and the edit survives.
  - A refine job run twice calls the model once; a failed first attempt is followed by a retry that runs.
  - Sweeper: a draft queued since creation (microsecond timestamp kept on purpose) and a stuck refine are rescued as described; a recent queued draft is left alone.
  - Cleanup: 1,203 expired drafts deleted in batches of 500; a live draft kept; an expired draft locked by another transaction skipped, then deleted on the next run.
- **Commands run and results:**
  - `apps/api` `tsc --noEmit` clean; `vitest run`: **87/87**.
  - With the original `drafts.service.ts`, `auth.service.ts` and `jobs/drafts.ts` (temporary `git show HEAD:` copies, restored), **5 of the 6 tests fail**. The cleanup test passes either way because it calls the new `deleteExpired`. The original cleanup ran inline in `worker.ts`. To show its problem: with one expired draft locked by an open transaction, the original statement (`delete from drafts where expires_at < now()`) waited on that row until a 2-second `lock_timeout` stopped it. The new statement skipped it at once.
- **Remaining risk:** a refine re-delivered after the person has already queued a newer refine is not detected (both see the draft `queued`); this needs a crash between the database write and job completion plus a second refine in that window. Logged as `draft.duplicate` and `draft.swept` lines for monitoring (SM-014).

### SM-012 — Web health check depended on the API, database and Redis (2026-12-07) — Fixed, Pending Verification

- **Root cause:** the web target group's health check was `/api/v1/health`, which Next.js forwards to the API's readiness check (`select 1` and Redis `PING`). Any data-tier blip failed every web target and ECS replaced them all, including tasks that could have kept serving cached profiles.
- **Change:**
  - New route `apps/web/app/api/healthz/route.ts`: `GET` and `HEAD` answer 200 `{ ok: true }` with `cache-control: no-store`, from the web process alone.
  - `infra/terraform/edge.tf`: the web target group's `health_check.path` is `/api/healthz`.
  - `infra/terraform/ecs.tf`: `health_check_grace_period_seconds = 60` on the web service.
  - `/api/v1/health` stays for the deploy smoke test (`deploy.yml`) as a deep readiness check; the browser allowlist comment is updated.
- **Files changed:** `apps/web/app/api/healthz/route.ts` (new), `apps/web/test/healthz.test.ts` (new), `apps/web/lib/browser-api.ts` (comment), `infra/terraform/edge.tf`, `infra/terraform/ecs.tf`.
- **Infrastructure impact:** in-place updates to the target group and the web service; `terraform plan` should show only these two attributes. **Not applied.** Deploy order: the web image with the new route must be live before the health-check path changes, or every target fails its check. Apply the Terraform after the image deploy.
- **Regression tests:** with nothing listening at the API address, `/api/healthz` answers 200 (`GET` and `HEAD`) with `no-store`; `/api/v1/health` answers 5xx in the same outage.
- **Commands run and results:**
  - Terraform 1.17.3 (checksum-verified install), on a copy of `infra/terraform` in the scratchpad so no lock file or `.terraform` folder enters the repo: `init -backend=false`, `validate` → valid; `fmt -check` → clean. No state, credentials or AWS calls.
  - `apps/web` `tsc --noEmit` clean; `next build` lists `ƒ /api/healthz`.
  - `vitest run`: the first full run after the build had 1 failure, "the share image of a private profile is not served", which timed out at 30 s. That file then passed alone (10/10), and two further full runs passed **31/31** each. This is recorded as a timing issue on the first run after a build, not caused by this change, which adds a route only.
  - With the route removed and the web app rebuilt, the liveness test **fails**; restored and rebuilt, both tests pass.
- **Remaining:** staging check (AWS checklist #31).

### SM-013 — No ECS health checks for the API and worker (2026-12-07) — Fixed, Pending Verification

- **Root cause:** neither container definition had a `healthCheck`, ECS ignores the Dockerfile `HEALTHCHECK`, and the worker has no HTTP port to probe. A hung API task or a worker with a dead Redis connection kept running unnoticed, which would silently stop sign-in emails and privacy purges.
- **Change:**
  - **Worker heartbeat (`apps/api/src/jobs/heartbeat.ts`):** every 15 s the worker writes the time to `/tmp/superme-worker-heartbeat` (overridable with `WORKER_HEARTBEAT_FILE`), but only when Redis answers `PING` and every BullMQ consumer is running, within 5 s. A hung check or a hung event loop writes nothing. A failed write is logged once and never crashes the worker. Shutdown removes the file.
  - **Check script (`apps/api/src/healthcheck-worker.ts`, built to `dist/healthcheck-worker.js`):** exit 0 if the heartbeat is at most 60 s old, else 1. Reads one file; no config, no connections.
  - **Terraform (`infra/terraform/ecs.tf`):**
    - API: `healthCheck` runs a 4-second-bounded `fetch` of `/health/live` (interval 15 s, 3 retries, 30 s start period). Liveness only, deliberately without database or Redis calls, so a data-tier blip does not make ECS replace every API task (the cascade SM-012 removed for the web tier).
    - Worker: `healthCheck` runs `node dist/healthcheck-worker.js` (interval 30 s, 3 retries, 60 s start period).
- **Files changed:** `apps/api/src/jobs/heartbeat.ts` (new), `apps/api/src/healthcheck-worker.ts` (new), `apps/api/src/worker.ts`, `apps/api/test/heartbeat.test.ts` (new, 5 tests), `infra/terraform/ecs.tf`.
- **Infrastructure impact:** new task-definition revisions for the API and the worker; `terraform plan` should show only the two `healthCheck` blocks. **Not applied.** Deploy the image containing `dist/healthcheck-worker.js` before, or together with, the worker task definition, or the worker check fails and ECS replaces the task.
- **Regression tests:**
  - Only a recent, well-formed timestamp counts as alive (missing, stale, garbage and future values fail).
  - With a real Redis connection the heartbeat is written; after the connection is dropped it goes stale; `stop()` removes the file.
  - A check that hangs or throws writes nothing.
  - An unwritable heartbeat path causes no unhandled rejection (Node 22 would otherwise crash the worker).
  - The compiled check script exits 1 for a missing file, 0 for a fresh one and 1 for a stale one.
- **Commands run and results:**
  - `apps/api` `tsc` clean; `vitest run`: **92/92** (9 files).
  - With the write guard removed (temporary edit, restored), the unwritable-path test **fails**. The other tests cover code that did not exist before.
  - The real worker on the local stack, with `WORKER_HEARTBEAT_FILE` in the scratchpad: the heartbeat appears within seconds and the check script exits 0.
  - The exact API check command from `ecs.tf`, run locally: exit 0 with the API up; exit 1 against a port that accepts connections but never answers (after the 4 s timeout); exit 1 with nothing listening.
  - Terraform 1.17.3 on a scratchpad copy: `validate` → valid; `fmt -check` → clean.
- **Not verified here:** removal of the heartbeat on a real SIGTERM. On Windows, Git Bash's `kill -TERM` ends Node without running its signal handler (exit 143, no "shutting down" line), so the file stayed until it went stale. The removal itself is covered by the unit test; the SIGTERM path is checked on staging (AWS checklist #32).
- **Remaining:** the Dockerfile's `HEALTHCHECK` still probes port 4000, which is wrong for the worker if the image is run outside ECS (for example with Docker Compose). ECS ignores it. Alarms on task restarts and queue age come with SM-014.

### SM-014 — Missing alarms for queues, invalidation, AI, SES and WAF (2026-12-07) — Fixed, Pending Verification

- **Root cause:** `monitoring.tf` alarmed only on ALB errors and latency, RDS CPU and connections, Redis memory, the AI budget (SM-005) and stuck purges (SM-002). Nothing reported queue backlogs, a dead worker, failing email jobs, lost drafts, crashing tasks, SES reputation or WAF blocks, and no runbook said what to do.
- **Change:**
  - **Worker (`apps/api/src/jobs/queue-stats.ts`, `worker.ts`):** every 60 s, one JSON line per queue: `{"msg":"queue.stats","queue","waiting","active","delayed","failed","oldestWaitingS"}`. Counts and timestamps only, no job data. A failed snapshot logs `queue.stats_failed` and never stops the worker.
  - **Terraform (`infra/terraform/monitoring.tf`):**

    | Alarm | Source | Fires when |
    |---|---|---|
    | `queue-age-{email,drafts,revalidate}` | `queue.stats` → `QueueOldestWaitingSeconds` by `Queue` | oldest ready job over 120 / 300 / 300 s |
    | `worker-silent` | `queue.stats` for `email` → `WorkerStatsReported` | none for 10 min (missing data breaches: a dead-man switch) |
    | `job-failed-{email,drafts,revalidate}` | `job.failed` → `JobAttemptsFailed` by `Queue` | over 3 / 10 / 10 failed attempts in 5 min |
    | `draft-fallback` | `draft.fallback` | over 10 in 15 min |
    | `draft-swept` | `draft.swept` (SM-026) | any |
    | `heartbeat-write` | `heartbeat.write_failed` (SM-013) | any |
    | `ecs-tasks-{web,api,worker}` | Container Insights `RunningTaskCount` | below the service floor for 10 min |
    | `ses-bounce-rate`, `ses-complaint-rate` | `AWS/SES` reputation | over 3% / 0.05% (AWS reviews at 5% / 0.1%) |
    | `waf-blocked` | `AWS/WAFV2` `BlockedRequests`, us-east-1 | over 1,000 in 5 min |

    - A second SNS topic and email subscription in us-east-1, because an alarm can only notify a topic in its own region and the CloudFront WAF's metrics live there.
    - Each alarm description links to its runbook section.
  - **Runbook (`docs/ops/ALERTS.md`, new):** every alarm, old and new, with severity (P1 to P3) and first response. The Owner column is left as "_assign_": I have not invented names.
- **Files changed:** `apps/api/src/jobs/queue-stats.ts` (new), `apps/api/src/worker.ts`, `apps/api/test/queue-stats.test.ts` (new, 4 tests), `infra/terraform/monitoring.tf`, `docs/ops/ALERTS.md` (new).
- **Infrastructure impact:** new metric filters, alarms, one SNS topic and subscription (us-east-1). No existing resource changes. **Not applied.** The new subscription sends a confirmation email that someone must accept. Log-metric alarms only see data from the first `queue.stats` line on, so deploy the worker image before relying on them. `ecs-tasks-*` may fire once on a new environment before Container Insights has data.
- **Regression tests:**
  - Counts and oldest-ready-job age, with waiting, prioritized and delayed jobs (delayed jobs counted, not aged).
  - An empty queue, or one with only delayed jobs, reports age 0.
  - Each line is flat JSON with exactly the expected numeric fields, and contains nothing from job data (an email address and sealed code in the job are absent).
  - Against an unreachable Redis, the snapshot logs `queue.stats_failed` and does not throw.
- **Commands run and results:**
  - `apps/api` `tsc` clean; `vitest run`: **96/96** (10 files). The 4 new tests cover new code, so there is no "before" run.
  - The real worker on the local stack printed one `queue.stats` line per queue within 5 seconds.
  - Terraform 1.17.3 on a scratchpad copy: `validate` → valid; `fmt -check` → clean.
  - Every `ALERTS.md#…` link in `monitoring.tf` checked against the runbook's headings and anchors: all resolve.
- **Not verifiable here:** that the metric filter patterns extract the values (needs `aws logs test-metric-filter` or real logs), and that alarms fire and notify. Both are AWS checklist #33. `terraform validate` cannot catch API-side rules; one known rule is respected: a filter with `dimensions` must not set `default_value`.
- **Remaining:** assign alarm owners before launch. Alerts on API-side events (for example `purge.nudge_failed`) are not added: the outbox recovers on its own and `purge-stuck` covers persistent failure.

### SM-016 and SM-011 (part 2) — WAF rules versus real users, and profile-guessing limit (2026-12-07) — Fixed, Pending Verification

- **Root cause:**
  - SM-016: one rate rule (100 per 5 minutes per IP) covered sign-in **and** every `/api/v1/drafts` request, including the browser's GET polling every 900 ms while a draft generates. One draft with a few refines could use it up, and people sharing a mobile carrier's address would block each other. The managed common rule set also blocks any body over 8 KB, which a full profile save can approach.
  - SM-011: nothing at the edge limited requests to profile pages, and each one costs a database lookup (the authoritative privacy check, SM-001).
- **Change (`infra/terraform/edge.tf`, `variables.tf`, `envs/*.tfvars`):**

  | Priority | Rule | What it does |
  |---|---|---|
  | 1 | `aws-common` | unchanged, except `SizeRestrictions_BODY` now counts instead of blocking |
  | 2 | `aws-ip-reputation` | unchanged |
  | 3 | `body-size` (new) | blocks bodies over 8 KB except on `/api/v1/me/profile*` and `/api/v1/drafts*`, where the API's own 64 KB limit applies |
  | 4 | `limit-auth` | 100 per 5 min per IP on `/api/v1/auth/` (was shared with drafts) |
  | 5 | `limit-draft-writes` (new) | 100 per 5 min per IP on `/api/v1/drafts*`, any method but GET |
  | 6 | `limit-draft-polling` (new) | 1,500 per 5 min per IP on GET `/api/v1/drafts/…` (one person polls at most about 330) |
  | 7 | `limit-profile-lookups` (new, SM-011) | 1,000 per 5 min per IP on single-segment paths (`^/[a-z0-9-]{3,30}/?$`, lower-cased), via a regex pattern set |

  - `waf_count_mode` (default `false`): when `true`, the managed groups and every custom rule count instead of blocking. `staging.tfvars` sets `true`, so thresholds can be measured on real traffic first; `production.tfvars` sets `false`, which keeps today's blocking.
  - The sign-in and draft-write budgets are separate rules because the AWS provider rejects the combined condition (`or` → `and` → `not` nests too deep).
  - `docs/ops/ALERTS.md`: the WAF section names the rules and the Count switch.
- **Infrastructure impact:** in-place update of the web ACL (rules renamed and renumbered), one new regex pattern set; both in us-east-1. **Not applied.** The `waf-blocked` alarm (SM-014) counts blocks across all rules, so it stays quiet while staging is in Count mode.
- **Commands run and results:**
  - Terraform 1.17.3 on a scratchpad copy: `validate` → valid (after splitting the over-nested rule; the first attempt failed with "Blocks of type `not_statement` are not expected here"); `fmt -check -recursive` → clean, tfvars included.
  - The profile-path regex against 14 paths in Node: handles, mixed-case handles, a trailing slash and `/privacy` match; 2- and 31-character names, `/`, API, `_next`, image and sitemap paths do not.
- **Not verifiable here:** WAF behaviour, and whether the limits suit real traffic (AWS checklist #34: Count-mode load test on staging, then blocking). The limits (1,500 polling, 1,000 profile pages, 100 sign-in) are starting points, not measurements.
- **Remaining:** the app's own per-IP limit of 20 code requests per hour (`LIMITS.otpPerIpPerHour`) is stricter than the WAF and has the same shared-address problem; it is keyed on the real client address since SM-004. Review it with the staging load test. Long term, replacing draft polling with server-sent events would remove most of the polling traffic.

### SM-023 — `/api/revalidate` reachable from the internet (2026-12-07) — Fixed, Pending Verification

- **Root cause:** CloudFront's `/api/*` behaviour forwarded `/api/revalidate` to Next.js like any other path. Only the shared secret protected it.
- **Change:**
  - **Route (`apps/web/app/api/revalidate/route.ts`):** returns 404 when the request carries `x-origin-verify`, the header CloudFront adds to everything it forwards (`edge.tf`). The worker calls the route over Service Connect (`WEB_INTERNAL_URL`), which never carries it. The check runs before the secret is examined, so internet requests learn nothing about the secret.
  - **WAF (`infra/terraform/edge.tf`):** rule `block-internal-routes` at priority 0 blocks paths starting with `/api/revalidate` after URL-decoding and lower-casing. Plain `block`: not affected by `waf_count_mode`, because no real visitor sends this request.
- **Files changed:** `apps/web/app/api/revalidate/route.ts`, `apps/web/test/revalidate-edge.test.ts` (new, 3 tests), `infra/terraform/edge.tf`.
- **Infrastructure impact:** one rule added to the web ACL (us-east-1). **Not applied.** The route check needs no infrastructure and ships with the web image.
- **Regression tests** (production build): the worker's call (right secret, no edge header) purges and answers 200; with `x-origin-verify` present (a real-looking value, empty, or anything) the answer is 404 even with the right secret; a wrong secret still gets 401.
- **Commands run and results:**
  - `apps/web` `tsc --noEmit` clean; `next build`; `vitest run`: **34/34** (7 files), including the privacy-cache tests that use the purge route.
  - With the original route (temporary `git show HEAD:` copy, web rebuilt, then restored and rebuilt), the edge-header test **fails**; the other two pass on both.
  - Terraform 1.17.3 on a scratchpad copy: `validate` → valid; `fmt -check -recursive` → clean.
- **Remaining:** staging check (AWS checklist #35).

### SM-007 — Redis snapshot in the repository (2026-12-07) — Verified Fixed (locally)

- **Root cause:** the local `docker-compose` Redis used the default RDB persistence, a snapshot ended up in the repository folder, and nothing ignored `*.rdb`.
- **Change (owner approved deleting the file):**
  - `dump.rdb` (9.7 KB, untracked, never committed: the gitleaks history scan and `git log --all -- dump.rdb` show nothing) deleted.
  - `.gitignore`: `*.rdb`. `.dockerignore`: `**/*.rdb`.
  - `docker-compose.yml`: Redis runs with `--save "" --appendonly no`, so it never writes snapshots. Applied to the running container with `CONFIG SET save ""` (no restart); the compose setting takes effect on the next `docker compose up`.
  - `.github/workflows/ci.yml`, `secrets` job: step "No data snapshots in the repository" fails if any `*.rdb`, `*.aof`, `*.dump`, `*.sql.gz` or `*.pgdump` file is tracked.
  - `.git/info/exclude`: the temporary `dump.rdb` line removed (local only, not part of the diff).
- **Commands run and results:** `git check-ignore -v dump.rdb apps/api/dump.rdb` → both matched by `.gitignore:13`; `docker compose config --quiet` → valid; running Redis `CONFIG GET save` → empty, `appendonly` → `no`; the CI step's script on this repo → passes; on a scratch repo with a force-added `x/dump.rdb` → fails and names the file.
- **Remaining:** none locally. Anyone who copied the folder earlier should delete their copy of `dump.rdb`; its codes have long expired.

### SM-041 — AWS-managed keys (2026-12-07) — Accepted Risk

- **Decision:** the owner chose AWS-managed keys for launch. Encryption at rest stays on for RDS, ElastiCache, Secrets Manager and ECR. No code or Terraform change.
- **Revisit when:** a customer or regulation needs separate key control or key audit. Changing the RDS key later needs a snapshot and restore.

### SM-040 and SM-024 — Least privilege and supply chain (2026-12-07) — Fixed, Pending Verification

- **Root cause:** one task role (`aws_iam_role.app`, SES plus CloudFront) and one secret list served the API, the worker and the migration task; images were pushed without a vulnerability gate; Actions were pinned by movable tags; the RDS CA bundle was downloaded at build time with no checksum; the state bucket's sensitivity was not documented.
- **Change:**
  - `infra/terraform/iam.tf`: `aws_iam_role.app` replaced by `api` (no policy), `worker` (`ses:SendEmail` on the domain identity and configuration sets, `cloudfront:CreateInvalidation` on the distribution) and `migrate` (no policy). The execution role is unchanged: it still reads the secret at task start, and no task role can read Secrets Manager.
  - `infra/terraform/ecs.tf`: per-process secret lists. API: `COOKIE_SECRET`, `REDIS_URL`, `TURNSTILE_SECRET`. Worker: `COOKIE_SECRET` (it opens the sealed sign-in code, SM-006), `REDIS_URL`, `REVALIDATE_SECRET`, `ANTHROPIC_API_KEY`. Each task definition uses its own role.
  - `apps/api/src/config.ts`: the production checks for `TURNSTILE_SECRET` and `REVALIDATE_SECRET` moved from `config()` (which every process runs) to `requireProcessSecrets(role)`, called by `main.ts` (`api`) and `worker.ts` (`worker`). Without this the worker would refuse to start once it no longer receives the Turnstile secret. The other production checks are unchanged.
  - `.github/workflows/ci.yml`, `deploy.yml`: every `uses:` pinned to the commit SHA its tag pointed at on 2026-12-07 (resolved with `git ls-remote`), with the tag in a comment.
  - `deploy.yml`: build, then Trivy 0.76.2 (released 2026-11-05; ARM64 tarball checked against its SHA-256 from the release's checksum file) scans both images, then push. A fixable HIGH or CRITICAL vulnerability stops the deploy before anything is pushed; unfixed ones are printed. Exceptions go in `.trivyignore` (new, empty, with the required format).
  - `apps/api/Dockerfile`: `COPY apps/api/certs/rds-global-bundle.pem` replaces `ADD https://…`. `apps/api/certs/README.md` records source, date, SHA-256 and how to refresh.
  - `infra/README.md`: state bucket requirements (versioning, encryption, Block Public Access, TLS-only and principal-restricted bucket policy, access logging) and why: the state holds the Redis password and other generated secrets.
- **Infrastructure impact (not applied):** `terraform plan` should show the `app` role and policy destroyed, three roles and one policy created, and new revisions of the `api`, `worker` and `migrate` task definitions. The deploy's targeted apply of the task definitions pulls the new roles in as dependencies. Running tasks keep the old role until they are replaced; deploy the API image built from this commit at the same time, since older images would refuse to start without `REVALIDATE_SECRET` in the API task.
- **Regression tests and commands:**
  - `apps/api/test/process-secrets.test.ts` (new, 4 tests): API config without the AI key or purge secret, worker config without the Turnstile secret, each process refusing to start without its own secret, nothing required outside production. Against the original `config.ts` (temporary `git show HEAD:` copy, then restored) all 4 **fail**.
  - API suite: **100/100** (11 files). `tsc --noEmit` clean.
  - `docker build -f apps/api/Dockerfile`: built; `/app/rds-ca.pem` in the image has SHA-256 `90a6f1a7…f21b`, the same as the vendored file. All 114 certificates in the bundle have `OU=Amazon RDS`.
  - The built image in production mode: `node dist/main.js` without `TURNSTILE_SECRET` → exits with "TURNSTILE_SECRET is required in production"; `node dist/worker.js` without `REVALIDATE_SECRET` → "REVALIDATE_SECRET is required in production"; the worker with it and without `TURNSTILE_SECRET` → `worker starting`. Test image removed afterwards.
  - Terraform 1.17.3 on a scratchpad copy: `validate` → valid; `fmt -check -recursive` → clean. Both workflows parse as YAML (`yaml@2` in the scratchpad); no `uses:` line is left without a 40-character SHA.
- **Not verified here:** Trivy itself was not run (no ARM64 runner and no registry here); the first deploy shows whether today's base image passes the gate. The Trivy checksum comes from the same release page as the binary; verifying its cosign signature would be stronger. IAM behaviour needs staging (AWS checklist #36).
- **Remaining:** keep the pins current (Dependabot for `github-actions` can raise SHA updates); refresh the CA bundle when AWS announces a new root.

### SM-019 (part 2) — Re-authentication before account deletion (2026-12-07) — Verified locally

- **Owner decision:** a fresh email code for deletion only; export stays one click.
- **Root cause:** `DELETE /api/v1/me` acted on the session cookie alone, so anyone holding a stolen or left-open session could erase the account irreversibly.
- **Change:**
  - `apps/api/src/auth/otp.service.ts`: an `OtpPurpose` (`sign-in` | `delete`). Deletion codes live under `otpdel:<email>` and are hashed as `delete:<email>:<code>`, so a sign-in code cannot delete and a deletion code cannot sign in. Sign-in keys and hashes are unchanged (codes issued before the deploy keep working). Same atomic check, 5 wrong tries, single use, 10-minute expiry, 30-second resend wait and per-email hourly send limit (shared with sign-in codes).
  - `apps/api/src/profiles/profiles.controller.ts`: new `POST /api/v1/me/delete/code` (signed in; sends to the account's own address, never to a client-supplied one). `DELETE /api/v1/me` now requires `{ "code": "<6 digits>" }`; without it 400 `invalid_input`, wrong code 400 `wrong_code`. **API contract change**: a client calling `DELETE /me` without a body now gets 400. The only client is the dashboard, changed in the same commit.
  - `apps/api/src/jobs/email.ts`: an OTP job with `purpose: 'delete'` gets its own subject and text ("…code to delete your Super Me account", plus what to do if it wasn't you). The job keeps template `otp`, so a worker still on the previous release sends it as an ordinary code email during a rollout.
  - `apps/web/app/dashboard/page.tsx`: type "delete" → "Email me a code" → enter the code → "Delete my account" (disabled until 6 digits), with Cancel and "Send a new code".
  - `AuthModule` exports `OtpService`.
- **Tests:**
  - `apps/api/test/api.test.ts`: 3 new tests (no code / no code requested / wrong code / signed out; sign-in code cannot delete and deletion code cannot sign in, then the deletion code works once; lockout after 5 wrong tries). The 2 existing deletion tests and `purge-outbox.test.ts` delete through the new flow. With the original controller (temporary `git show HEAD:` copy, then restored) the 3 new tests **fail**.
  - `apps/api/test/email-otp.test.ts`: the deletion code is sealed, never in the job in plain text, and its email names deletion; a normal code's subject is unchanged.
  - `apps/web/e2e/flow.spec.ts`: the main flow ends by deleting the account: a wrong code shows "That code isn’t right", the right one deletes, and the profile URL returns 404.
- **Commands run and results:** API `tsc --noEmit` clean; `vitest run` **104/104** (11 files). Web `tsc --noEmit` clean; `next build`; Playwright against the rebuilt local stack **6/6** (desktop and mobile).
- **Remaining:** none locally.

### SM-030 (part 2) — "Start over" on the review step (2026-12-07) — Verified locally

- **Owner decision:** add a "Start over" control.
- **Change:** `apps/web/app/create/create-flow.tsx`: a "Start over" button under "Rewrite my story" (disabled while drafting). After `window.confirm` it stops any polling, calls `clearCreateFlow()`, drops the draft from the page and returns to an empty write step. Cancelling keeps everything. The server-side draft is left alone: only this browser's anonymous cookie can open it and it expires on its own (7 days anonymous).
- **Test:** `apps/web/e2e/flow.spec.ts` "start over forgets the story and draft on this browser": cancel keeps the story in `localStorage`; confirm returns to an empty write step, `localStorage` holds neither the story nor a `draftId`, and a reload does not bring the story back.
- **Commands run and results:** web `tsc --noEmit` clean; `next build`; Playwright **6/6** (both projects).

### SM-021 — Dedicated OTP key and rotation (2026-12-07) — Fixed, Pending Verification

- **Root cause:** `COOKIE_SECRET` doubled as the OTP HMAC key, the seal key for codes in email jobs and the lockout audit hash key, and there was no way to change it without breaking codes in flight.
- **Change:**
  - `apps/api/src/config.ts`: `OTP_HMAC_KEY` (required in production, 32+ characters) and `OTP_HMAC_KEY_PREVIOUS` (optional, 32+ when set). `otpKeys()` returns the current key, then the previous one. Outside production an unset `OTP_HMAC_KEY` falls back to `COOKIE_SECRET`, so local setups keep working.
  - `apps/api/src/auth/otp.service.ts`: codes are hashed and sealed with the current key; the atomic Redis check also accepts the hash under the previous key (one extra argument to the script). The lockout audit hash uses the current key.
  - `apps/api/src/jobs/email.ts`: `otpCodeOf` opens sealed codes with the current key, then the previous one.
  - `infra/terraform/secrets.tf`: `random_password.otp` (64 characters) as `OTP_HMAC_KEY`, and `OTP_HMAC_KEY_PREVIOUS = ""`, both given to the API and worker tasks (`ecs.tf`).
  - `docs/ops/SECRETS.md` (new): rotation runbook for every app secret, with the two-step `OTP_HMAC_KEY` rotation and an emergency variant.
  - `.env.example`: the new keys; the `COOKIE_SECRET` comment corrected (it signs nothing today).
- **Compatibility:** no environment has been deployed. If one had been, Terraform would not add the new keys to the existing secret (`ignore_changes`); they would have to be added by hand before deploying this code, with `OTP_HMAC_KEY_PREVIOUS` set to the old `COOKIE_SECRET` for an hour so codes in flight survive.
- **Tests:** `apps/api/test/otp-key-rotation.test.ts` (new, 6): changing `COOKIE_SECRET` leaves a sent code valid; during a rotation a sign-in code, a deletion code and an email job made under the previous key work; after the previous key is removed they are refused; new codes always use the current key; production refuses to start without the key or with a short one. With the original code (temporary `git show HEAD:` copies of the three files, then restored) 3 of the 6 **fail** (key independence, refusal after the window, production check); the other 3 pass on the old code only because it had a single fixed key, so there was nothing to rotate. Two existing production-mode tests now set `OTP_HMAC_KEY`.
- **Commands run and results:** API `tsc --noEmit` clean; `vitest run` **110/110** (12 files). Terraform 1.17.3 on a scratchpad copy: `validate` → valid; `fmt` applied to `secrets.tf` (alignment only), then `fmt -check` clean.
- **Remaining:** the rotation itself is a staging exercise (AWS checklist #37).

### SM-008 (part 2) — CSP tightening (2026-12-07) — Verified locally, partly accepted

- **What was possible:** a nonce-based CSP needs every page rendered per request. Public profiles are cached (ISR, CloudFront) behind the privacy gate (SM-001, SM-002), so nonces would remove that caching; hashes do not work because Next.js inline scripts carry per-page data. `script-src 'unsafe-inline'` therefore stays for `<script>` elements. This is a documented limit, not an oversight.
- **Change:** `apps/web/next.config.ts` adds `script-src-attr 'none'`: no inline event-handler attributes (`onerror=`, `onclick=`…), the usual payload of injected HTML. React never renders them, so it costs nothing on cached pages. The rest of the policy is unchanged (`object-src 'none'`, `frame-ancestors 'none'`, `connect-src 'self'`, `img-src 'self' data: blob:`, no `unsafe-eval`).
- **Tests:**
  - `apps/web/test/csp.test.ts` (new, 4): `/`, `/privacy`, `/sign-in`, `/create` on the production build send the directives above.
  - `apps/web/e2e/flow.spec.ts`: new test "injected HTML cannot run an inline event handler": inserts `<img onerror>` and `<a onclick>` and clicks; the handlers must not run. On the previous build it **failed** (the handler ran, `__xss = 2`). Every e2e test now also fails on any CSP violation in the console, so the full create, publish, privacy, edit, sign-in, delete and start-over flows prove the policy breaks nothing.
- **Commands run and results:** web `tsc --noEmit` clean; `next build`; Playwright **8/8** (desktop and mobile), no CSP violations; `vitest run` **38/38** (8 files).
- **Not verified here:** Cloudflare Turnstile with real keys under the new directive (no keys locally); AWS checklist #24 and #27 cover it, and the e2e CSP listener should be run on staging.
- **Remaining / accepted:** inline `<script>` elements stay allowed. Defence against script injection rests on React's escaping, the shared URL validator and the public-view filter (part 1). Revisit if profile pages ever stop being cached, or if Next.js offers cache-compatible hashes.

### SM-028 (part 3) — Terraform checks and web tests in CI; egress narrowed (2026-12-07) — Fixed, Pending Verification

- **Gaps found:** CI never ran the web Vitest suites (privacy cache, revalidate, CSP, health); Terraform was never formatted, validated or scanned in CI; and there is no ESLint configuration anywhere (no package defines `lint`, so the root `pnpm -r lint` checks nothing).
- **Change:**
  - `.github/workflows/ci.yml`, `test` job: "Web tests (production build)" after the API tests and before the stack starts (they need port 4000 free).
  - New `infra` job (no AWS credentials, no backend): `terraform fmt -check -recursive`, `init -backend=false` + `validate` (Terraform 1.17.3, the version used for every local validation here), and Trivy 0.76.2 (`Linux-64bit` tarball, SHA-256 from the release checksum file) `config` scan: HIGH and CRITICAL fail, MEDIUM and LOW are printed.
  - The first local scan (Trivy 0.76.2 for Windows, checksum-verified) found 5 HIGH/CRITICAL items. Fixed: both security groups allowed all egress (AWS-0104). `infra/terraform/security.tf` now uses standalone rules (the groups refer to each other): the ALB only reaches the web tasks on 3000; the tasks reach Postgres and Redis in the data group, each other (Service Connect) and HTTPS (443) to the internet for Anthropic, Turnstile and the AWS APIs. Accepted with an inline `#trivy:ignore` and the reason in the code: the internet-facing ALB (AWS-0053, it is CloudFront's origin), the HTTPS egress rule (AWS-0104, hostnames with changing addresses), and the two SNS topics without KMS (AWS-0095: CloudWatch alarms cannot publish with the AWS-managed SNS key, and customer-managed keys are declined under SM-041). Security groups gained descriptions (AWS-0099).
- **Commands run and results:** `terraform fmt -check -recursive` on `infra/terraform` → clean; `validate` on a scratchpad copy → valid; Trivy config gate → exit 0 after the change (it reported the 2 CRITICAL egress rules before). The workflow parses as YAML. The web suite step was run locally (`vitest run`, 38/38) with the same order (API stopped).
- **Infrastructure impact (not applied):** `terraform plan` should show the ALB and app groups' inline rules replaced by 8 rule resources, and the three groups replaced (a description change forces replacement; no environment exists yet). On a live environment this would need a maintenance window.
- **Open (lower priority, from the MEDIUM/LOW scan):** CloudFront access logging (AWS-0010) and VPC flow logs for rejects (AWS-0178) would help incident investigation but add storage cost: owner decision. RDS IAM authentication (AWS-0176) is not used by design (the task reads the RDS-managed password). Deletion protection is on in production only, by design (AWS-0177 flags the conditional). The rest are customer-managed-key checks covered by SM-041.
- **Deferred: ESLint.** Adding it means a new dev dependency set, a config and a first pass over existing code; type safety is already enforced by strict `tsc` in CI. Recommended as a separate change with the owner's agreement, rather than folded into this one.

### SM-017 — Deployment pipeline controls (2026-12-07) — Fixed, Pending Verification

- **Root cause:** every push to `main` ran `terraform apply -auto-approve` on the whole configuration, so any merged Terraform change reached staging (and production on a manual run) without a reviewed plan; production could be deployed from any ref; the deploy role lived outside Terraform; there was no rollback path (images are immutable, so redeploying an old commit failed at `docker push`); the smoke test checked two URLs.
- **Change:**
  - `.github/workflows/deploy.yml`: application releases only. A guard refuses production unless the run is on `main`. Both Terraform phases now **plan to a file, check it with `infra/scripts/check-plan.mjs`, and apply that file**: phase 1 may only create or replace task definitions; phase 2 may also update services in place. Anything else (IAM, security groups, WAF, data stores, replacing a service) stops the run before anything is applied, with a message pointing to the Infra workflow. The check runs on the plan, not on `-target` flags, because `-target` also applies changed dependencies. New `image_tag` input for rollback: it checks the images exist in ECR, skips build, scan, push and migrations, and rolls out the old images. `terraform workspace select` no longer creates workspaces. Smoke test moved to `infra/scripts/smoke.sh`.
  - `.github/workflows/infra.yml` (new): by hand from `main`. The plan job (deploy role) prints the plan and a digest of its changes (`infra/scripts/plan-digest.mjs`) in the run summary. The apply job runs in the `<env>-infra` environment (required reviewers), plans again with the infra role, and applies only if the digest matches the reviewed one. The plan file never leaves its job, because it embeds secret values from state and artifacts are readable by anyone with read access. No plan on pull requests, for the same reason.
  - `infra/terraform/github.tf` (new): per environment, `superme-<env>-deploy` (trust: `repo:<owner>/<name>:environment:<env>`; read access for plan refresh, state bucket, ECR push to the two repositories, register/deregister task definitions, update services and run tasks in this cluster only, `iam:PassRole` on the five task roles to `ecs-tasks` only) and `superme-<env>-infra` (trust: `environment:<env>-infra`; `AdministratorAccess`, because Terraform creates IAM roles; the protection is the environment's required reviewers). New variables `github_repository` (validated `owner/name`), `github_oidc_provider_arn`, `tf_state_bucket`; placeholders in both tfvars.
  - `apps/api/src/app.ts`: an `onSend` hook gives every API response `Cache-Control: no-store` unless the route set its own, except successful `/public/*` responses (the web caches the sitemap fetch for an hour). Found by the new smoke test: a signed-out `/me` 401 carried no cache header. Not an exposure today (CloudFront's `/api/*` behaviour uses `CachingDisabled`, and browsers do not heuristically cache a 401), so this is defence in depth.
  - `infra/scripts/smoke.sh` (new, read-only): home, web liveness, API health through the site, `/api/v1/me` signed out is a 401 JSON with `no-store` (the proxy reaches the API, SM-043), an unknown handle is 404, `/api/revalidate` is 403 or 404 from the internet (SM-023), `/api/v1/public/sitemap` is not proxied (SM-015), sitemap and robots, CSP with `script-src-attr 'none'` (SM-008) and HSTS, and an optional public profile (`SMOKE_PROFILE_HANDLE`).
  - `docs/ops/ROLLBACK.md` (new): both workflows, application rollback through Deploy with `image_tag`, the circuit-breaker case, an emergency CLI rollback, migration compatibility rules, infrastructure rollback, and checks afterwards. `docs/ops/ALERTS.md` now links it. `infra/README.md`: OIDC provider creation, the four GitHub environments and their reviewers and branch limits, and the variables.
  - `.github/workflows/ci.yml`, `infra` job: runs the script self-tests.
- **Tests and commands:**
  - `node --test infra/scripts/check-plan.test.mjs` → **5/5**: a normal release passes; phase 1 refuses a service update; IAM, security-group, RDS and WAF changes and a replaced or destroyed service are refused (exit 1); bad input exits 2; the digest ignores ordering, key order and no-ops but changes with any real difference.
  - `apps/api/test/api.test.ts`: new test for the cache header (401 `/me`, 404 draft, 400 sign-in request, 404 public profile and health all `no-store`; `/public/sitemap` untouched). API suite **111/111** (12 files). One earlier full run had the heartbeat test's child process exceed its 10-second spawn limit (34 s run); it passed alone twice (1.5 s) and in the next full run. This was a machine load timing problem, as seen once before under SM-012.
  - `smoke.sh` against the local production build: every check passes except the purge-route check, which is expected without CloudFront and the WAF (the route answers 401 to a request without the edge header, and 404 with it).
  - Terraform 1.17.3: `fmt -check -recursive` clean; `validate` on a scratchpad copy valid; Trivy config gate exit 0. All three workflows parse as YAML; every `uses:` is pinned to a SHA (`actions/download-artifact` was added and then removed again).
- **Not verified here (needs AWS and GitHub):** whether the deploy role's read list covers everything `terraform plan` refreshes (a missing permission shows as an `AccessDenied` in the first staging deploy); the environments' reviewers and branch rules; the OIDC trust; a deploy, a refused infrastructure change, an Infra apply and a rollback on staging (AWS checklist #11, #12, #13, #39).
- **Remaining:** the `AdministratorAccess` infra role is broad by necessity; narrowing it to the services in this configuration is possible once the first applies show which actions are used (CloudTrail).

### SM-033 (technical part) — Export, deletion email, Redis cleanup (2026-12-07) — Verified locally

- **Scope:** only the three observations that need no legal decision. Retention periods for `consents` and `audit_log` (and the IP and user agent in them), the Anthropic processor disclosure and the final export scope still need qualified legal review; nothing here claims compliance.
- **Change (`apps/api/src/profiles/profiles.service.ts`):**
  - Export: new `activity` list, the account's own audit entries (`actor_user_id` = the account) and sign-in lockouts on its address (matched through the same keyed hash `otp.service.ts` records), newest first, at most 1,000. Fields: action, time, IP, meta.
  - Deletion: after the transaction commits, the `account-deleted` email (template existed, never sent) is queued to the address the account had, and the Redis keys holding the address (`otp:`, `otpdel:`, `rl:otp:email:`) are deleted. Failures there are logged and never undo or fail the deletion; the keys would expire within an hour anyway.
- **Test:** `apps/api/test/api.test.ts` "exports and deletes" now checks the `activity` list, that a pending code and send counter exist before deletion and are gone after it, and that an `account-deleted` job for the address is queued. With the original service (temporary `git show HEAD:` copy, then restored) it **fails**.
- **Commands run and results:** API `tsc --noEmit` clean; `vitest run` **111/111** (12 files).
- **Performance note:** the export's audit query filters on `actor_user_id` and `subject`, which have no index (only `(action, created_at)`). Exports are rare and bounded to 1,000 rows, so this is acceptable until `audit_log` is large; then add an index on `actor_user_id` in a new migration, measured with `EXPLAIN (ANALYZE, BUFFERS)` first (PERFORMANCE_REPORT).

### SM-034 — API calls on every public profile view (2026-12-07) — Fixed, measured locally

- **Measurement before (local production build, Playwright, `apps/web/e2e/perf-profile-view.spec.ts`):** one anonymous view of `/oliver-grant` made **2** browser calls to `/api/v1/me` (the header and the profile's owner bar each asked), on desktop and on mobile. `/api/*` is never cached by CloudFront, so each view of a cached profile still cost two origin round trips (CloudFront → ALB → web → API). The finding had expected one; the header's call was the second.
- **Change:**
  - API (`apps/api/src/common/cookies.ts`, `auth/session.guard.ts`): a script-readable hint cookie `sm_signed_in=1` is set with the session cookie (same lifetime), cleared with it on sign-out, sign-out-everywhere and deletion, and added on the next signed-in request for sessions created before it existed. It holds no secret and authorisation never reads it (a request with only the hint gets 401).
  - Web (`apps/web/lib/api.ts`): `getMeIfSignedIn()` returns "signed out" without a network call when the hint is absent, and removes a stale hint if `/me` answers 401. Used by `components/Header.tsx` and the profile chrome. Pages that need the account (dashboard, edit, create) still call `getMe()` unconditionally, so they also restore the hint for older sessions.
- **Measurement after (same test, same build process):** **0** browser API calls per anonymous profile view, desktop and mobile. The test now asserts 0, so a regression fails CI.
- **Tests:** `apps/api/test/api.test.ts` "signed-in hint cookie": set at sign-in (value `1`, not HttpOnly, with a lifetime; the session cookie stays HttpOnly), added for an older session on `/me`, not re-sent when present, worthless on its own (401), cleared on sign-out. API **112/112**. Playwright **10/10**, including the owner bar after publishing and sign-out/sign-in.
- **Not measured here:** origin request rate and API p95 under real traffic; on staging compare ALB request count for `/api/v1/me` against profile page views (PERFORMANCE_REPORT). Signed-in visitors browsing other people's profiles still make the calls, by design (they need the header menu).

### SM-028 (part 4) — ESLint (2026-12-08) — Verified locally and on GitHub CI

- **Root cause:** no package defined `lint`, so the root `pnpm -r lint` checked nothing.
- **Change:**
  - Root dev dependencies, exact versions: `eslint` 10.16.0, `@eslint/js` 10.0.1, `typescript-eslint` 8.74.0, `eslint-plugin-react-hooks` 7.1.1, `@next/eslint-plugin-next` 16.4.6, `globals` 17.14.0. The lockfile gains their dependency tree; no existing package changed version (Next.js stays 16.4.6; its lockfile key now lists `@babel/core` as a resolved optional peer).
  - `eslint.config.mjs` (flat config, whole repo): JS and typescript-eslint recommended everywhere; React hooks and Next.js (recommended, core-web-vitals) rules for `apps/web`. It ignores build output and the applied SQL migrations.
  - Root `pnpm lint` = `eslint . --max-warnings 0`; CI `test` job runs it after typecheck.
- **First run found 20 problems (19 errors, 1 warning), resolved as follows:**
  - **Real defect, fixed:** `apps/web/app/create/create-flow.tsx` declared `Dock`, `Drafting` and `ErrBox` as components inside render. Each render made new component types, so React remounted their DOM, restarting the drafting animation every 2.2 s and dropping focus from its Stop button. They are now render helpers called as functions; markup unchanged.
  - **Typed instead of `any`:** the Web Speech API in `create-flow.tsx` (six `any`s) now has a small local type.
  - **Dead assignment removed:** `apps/api/src/scripts/seed.ts` reassigned `p` and never read it.
  - **Kept, with an inline reason on each disable:** three `set-state-in-effect` (browser-only state read after mount to avoid hydration mismatch; closing menus on navigation), `no-img-element` in `Avatar.tsx` (`next/image` would make the server fetch user-supplied photo URLs, an SSRF path), and the loose `raw` builder in `packages/shared/src/local-draft.ts` (validated by `sanitizeDraft` before use).
- **Not added:** `eslint-plugin-security`, named in the original remediation. Its main rules (`detect-object-injection`, `detect-non-literal-fs-filename`) are pattern matches with a high false-positive rate in typed code; the security properties are covered by the regression suites instead. It can be revisited.
- **Commands run and results:** `pnpm lint` exit 0 (0 problems); `pnpm -r typecheck` clean in all four packages; `next build` OK; Playwright **10/10** (create, verify, publish, edit and start-over flows, desktop and mobile); shared **15/15**.
- **Remaining:** none for ESLint; the lint step passed on the first GitHub run (part 5).

### SM-028 (part 5) — First CI run on GitHub (2026-12-08) — CI verified; image scan and branch protection pending

- **What ran:** the first push of `main` to the GitHub repository (commit `72ed15c`) started CI run 47896814281 and Deploy run 47896814119. Results were read from the GitHub Actions API.
- **CI: success, all four jobs.**
  - `secrets` (gitleaks): success.
  - `audit` (`pnpm audit --prod --audit-level high`): success.
  - `infra` (`terraform fmt -check`, `validate`, Trivy config gate): success.
  - `test`: success at every step. Build, typecheck, ESLint, shared tests, API integration tests, web tests (production build), migrate and seed, and Playwright against the full stack.
- **Deploy: failed at `configure-aws-credentials`, as expected.** No AWS account, deploy role or GitHub environment exists yet, so nothing was built, scanned or deployed. The workflow runs on every push to `main` and will fail the same way until staging exists.
- **Still unverified:**
  - The Trivy image scan runs only in the Deploy workflow, after the images are built. It will first run on the first staging deploy (AWS_DEPLOYMENT_VERIFICATION).
  - Branch protection for `main` with `secrets`, `audit`, `infra` and `test` as required checks. This is a GitHub setting for the owner; the parts 1 and 2 notes ask for it too.

### SM-017 follow-up — Deploy runs by hand only (2026-12-08, owner request)

- **Why:** with no AWS account yet, the Deploy workflow ran on every push to `main` and failed at `configure-aws-credentials` each time (runs 47896814119, 47898662758).
- **Change:** `.github/workflows/deploy.yml` no longer has a `push` trigger; only `workflow_dispatch` remains (staging by default; production from `main` behind the `production` environment's reviewer; rollback by `image_tag`). Guard, plan check, image scan and smoke test are unchanged. `docs/ops/ROLLBACK.md` and `infra/README.md` updated.
- **Impact:** staging no longer follows `main` automatically; someone starts each release. Production was already by hand, so its controls are unchanged. To restore automatic staging deploys once staging exists, add `push: { branches: [main] }` under `on:`.
- **Verification:** the workflow parses as YAML; after the push, the Actions API should list a CI run and no Deploy run for the commit.

### Low-cost staging without a domain (2026-12-09, owner request) — Verified locally (mock provider); not applied

- **Why:** the owner has a new AWS account with free-tier credits and no domain yet. The staging setup assumed a Route 53 domain (certificates, CloudFront alias, SES domain identity) and paid for a NAT gateway (about $35 a month).
- **Change (Terraform; every new option defaults to the previous behaviour, so production is unchanged):**
  - `variables.tf`:
    - `domain` and `route53_zone_id` are now optional;
    - new: `ses_sender_email`, `nat_gateway`, `db_allocated_storage`, `db_max_allocated_storage`, `db_performance_insights`;
    - validations: production requires a domain and NAT; no domain requires a sender address; a domain requires a zone.
  - `edge.tf`: certificates, DNS records and the HTTPS listener only exist with a domain. Without one there is an HTTP listener on port 80, CloudFront's default certificate, an `http-only` origin pointing at the load balancer's own name, and no alias. The secret-header rule is unchanged. `moved` blocks keep existing state addresses.
  - `security.tf`: the load balancer accepts CloudFront's prefix list on 443, or on 80 without a domain.
  - `network.tf`: without NAT there is no NAT gateway or EIP, the private route tables have no default route, the services run in the public subnets with `assign_public_ip`, and the S3 gateway endpoint also serves the public route table.
  - `email.tf` and `iam.tf`: without a domain, one SES email identity (the sender). The worker may also send to this account's own identities, which IAM checks for recipients while SES is in the sandbox.
  - `ecs.tf`: `APP_ORIGIN`, `NEXT_PUBLIC_SITE_URL` and `EMAIL_FROM` come from the CloudFront address and the sender when there is no domain.
  - `outputs.tf`: `site_url` follows the mode; new `task_subnets` and `task_assign_public_ip`.
  - `envs/staging.tfvars`: no domain, no NAT, `db.t4g.micro` with 20 GB (no storage autoscaling, no Performance Insights), `cache.t4g.micro`, `max_tasks = 2`, WAF on in Count mode.
- **Workflow:** `deploy.yml`'s migrate step now uses `task_subnets` and `assignPublicIp`. Without NAT, a task in a private subnet could not pull its image.
- **CI:** the `infra` job also runs `terraform test`, and the Trivy gate with each environment's tfvars.
- **Tests (`infra/terraform/tests/environment_modes.tftest.hcl`, mock AWS provider, no credentials):** 7 runs.
  - Staging without a domain or NAT: no NAT and no route out of the private subnets; public IPs on every service; no certificates or DNS; HTTP listener and port 80 only; the CloudFront default certificate with an `http-only` origin; a sender identity; the header rule present.
  - Free-tier sizes reach the database, which stays encrypted and private.
  - Production: NAT ×2; no public IPs; HTTPS only; port 443; TLS 1.2 or later with its own certificate; the alias; DKIM; deletion protection.
  - Four validation refusals.
  - **Mutation check:** giving production tasks public IPs, or creating the HTTP listener with a domain, each fails the production run; the restored files pass 7/7.
- **Commands run and results:**
  - `terraform fmt -check -recursive`: clean.
  - `init -backend=false` and `validate` (scratch copy): valid.
  - `terraform test`: 7 passed.
  - Trivy 0.76.2 HIGH/CRITICAL gate: exit 0 with defaults, with `staging.tfvars` and with `production.tfvars`. New MEDIUM/LOW on staging: Performance Insights off (AWS-0133, intended); otherwise the known items.
  - `deploy.yml` and `ci.yml` parse as YAML.
- **Not verified (needs a real account):** the real `plan` and `apply`; CloudFront to an HTTP origin; SES sandbox sending from a personal address; free-tier eligibility of the chosen sizes; the cost estimates in `docs/ops/STAGING_SETUP.md`.
- **Security trade-offs (staging only, documented in `docs/ops/STAGING_SETUP.md` §8):**
  - the CloudFront-to-load-balancer hop is unencrypted;
  - the tasks have public IPs, with inbound traffic still limited by the security group;
  - CloudFront's default certificate sets the minimum TLS version;
  - mail from a personal sender is likely to land in spam.

  Follow-up: try CloudFront VPC origins on the real account, so the load balancer can be internal.

### Single-server deployment for staging/beta (2026-12-10, owner request) — Verified locally; not run on the server yet

- **Why:** the owner has one EC2 t3.micro in Sydney (`ap-southeast-2`, kept by owner choice) and no domain. The Terraform stack stays the production path.
- **Files:** `deploy/single-server/` (`compose.yml`, `Caddyfile`, `env.example`, `setup.sh`, `update.sh`, `backup.sh`), `.github/workflows/images-single-server.yml`, `docs/ops/SINGLE_SERVER.md`. No application code, migrations or Terraform changed.
- **Design:**
  - Compose: postgres 17, redis 7 (password, AOF, `noeviction`), api, worker, web, Caddy; memory limits per service; only Caddy publishes ports (80/443).
  - Caddy: automatic HTTPS via Let's Encrypt for `<ip>.sslip.io`; 256 KB body limit; `/api/revalidate` (any case) answers 404; replaces client `X-Forwarded-For`; strips `x-superme-client-ip`; sends the edge header the web tier expects. Web runs with `TRUSTED_PROXY_HOPS=1`.
  - Production settings unchanged: secure cookies, SES email, Turnstile, OTP HMAC keys, no exposed OTPs.
  - `update.sh`: immutable commit-SHA tags, migrations before rollout, health waits, smoke checks, `.env.previous` for rollback.
  - `backup.sh` + systemd timer: nightly `pg_dump`, 7 days local, optional encrypted S3 copy.
  - Workflow: manual, `main` only, pinned checkout, Trivy 0.76.2 with checksum, fails on fixable HIGH/CRITICAL, pushes to GHCR with `GITHUB_TOKEN`; repository variables passed through `env` (no inline expression in scripts).
- **Bug found and fixed during testing:** the web container needs `API_INTERNAL_URL` at runtime (profile pages returned 503 without it).
- **Commands run and results (local Docker Desktop, `SITE_HOST=localhost`, images built from this tree):**
  - `update.sh` end to end, and again (idempotent): all services healthy.
  - Smoke script through Caddy HTTPS: 13/13.
  - Playwright (`example profile, sitemap and robots`, SM-034 perf spec) against `https://localhost`, desktop and mobile: 4 passed.
  - Purge route 404 for every spelling, even with the real secret; cross-origin POST 403; 300 KB body 413; HTTP→HTTPS 308; forged XFF and client-IP header dropped; internal ports not published.
  - Backup dump and `pg_restore --clean --if-exists`: exit 0, data intact.
  - Idle memory: ~270 MB total.
  - Workflow YAML parses.
- **Not verified (needs the real server/accounts):** Let's Encrypt for sslip.io, GHCR push/pull, `setup.sh` on Amazon Linux 2023/Ubuntu, SES via the instance role, real Turnstile and sign-in, S3 upload, memory under load.
- **Trade-offs (documented in `docs/ops/SINGLE_SERVER.md` §7):** single point of failure; no CDN/WAF; nightly backups only; IMDS hop limit 2 lets any container use the (minimal) instance role; data stored in Australia.
- **Follow-up (2026-12-10): first "Images (single server)" run blocked by the image scan — fixed.**
  - Root cause: every flagged Node package (tar, cross-spawn, brace-expansion, picomatch, pacote, ip-address) was inside the npm CLI bundled with `node:22-bookworm-slim` (`/usr/local/lib/node_modules/npm`), plus Debian packages (libc, PAM, util-linux, zlib, zstd) with published fixes. None came from the app's own dependencies.
  - Change: the runtime stage of `apps/api/Dockerfile` and `apps/web/Dockerfile` runs `apt-get upgrade` and removes npm, npx and corepack. The build stage is unchanged. The AWS images (`deploy.yml`) get the same change.
  - Verified locally: both images pass the workflow's gate (Trivy, HIGH/CRITICAL fixable, exit 0); `npm` absent in the container; migrations run; all services healthy; smoke 13/13; Playwright SM-034 2/2; opengraph image and 404 checked by hand.
  - Found while testing (unchanged): the sitemap is built at image build time without the API and refreshes at most hourly (`revalidate = 3600`), so new profiles can be missing from it for up to an hour after a release. Low impact; the profile pages themselves are not affected.
  - Trade-off: `apt-get upgrade` makes builds depend on the Debian mirror at build time, so two builds can differ; the immutable SHA tag still identifies what runs.

### Admin page (2026-12-13, owner request) — Verified locally; not deployed

- **Owner decisions:** admin role stored in the database; admins can view and suspend/restore (no delete); no profile content for admins, whatever the privacy mode.
- **Database:** migration `0003_admin_role.sql` adds `user_role` (`user`/`admin`) and `users.role` (default `user`). Additive; the previous app version ignores it.
- **Granting:** only from the server (`apps/api/src/scripts/admin.ts`: grant / revoke / list, audited as `admin.grant` / `admin.revoke`). There is no API for it, so a stolen admin session can't create admins.
- **API (`apps/api/src/admin/`):** `GET /admin/stats`, `GET /admin/users` (search email or handle as literal text, keyset pages of 25), `GET /admin/users/:id` (metadata, session count, consents, audit actions without IPs or values), `PUT /admin/users/:id/status` (suspend/restore, reason required), `POST /admin/users/:id/sign-out`.
  - `AdminGuard`: role read from the database on every request (revocation is immediate); sign-in must be under 12 hours old (`reauth`); 300 requests/minute per admin; all responses `no-store`.
  - Every view is audited (`admin.view`, search text not stored); actions are audited in the same transaction.
  - Suspend: status `suspended`, sessions deleted, purge recorded in the outbox; the public read path already requires an active owner, so the profile stops being served at once. Restore purges again. No action on yourself, other admins or deleted accounts.
  - `/me` is unchanged: the role is kept off `req.user`.
- **Web:** `/admin` and `/admin/users/[id]` (client pages, `noindex`, disallowed in robots.txt). `admin` added to the browser API allowlist (SM-015). Sign-in accepts `?next=` only for `/admin` paths (no open redirect).
- **Tests:** `apps/api/test/admin.test.ts` (15): access control 401/403 on every route, role grant rules, no-store, view auditing, 12-hour reauth, CSRF, paging without gaps, literal search, metadata-only detail for a private profile, suspend/restore effects (sessions, public read, meta check, outbox, audit), sign-out everywhere, self/admin/deleted refusals, immediate revocation. Web: allowlist cases and `adminReturnPath` (2 files).
  - Mutation check: disabling the role check fails 2 tests.
- **Commands run and results:** API suite 128/128 (13 files, throwaway Postgres 17 and Redis 7 on ports 55432/56379 because local Windows PostgreSQL services hold 5432); shared 15/15; web unit tests above 4/4; lint and typechecks clean; web production build.
- **Browser check (Chrome, production build):** non-admin sees "Not available"; after `admin.js grant`, the overview loads (5 stat cards, 14-day chart, user list); search; user page; suspend with reason → the suspended user's `/me` is 401; mobile 390 px with no horizontal page scroll.
- **Not verified:** on the real server; with many users (queries use existing indexes except the email/handle substring search, which scans `users` — fine for staging scale, revisit with `EXPLAIN` past ~100k accounts).
- **Remaining risk:** an admin can still read account emails and metadata, by design; the audit log is the control. Admin emails are not shown to other users.

### `www` redirect on the single server (2026-12-16, owner request) — Verified locally; not run on the server yet

- **Change:** `deploy/single-server/Caddyfile` adds a `www.{$SITE_HOST}` site that answers `301` to `https://{$SITE_HOST}{uri}` (path and query kept). The main site block is unchanged. `docs/ops/SINGLE_SERVER.md` gains "Own domain and `www`": DNS, Turnstile and `SITE_HOST` steps, and how to copy a changed Caddyfile to the server (`update.sh` doesn't).
- **Commands run and results:** `caddy validate` (caddy:2.10-alpine, `SITE_HOST=getsuper.me`): valid. Behaviour test in a throwaway Caddy container with `SITE_HOST=localhost`: `https://www.localhost/oliver-grant?ref=x` → 301 `https://localhost/oliver-grant?ref=x`; `http://www.localhost/a` → 308 to HTTPS first; `https://localhost/api/revalidate` still 404.
- **Not verified:** a real Let's Encrypt certificate for `www.getsuper.me` (needs DNS at the server).
- **Remaining risk:** without a `www` DNS record Caddy logs failed certificate attempts for `www`; the main site is unaffected.
