# Super Me — Initial Audit Report (Stage 0 and Stage 1)

- **Audit date:** 2026-12-06
- **Scope:** the whole repository. Read-only: no application code, migrations, Terraform or workflows were modified, and nothing was deployed. The only files added are under `docs/audit/`.
- **Companion reports:** `SECURITY_FINDINGS.md`, `PERFORMANCE_REPORT.md`, `ARCHITECTURE_REVIEW.md`, `REMEDIATION_TRACKER.md`, `AWS_DEPLOYMENT_VERIFICATION.md`, `PRODUCTION_READINESS.md`.

## ⚠ Owner alert: one Critical finding (SM-001)

**Making a profile private, hiding fields, or deleting an account does not reliably remove the public page when more than one web task runs. Production runs 2 to 10 web tasks.**

- Next.js keeps its ISR cache on each task.
- The worker's revalidation reaches only one task.
- CloudFront is invalidated, then refills from a task that still holds the stale public page.
- The result: content the owner withdrew can stay public for up to 24 hours (the `revalidate = 86400` lifetime).

The stack has **not** been deployed yet (per `README.md` and `infra/README.md`), so no real user is exposed today. **Production must not launch until this is fixed and verified.** No change was made. The fix design is in `SECURITY_FINDINGS.md` SM-001 and is waiting for approval.

## 1. Stage 0 — Repository reconnaissance

### 1.1 Instructions and version control

- `CLAUDE.md` (root) has been read. There are no nested `CLAUDE.md` files.
- **Git:** the folder is **not a git repository** (`git status` → "not a git repository"). There is no branch, history or uncommitted-change tracking. Recommendation: `git init` and commit the current tree before remediation, so every fix has a reviewable diff (tracker P-2).

### 1.2 Workspace and manifests

- pnpm 10.28 workspace (`pnpm-workspace.yaml`: `apps/*`, `packages/*`). `onlyBuiltDependencies: esbuild, sharp` means pnpm 10 blocks lifecycle scripts for every other package, which is good.
- The lockfile is `lockfileVersion 9.0` and has integrity hashes.
- Node 22 (`.nvmrc`, `engines`). TypeScript 5.9, strict mode, `noUncheckedIndexedAccess`, NodeNext ESM.

Key resolved versions (from `pnpm-lock.yaml`):

| Package | Version |
|---|---|
| next | 16.4.6 |
| react, react-dom | 19.3.1 |
| fastify | 5.12.8 |
| @nestjs/* | ^12.6 |
| bullmq | 6.7.8 |
| ioredis | 6.0.0 |
| drizzle-orm | 0.45.4 |
| pg | 8.23.1 |
| zod | 4.6.7 |
| sharp | 0.35.5 |
| esbuild | 0.18.20, 0.25.12, 0.28.2 (transitive) |

Advisory status is **unverified**, because `pnpm audit` could not run.

### 1.3 Entry points

| Process | Entry | Notes |
|---|---|---|
| Web | `apps/web` → `next start`; standalone `apps/web/server.js` in the image | App Router; ISR on `/[handle]` (24 h) and `/sitemap.xml` (1 h); `/api/revalidate` route handler |
| API | `apps/api/src/main.ts` → `createApp()` in `app.ts` | NestJS 12 on Fastify 5, port 4000 |
| Worker | `apps/api/src/worker.ts` | BullMQ queues: `drafts` (8), `email` (10), `revalidate` (4), `maintenance` (1, hourly) |
| Migrations | `packages/db/src/migrate.ts` | Drizzle migrator; one migration, `0000_init.sql` |
| Seed | `apps/api/src/scripts/seed.ts` | Example profile `oliver-grant` |
| Terraform | `infra/terraform/*.tf` | S3 backend with native locking; workspaces `staging` and `production` |

### 1.4 Environment variables (names only, no values printed)

- **API and worker** (`apps/api/src/config.ts`, validated with Zod):
  - `NODE_ENV`, `API_PORT`, `DATABASE_URL`, `DATABASE_SSL`, `DB_POOL_MAX`, `REDIS_URL`, `APP_ORIGIN`
  - `COOKIE_SECRET`, `COOKIE_SECURE`, `DEV_EXPOSE_OTP`, `NOTICE_VERSION`
  - `ANTHROPIC_API_KEY`, `AI_MODEL`, `AI_TIMEOUT_MS`
  - `EMAIL_TRANSPORT`, `EMAIL_FROM`, `AWS_REGION`
  - `TURNSTILE_SECRET`, `WEB_INTERNAL_URL`, `REVALIDATE_SECRET`, `SENTRY_DSN`, `CLOUDFRONT_DISTRIBUTION_ID`
  - Production guards refuse `DEV_EXPOSE_OTP=true`, `COOKIE_SECURE=false`, an empty `TURNSTILE_SECRET` and an empty `REVALIDATE_SECRET`.
- **Web:** `API_INTERNAL_URL`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (a build argument, public by design), `REVALIDATE_SECRET`.
- **ECS injection:** `DB_USER` and `DB_PASSWORD` come from the RDS-managed secret and are combined into `DATABASE_URL` in the task command. The other secrets come from `superme-<env>/app` in Secrets Manager.
- `.env.example` holds only placeholder values. No `.env` file is present. No credentials were found in tracked source. The only sensitive artefact found is `dump.rdb` (SM-007).

### 1.5 Containers, Compose and CI/CD

- `apps/api/Dockerfile`, `apps/web/Dockerfile`: multi-stage builds on `node:22-bookworm-slim`, `--frozen-lockfile`, run as the non-root `node` user, with only public build arguments. The RDS CA bundle is fetched with `ADD <url>` and no checksum (SM-024). The Dockerfile `HEALTHCHECK` lines are ignored by ECS (SM-013).
- `docker-compose.yml`: local Postgres 17 and Redis 7 only, with hard-coded development credentials (local use only).
- `.github/workflows/ci.yml` runs on pull requests and pushes to `main`. Steps: install, build, typecheck, shared unit tests, API integration tests, migrate and seed, start the stack, then Playwright. There is **no** lint, audit or scan step (SM-028).
- `.github/workflows/deploy.yml`: OIDC, then build and push ARM64 images, then a targeted Terraform apply of the task definitions, then a one-off migrate task with an exit-code check, then a full `terraform apply -auto-approve`, then `services-stable`, then a curl smoke test. Staging deploys on every push to `main`; production through `workflow_dispatch` (SM-017).

### 1.6 Tests and scripts

| Suite | Location | Content |
|---|---|---|
| Unit (Vitest) | `packages/shared/src/shared.test.ts` | 7 tests: drafter, sanitiser, handle rules, `publicContent`, covers |
| API integration (Vitest + `fastify.inject`) | `apps/api/test/api.test.ts` | 11 tests: 3-step flow, OTP lockout and cooldown, consent, cross-site block, cross-user draft, anonymous cap, validation, export and delete |
| E2E (Playwright, desktop and mobile) | `apps/web/e2e/flow.spec.ts` | Full flow including private (404) and public; example profile, sitemap, robots, OG image |

**Coverage gaps relevant to the findings:**
- OTP concurrency;
- multi-instance cache privacy;
- spoofed forwarded headers;
- XSS or URL-scheme payloads in editor input;
- AI malformed output and timeouts (mocked);
- duplicate or interrupted jobs;
- Redis or database interruption;
- rollback.

### 1.7 Baseline checks — NOT RUN

| Check | Result | Reason |
|---|---|---|
| `pnpm install --frozen-lockfile` | Not run | `node`, `npm`, `pnpm` and `corepack` are not installed (checked in both Git Bash and PowerShell) |
| Lint | Not applicable | No linter is configured; root `lint` is a no-op (SM-028) |
| Typecheck, build | Not run | No Node |
| Unit, integration and e2e tests | Not run | No Node; the integration and e2e suites also need Postgres and Redis (Docker not installed) |
| `pnpm audit`, secret scan | Not run | No Node; no gitleaks or trivy |
| `terraform validate`, tfsec or checkov | Not run | Terraform and scanners are not installed |
| `dump.rdb` inspection | **Run** (read-only, redacted) | Key prefixes and counts only (SM-007) |

**What remains unverified:** whether the code currently builds and passes its tests; dependency advisories; Terraform validity; and every runtime behaviour assumed in "Potential" findings. Prerequisites P-1 to P-4 in `REMEDIATION_TRACKER.md` must be completed before remediation can be verified.

## 2. API route inventory and authorisation

All routes are reachable from the browser at `/api/v1/<route>` through the Next.js rewrite. For every write, the CSRF hook requires `Origin` (if present) to equal `APP_ORIGIN` and requires a JSON content type.

| Method and route | Auth | Ownership enforcement | Throttling | Notes |
|---|---|---|---|---|
| `POST /auth/otp/request` | None | — | 30 s cooldown, 5/h per email, 20/h per IP (spoofable, SM-004), Turnstile (fail-open, SM-018), WAF | |
| `POST /auth/otp/verify` | None | Code bound to email | **None** besides 5 tries per code (raceable, SM-003); WAF only | Enumeration oracle (SM-010) |
| `POST /auth/sign-out` | Session | Revokes its own session | — | |
| `POST /auth/sign-out-everywhere` | Session | Revokes the user's sessions | — | |
| `POST /drafts` | Optional | Owner from session or anonymous cookie | 10/day per user, 3/day per anonymous cookie (bypassable), 30/day per IP (spoofable) | SM-005 |
| `GET /drafts/:id` | Optional | Owner check (user ID or anonymous hash), UUID format check, expiry | WAF | Polled every 900 ms |
| `PUT /drafts/:id` | Optional | Owner check; must be `ready` | WAF | Loose content validation (SM-008) |
| `POST /drafts/:id/refine` | Optional | Owner check; 15/day per draft | WAF | |
| `GET /me` | Session | Session user | — | `no-store` |
| `POST /me/profile/publish` | Session | Draft must belong to the session user | — | Auto-publishes the account email (SM-009) |
| `PUT /me/profile` | Session | Session user's profile | — | Loose validation (SM-008) |
| `PUT /me/profile/mode` | Session | Session user's profile | — | Privacy purge is not reliable (SM-001, SM-002) |
| `POST /me/profile/cover/shuffle` | Session | Session user's profile | — | |
| `GET /me/export` | Session | Session user | — | `no-store`; no re-authentication (SM-019) |
| `DELETE /me` | Session | Session user | — | No re-authentication (SM-019) |
| `GET /public/profiles/:handle` | None | `mode != private`, user active, published version only, `publicContent()` filter | **None** | Should be internal only (SM-011, SM-015) |
| `GET /public/sitemap` | None | `indexed` and published and active only | **None** | Up to 50k rows, uncached (SM-015) |
| `GET /health`, `GET /health/live` | None | — | None | Readiness reveals database and Redis booleans (low) |

Web-only route: `POST /api/revalidate`, which needs a secret header (constant-time comparison) and is reachable from the internet (SM-023).

**Cross-account access:** no IDOR was found by code inspection. Every owner query derives the user ID from the server-side session, and draft reads and writes check the user ID or anonymous hash. Profile versions, handles, consents and audit records have no direct read or write routes; the export is scoped to the session user. There are no admin endpoints. **This must still be confirmed by the automated cross-user tests listed in the tracker.**

## 3. Findings summary

| Severity | Count | IDs |
|---|---|---|
| Critical | 1 | SM-001 |
| High | 5 | SM-002, SM-003, SM-004, SM-005, SM-043 (found during remediation) |
| Medium | 14 | SM-006 to SM-017, SM-034, SM-039 |
| Low | 17 | SM-018 to SM-030, SM-035 to SM-037, SM-040 |
| Informational | 6 | SM-031, SM-032, SM-033, SM-038, SM-041, SM-042 |
| **Total** | **43** | Full register: Appendix A. Remediation status: `REMEDIATION_TRACKER.md` |

**Confirmed vulnerabilities** (shown by code or configuration):
- privacy cache enforcement (SM-001, SM-002);
- OTP verify race (SM-003);
- spoofable client IP (SM-004);
- AI abuse path (SM-005);
- plaintext OTP in queue payloads and the committed dump (SM-006, SM-007);
- validation gap (SM-008);
- account email auto-publish (SM-009);
- email enumeration (SM-010);
- guessable handles (SM-011);
- health-check coupling and gaps (SM-012, SM-013);
- missing alarms (SM-014);
- unthrottled public endpoints (SM-015);
- the Low items SM-018 to SM-030.

**Potential risks** (need runtime confirmation):
- XSS through `javascript:` links (SM-008), which depends on React 19's URL handling;
- WAF false positives (SM-016);
- the performance hypotheses (SM-034 to SM-036, SM-038).

**Requires live AWS or GitHub verification:** SM-017, SM-032, and the final verification of SM-001, SM-002, SM-004, SM-012, SM-013, SM-014, SM-016, SM-023 and SM-024. See `AWS_DEPLOYMENT_VERIFICATION.md`.

## 4. Local versus AWS verification

| Can be reproduced and verified locally (Docker Compose plus two `next start` instances) | Needs a deployed AWS environment |
|---|---|
| SM-001 (two-instance ISR test), SM-002, SM-003, SM-005, SM-006, SM-008, SM-009, SM-010, SM-011 (code), SM-015, SM-018 to SM-022, SM-025 to SM-031 | SM-001 and SM-002 end to end through CloudFront; SM-004 (header chain); SM-012 and SM-013 (ECS behaviour); SM-014 (alarms); SM-016 (WAF); SM-017 (GitHub and IAM); SM-023, SM-024, SM-032; backup restore; rollback |

## 5. Proposed remediation order (summary; details in `REMEDIATION_TRACKER.md`)

1. **Prerequisites:** install the toolchain, `git init`, establish a green baseline, run the dependency audit.
2. **Phase A, hygiene:** remove `dump.rdb` (SM-007), add the test-DB guard (SM-029), add CI security tooling (SM-028).
3. **Phase B, Critical privacy:** a shared ISR cache handler plus an authoritative read-path privacy guard (SM-001), and a durable purge outbox with alerting (SM-002).
4. **Phase C, High:** atomic OTP verification and limits (SM-003 and SM-020), a trusted client IP (SM-004), AI abuse controls (SM-005), no plaintext OTP in Redis (SM-006).
5. **Phase D, data and privacy:** SM-008, SM-010, SM-025, SM-026, SM-030, plus the product decisions SM-009 and SM-011 and the legal items in SM-033.
6. **Phase E, reliability:** health checks, alarms and API surface (SM-012 to SM-015), plus the Low auth items.
7. **Phase F, performance:** measure first (PERFORMANCE_REPORT §5), then SM-034 to SM-038.
8. **Phase G, infrastructure and deployment:** WAF tuning, pipeline controls, least privilege (SM-016, SM-017, SM-024, SM-032), then the production-readiness assessment.

**Decisions needed from the owner before or during remediation:**
- Approve `git init` and the deletion of `dump.rdb`.
- Choose the SM-001 approach (recommended: Redis-backed shared cache handler plus a privacy-epoch guard) and the SLA for privacy changes (README says "about a minute").
- Decide on SM-009, whether to show the account email: recommend opt-in.
- Decide on SM-011, the handle format for link-only profiles.
- Decide on SM-026, whether claimed drafts should outlive 7 days.
- Bring SM-033 to legal review.
- Decide on SM-041, whether to use customer-managed KMS keys. Decide before launch, because changing the RDS key afterwards needs a snapshot and restore.

## 6. Coverage of the audit brief

This maps each area of the comprehensive audit brief to its result. "No issue" entries are backed by evidence in `SECURITY_FINDINGS.md`, under "Areas checked in the second pass with no new finding".

| Brief area | Result |
|---|---|
| A. Authentication and OTP | CSPRNG codes ✅; HMAC storage ✅ but plaintext copy in queue (SM-006); expiry ✅; atomic attempts ❌ (SM-003); replay: single-use, but not atomic (SM-020); a new code invalidates the old ✅ (lockout side effect, SM-022); enumeration ❌ (SM-010); distributed limits ✅ but IP spoofable (SM-004); 256-bit opaque sessions, SHA-256 only ✅; cookies ✅ (`__Host-` missing, SM-019); renewal cannot revive expired or revoked sessions ✅; no absolute lifetime (SM-019); fixation ✅ |
| B. CSRF and browser | Explicit single-origin allowlist ✅; missing Origin allowed (safe, given SameSite=Lax plus JSON content type) ✅; strict JSON content type ✅; no state-changing GET ✅; CSP has `'unsafe-inline'` (SM-008); Helmet acceptable ✅ |
| C. Authorisation and IDOR | All 18 routes enumerated (§2); ownership from the session everywhere ✅; no admin routes; mass assignment ✅. **Automated cross-user tests are still to be added** |
| D. Anonymous drafts | 256-bit token, hash stored, HttpOnly/Lax/Secure cookie ✅; ID alone grants nothing ✅; atomic claim ✅; expired drafts are not readable ✅ but are claimable or publishable (SM-025); cleanup removes claimed drafts after 7 days (SM-026) |
| E. Privacy and caching | **Critical** (SM-001), High (SM-002); handle enumeration (SM-011); RSC cache key (SM-032); API read path is authoritative and serves only the published version ✅ |
| F. XSS and sanitisation | No HTML or markdown rendering ✅; safe `dangerouslySetInnerHTML` ✅; unsafe URL schemes through the editor (SM-008) |
| G. AI gateway | Single gateway ✅; sanitiser on every path, including fallback ✅; bounded input ✅; timeout ✅; retries multiply (SM-005, SM-027); no spending limit (SM-005); stalled jobs skip the fallback (SM-026); no story logged ✅ |
| H. Redis and BullMQ | TLS, auth, private SG ✅; `noeviction` means OTP keys are never evicted ✅ (but memory pressure halts everything, Architecture §4.3); retention (SM-006); stalled and idempotency (SM-026); no timeouts in the API (SM-039); graceful shutdown ✅. Separate Redis **not** recommended yet (Architecture §4.3) |
| I. AWS | Private subnets, no public database or Redis ✅; ALB origin protection ✅; IAM scope (SM-024, SM-040); KMS (SM-041); health checks (SM-012, SM-013); alarms (SM-014); WAF (SM-016); deploy, state and role (SM-017, SM-024); no hard-coded secrets ✅ |
| J. Supply chain | **Not run**: `pnpm audit`, secret scan, SAST, image and Terraform scans need tools that are not installed (§1.7, SM-028) |
| Phase 3 (database and DPDP) | Parameterised queries ✅; `timestamptz` everywhere ✅; no money columns yet; FK and immutability gaps (SM-025); concurrency 500s (SM-020, SM-025); retention, processor and export questions for legal (SM-033); audit coverage (SM-042) |
| Phase 4 (performance) | **No baseline measured.** Hypotheses SM-034 to SM-038 and the measurement plan in `PERFORMANCE_REPORT.md` |
| Phase 5 (architecture, 12 questions) | Answered in `ARCHITECTURE_REVIEW.md` §2 and §4 and in the findings: ISR consistency ❌ (SM-001); invalidation reliability ❌ (SM-002); immediate privacy protection ❌ (SM-001); process isolation (SM-040); job idempotency (SM-026); Redis for OTP and queues (Architecture §4.3); pooling (SM-036); module boundaries ✅; shared as source of truth: partial (SM-008); BFF proxy exposes too much and adds an origin hop per visitor (SM-015, SM-034); rollback ❌ (SM-017); audit and metrics (SM-014, SM-042) |

## Appendix A — Complete finding register

Each row gives the root cause and business impact, with the regression test that must reproduce the finding. The full description, attack or failure scenario, evidence with line numbers, and remediation are in `SECURITY_FINDINGS.md`. SM-034 to SM-038 are in `PERFORMANCE_REPORT.md`.

| ID | Sev | Status | Component / location | Root cause | Business impact | Regression test |
|---|---|---|---|---|---|---|
| SM-001 | Critical | Confirmed | `web/app/[handle]/page.tsx:15`, `next.config.ts`, `api/worker.ts:25-43`, `ecs.tf:49` | ISR cache per task; revalidation reaches one task; no authoritative check on the read path | Withdrawn personal data stays public up to 24 h; DPDP and trust breach | Two web instances: public, then private, gives 404 on all within the SLA |
| SM-002 | High | Confirmed | `profiles.service.ts:35`, `queues.ts:17`, `worker.ts:58` | Purge is a best-effort async job, enqueued after commit; no outbox or alert | Same exposure even with one task; silent | Revalidate failure or Redis down does not expose the profile; alert emitted |
| SM-003 | High | Confirmed | `otp.service.ts:44-59`, `auth.controller.ts:33` | Non-atomic read-modify-write of attempts; verify endpoint unthrottled | Account takeover for any email | 50 concurrent wrong guesses give at most 5 evaluated |
| SM-004 | High | Confirmed | `app.ts:37`, `request.ts:6` | `trustProxy: true` trusts client-supplied `X-Forwarded-For` | Per-IP limits void; forged consent IPs | Spoofed `X-Forwarded-For` ignored |
| SM-005 | High | Confirmed | `drafts.controller.ts:17-21`, `drafts.service.ts:249-251`, `ai-gateway.ts:25` | Limits keyed to client-controlled identifiers; no global budget | Unbounded AI spend; drafting outage | Cookie-less spoofed spam limited; budget cap enforced |
| SM-006 | Medium | Confirmed | `otp.service.ts:40`, `queues.ts:17`, `email.ts:38` | Code placed in the job payload; long job retention; subject logged | OTP hashing bypassed by anyone with Redis access | No code value in Redis or logs |
| SM-007 | Medium | Confirmed | `dump.rdb` (root) | Local Redis persistence wrote into the repo; not ignored | Leak of codes, emails and IPs if shared | CI rejects `*.rdb` |
| SM-008 | Medium | Confirmed / Potential XSS | `shared/schema.ts:9-14,37,39`, `ProfileView.tsx:61,68,82` | Human-input path validates length only; CSP allows inline script | Possible stored XSS against signed-in visitors; unsafe links | Bad schemes rejected (unit, API, e2e) |
| SM-009 | Medium | Confirmed | `profiles.service.ts:54`, `schema.ts:49` | Account email injected as contact email; visible by default | Unconsented public email disclosure | No public email without opt-in |
| SM-010 | Medium | Confirmed | `auth.controller.ts:38-40` | Account-existence check runs before the code check | Reveals who uses Super Me | Same response for known and unknown emails |
| SM-011 | Medium | Confirmed | `shared/handle.ts:18-23` | Low-entropy `Math.random` suffix; no 404 throttling | Unlisted profiles discoverable | Entropy test; enumeration rate-limited |
| SM-012 | Medium | Confirmed | `edge.tf:57` | Web liveness check routed to the API readiness probe | Database blip becomes a full outage | API down, and web health check and cached pages still OK |
| SM-013 | Medium | Confirmed | `ecs.tf:77-103` | ECS ignores Dockerfile `HEALTHCHECK`; no task health check | Hung API or worker goes undetected | Worker heartbeat fails when Redis is closed |
| SM-014 | Medium | Confirmed | `monitoring.tf` | Alarms cover infrastructure only, not app or queue signals | Failures noticed by users, not operators | Forced staging failure raises an alarm |
| SM-015 | Medium | Confirmed | `next.config.ts:57`, `edge.tf:149-158` | Catch-all rewrite exposes internal routes; `/api/*` uncached | Database load amplification and DoS | `/api/v1/public/*` unreachable from the browser |
| SM-016 | Medium | Potential | `edge.tf:229-276` | Rate rule includes polling; CRS defaults unchecked | Legitimate users blocked | Staging single-IP load test |
| SM-017 | Medium | Live verification | `deploy.yml:7,49,66` | Apply without plan review; environment rules and role outside the repo | Unreviewed production changes; no rollback | Deploy and rollback rehearsal |
| SM-018 | Low | Confirmed | `turnstile.service.ts:13-22` | Catch-all fail-open; response fields not checked | Bot check bypassed during incidents | Mocked 5xx and hostname mismatch |
| SM-019 | Low | Confirmed | `session.service.ts:316-318`, `cookies.ts:4` | Sliding expiry with no absolute cap | Stolen token valid indefinitely | Old session rejected |
| SM-020 | Low | Confirmed | `otp.service.ts:45,58`, `auth.service.ts` | Non-atomic consume; plain insert of the user | Duplicate sessions; 500s | Parallel correct codes give one 200 and no 500 |
| SM-021 | Low | Confirmed | `otp.service.ts:27`, `app.ts:43` | One secret for two purposes; no rotation design | Rotation breaks OTPs; wider blast radius | Previous-key verification works |
| SM-022 | Low | Confirmed | `otp.service.ts:35-38` | Single active code per email; global per-email cap | Targeted sign-in denial | Victim's earlier code still valid |
| SM-023 | Low | Confirmed | `web/app/api/revalidate/route.ts`, `edge.tf:149` | Internal endpoint exposed by the `/api/*` behaviour | Secret brute-force surface | Public request gives 403 |
| SM-024 | Low | Confirmed | `ecs.tf:114`, `api/Dockerfile:22`, workflows | Shared role; no scan gate; tag-pinned Actions; unchecked download | Supply-chain and privilege exposure | Plan review; CI scan gate |
| SM-025 | Low | Confirmed | `0000_init.sql:65`, `profiles.service.ts:40-67` | Constraints live in app logic only; check-then-insert | Integrity drift; 500s under concurrency | Concurrent publish gives 200 or 409; version UPDATE raises |
| SM-026 | Low | Confirmed | `drafts.service.ts:256`, `worker.ts:45-50`, `jobs/drafts.ts` | Fixed expiry; no stuck-job sweeper; stalled failure skips fallback | Lost drafts; endless spinner | Stuck draft recovered |
| SM-027 | Low | Confirmed | `shared/prompt.ts:9,50,55` | Nested schema not strict; unescaped delimiters | Weaker prompt-injection resistance (output still sanitised) | Injection and malformed-output tests |
| SM-028 | Low | Confirmed | `package.json:11`, `ci.yml` | No linter or security tooling configured | Regressions and vulnerabilities undetected | CI fails on a seeded secret or vulnerability |
| SM-029 | Low | Confirmed | `api/test/api.test.ts:52` | Test reset trusts an environment URL | Accidental wipe of a real database | Setup aborts on a non-test URL |
| SM-030 | Low | Confirmed | `create-flow.tsx:59`, `Header.tsx:27` | Sign-out does not clear draft storage | Story exposed on shared devices | Key gone after sign-out |
| SM-031 | Info | Confirmed | `sentry.ts`, app-wide | Sentry dependency missing; no ID propagation | Slow incident triage | `request_id` end to end |
| SM-032 | Info | Live verification | `edge.tf:111,144` | Managed cache policy versus Next.js `Vary` headers | Possible wrong-variant responses | Staging `RSC` header test |
| SM-033 | Info | Legal review | `profiles.service.ts:155-165`, prompts | Retention and processor decisions not made | Compliance uncertainty | Per legal decision |
| SM-034 | Medium | Potential | `profile-chrome.tsx:12` | Owner check on every visitor view | Origin cost and latency scale with visitors | Origin requests per view, before and after |
| SM-035 | Low | Potential | `create-flow.tsx:65-73` | Fixed 900 ms polling | Database load; WAF blocks | Database queries per second under N flows |
| SM-036 | Low | Potential | `worker.ts` pool 5, `client.ts` | Pool smaller than worker concurrency | Job latency under burst | Pool wait time |
| SM-037 | Low | Confirmed | `profiles.service.ts:83-86`, `worker.ts:45-50` | No retention; unbounded deletes | Storage growth; lock spikes | `EXPLAIN` plus growth metrics |
| SM-038 | Info | Confirmed | `ecs.tf:239-250` | CPU-only scaling | Backlog not scaled | Scale-out test |
| SM-039 | Medium | Confirmed config | `infra.module.ts:17`, `db/client.ts`, `app.ts`, `server-api.ts` | No finite timeouts or retries on dependencies | Blips become prolonged outages | Redis or Postgres down gives fast 503 |
| SM-040 | Low | Confirmed | `ecs.tf:52-55,72,93`, `iam.tf:30-41` | API and worker share role and secrets | Larger blast radius of API compromise | IAM simulation on staging |
| SM-041 | Info | Confirmed | `data.tf`, `secrets.tf`, `ecs.tf:25`, `monitoring.tf` | AWS-managed keys only | Limited key-access control | Plan review |
| SM-042 | Info | Confirmed | `audit.service.ts`, callers | Audit added for 4 events only; best-effort | Weak incident forensics | One audit row per action |
| SM-043 | High | Confirmed (local) | `next.config.ts` rewrites, `apps/web/Dockerfile`, `deploy.yml:39-40` | Rewrite destination fixed at build time; image built without `API_INTERNAL_URL` | All browser API calls fail in production | Routes-manifest destination check; deploy smoke test |
