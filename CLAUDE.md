# CLAUDE.md --- Super Me Engineering, Security & Production Readiness

This document is the authoritative working agreement for Claude Code in
the Super Me repository. Read it before inspecting, editing, testing, or
deploying the project.

## 1. Project context

Super Me is a personal profile builder. A user describes themselves in a
few lines; AI turns that input into a structured profile; the user
verifies their email with a one-time code; then publishes a profile at a
single link with a chosen privacy level.

The repository is an existing TypeScript monorepo. It is not a
greenfield project. Preserve its working features and architecture
unless an evidence-based change is approved.

### Existing repository layout

``` text
apps/web         Next.js frontend: UI, create flow, dashboard, editor, public profiles
apps/api         NestJS HTTP API and BullMQ worker (separate entry points)
packages/shared  Zod schemas, DTO types, AI prompt, sanitizer, offline drafter, handle rules, cover generator
packages/db      Drizzle schema, SQL migrations, migration script
infra/terraform  AWS infrastructure, separate workspace per environment
```

### Existing technology stack

  -----------------------------------------------------------------------
  Area                                Current technology
  ----------------------------------- -----------------------------------
  Monorepo                            pnpm 10 workspaces

  Runtime                             Node.js 22

  Language                            TypeScript 5.9, ESM

  Web                                 Next.js 16 App Router, React 19,
                                      standalone output

  Web styling                         Plain CSS; no Tailwind

  Icons                               lucide-react

  API                                 NestJS 12, Fastify 5

  Fastify plugins                     `@fastify/cookie`,
                                      `@fastify/helmet`

  Jobs                                BullMQ 6, Redis 7, ioredis

  Database                            PostgreSQL 17

  ORM                                 Drizzle ORM and drizzle-kit

  Validation                          Zod 4, shared by web and API

  AI                                  Anthropic SDK; `claude-haiku-5-5`
                                      default; structured `save_profile`
                                      tool call

  AI fallback                         Rule-based offline drafter when no
                                      API key is configured

  Email                               Amazon SES v2; console transport
                                      for local development

  Bot protection                      Cloudflare Turnstile and AWS WAF

  Observability                       Optional Sentry, CloudWatch, SNS

  Tests                               Vitest, Playwright

  Infrastructure                      Terraform on AWS `ap-south-1`

  AWS services                        ECS Fargate ARM64, RDS,
                                      ElastiCache, ALB, CloudFront,
                                      Secrets Manager, ECR, Route 53

  CI/CD                               GitHub Actions; CI workflow and
                                      OIDC-based deployment workflow
  -----------------------------------------------------------------------

Do not silently replace these technologies with the stack described in
generic templates. In particular, do not introduce Prisma, NestJS
Express, Tailwind, a different ORM, or a different cloud platform.

## 2. Product and architecture invariants

Preserve and verify these design decisions:

1.  `packages/shared` is the single source of truth for shared schemas,
    DTOs, validation contracts, sanitisation and shared rules.
2.  Dependency direction is `web -> shared` and `api -> db -> shared`.
    Avoid circular dependencies.
3.  The browser calls same-origin `/api/v1/*` routes. Next.js rewrites
    proxy requests to the internal API. Do not make the browser call the
    API's private origin directly.
4.  The API and worker are separate processes/entry points built from
    the same codebase.
5.  The API is a modular NestJS application with Infra, Auth, Drafts and
    Profiles modules, plus any existing modules discovered in the
    repository.
6.  PostgreSQL is the durable source of truth. Redis supports ephemeral
    authentication/rate-limit data and BullMQ queues according to the
    existing design.
7.  AI calls go through one gateway. Model output is untrusted and must
    be validated and sanitised.
8.  Public profile reads may use ISR and CloudFront caching only when
    privacy and cache-safety guarantees are proven.
9.  Profile publication uses immutable profile versions. Preserve
    version history and audit semantics.
10. Anonymous drafts are owned by a secure anonymous token and can be
    claimed by an authenticated account only through a safe, atomic
    process.
11. Production infrastructure changes are managed through Terraform and
    GitHub Actions. Do not make undocumented manual changes in AWS.

## 3. Primary mission

Improve the existing application until it is demonstrably secure,
reliable, performant, maintainable and ready for a controlled AWS
production launch.

Work in this order:

1.  Evidence-based read-only audit.
2.  Critical security remediation.
3.  High-priority security remediation.
4.  Data integrity and privacy remediation.
5.  Reliability and architecture remediation.
6.  Measured performance optimisation.
7.  Infrastructure hardening and deployment verification.
8.  Production-readiness assessment.

Do not treat a clean static-analysis report as proof that the
application is secure. Verify security properties through code
inspection and tests.

## 4. Non-negotiable operating rules

### Protect existing work

-   Inspect `git status`, current branch and uncommitted changes before
    editing.
-   Never discard, overwrite, reset, stash-pop over, or clean user
    changes.
-   Do not run destructive Git commands.
-   Do not commit, push, merge, or force-push unless explicitly
    requested.
-   Do not assume this folder has Git history; verify it.
-   Keep changes focused and review the diff after each task.

### Protect data and infrastructure

-   Never run destructive database commands against staging or
    production.
-   Never drop, truncate, rewrite or bulk-delete data without explicit
    approval and a tested recovery plan.
-   Do not modify applied SQL migrations. Add a new migration.
-   Do not run `terraform apply`, destroy, import, state mutation, or
    production deployment without explicit approval.
-   Do not rotate production credentials or change DNS, WAF, ALB,
    CloudFront, RDS or ElastiCache settings without approval.
-   Do not run intrusive security scans against production. Use a
    controlled test environment.
-   Never expose secrets, OTPs, session tokens, personal profile content
    or private user data in logs or reports.

### Evidence and honesty

-   Every finding must cite the actual file, symbol, configuration or
    test evidence.
-   Distinguish confirmed vulnerabilities from potential risks and items
    requiring live AWS verification.
-   Do not claim a fix is complete until a regression test or other
    appropriate verification has passed.
-   Do not claim tests, scans, deployments or backups were successful
    unless they were actually run and their result observed.
-   If a check cannot be run, state why and what remains unverified.
-   Do not invent performance baselines or claim improvements without
    measurements.

### Change management

-   Do not rewrite the application from scratch.
-   Do not introduce microservices or new infrastructure without
    measured justification.
-   Do not upgrade every dependency indiscriminately.
-   Do not change product behaviour, privacy semantics, API contracts or
    database semantics without documenting compatibility and impact.
-   For high-risk changes, present the plan and wait for approval.
-   Prefer small, reversible changes with focused tests.

## 5. Required audit workflow

### Stage 0 --- Repository reconnaissance

Before changing code:

1.  Read this file and any nested `CLAUDE.md` instructions.
2.  Inspect repository tree, package manifests, lockfile and workspace
    configuration.
3.  Inspect Git status and branch, if Git metadata exists.
4.  Identify web, API, worker, migration and Terraform entry points.
5.  Identify environment variable names without printing their secret
    values.
6.  Inspect Dockerfiles, Compose files and GitHub Actions.
7.  Identify existing tests, scripts and documented setup commands.
8.  Run safe baseline checks where practical: install consistency, lint,
    typecheck, unit tests and build.
9.  Record unavailable checks and prerequisites.

Do not edit application code during this stage.

### Stage 1 --- Read-only audit

Inspect the entire relevant codebase and produce:

``` text
docs/audit/INITIAL_AUDIT_REPORT.md
docs/audit/SECURITY_FINDINGS.md
docs/audit/PERFORMANCE_REPORT.md
docs/audit/ARCHITECTURE_REVIEW.md
docs/audit/REMEDIATION_TRACKER.md
```

For every finding record:

-   Unique finding ID.
-   Severity: Critical, High, Medium, Low or Informational.
-   Status: Confirmed, Potential or Requires live-environment
    verification.
-   Affected component and exact file/symbol/line where possible.
-   Evidence and explanation.
-   Realistic attack, failure or load scenario.
-   Impact on users, data, availability or cost.
-   Recommended remediation.
-   Regression test required.
-   Whether production configuration or AWS access is needed.

Do not begin broad remediation until the audit report has been presented
for review. If an immediately exploitable Critical issue is found, stop
and clearly alert the owner before making a risky change.

## 6. Security requirements and audit checklist

### 6.1 Authentication and email OTP

Inspect OTP generation, storage, delivery, verification, resend and
expiry.

Verify: - OTPs use a cryptographically secure random generator. - Only a
keyed HMAC or comparably safe verifier is stored; never plaintext
OTPs. - HMAC keys are protected and rotated through a documented
process. - OTP expiry is enforced server-side. - Verification attempts
are bounded and updated atomically. - OTPs are single-use and
replay-resistant. - Issuing a new OTP invalidates the previous one. -
Resend endpoints have distributed rate limits and cooldowns. - Email
enumeration is avoided through consistent responses and timing where
practical. - Concurrent verification requests cannot both succeed. - SES
errors do not leak account existence or internal details. - OTP values
never appear in logs, traces, analytics or error reports.

Test expiry, replay, brute force, resend races, concurrent verification
and Redis failure.

### 6.2 Session security and cookies

Inspect session creation, token generation, hashing, lookup, renewal,
logout and revocation.

Verify: - Session tokens are generated with cryptographically secure
randomness and sufficient entropy. - Raw session tokens are not stored
in PostgreSQL. - Stored token hashes are compared safely. - Cookie
settings are correct: `HttpOnly`, `Secure` in production, appropriate
`SameSite`, path and domain. - Session expiry and renewal are enforced
server-side. - Revoked and expired sessions cannot be reused. - Session
renewal does not create an unbounded lifetime. - Logout invalidates the
server-side session. - Session fixation and token substitution are
prevented. - Browser storage does not contain session secrets.

### 6.3 CSRF and browser protections

Inspect the Fastify `onRequest` CSRF hook and Next.js proxy/rewrite
behaviour.

Verify: - Trusted origins are an explicit allowlist. - Missing,
malformed and untrusted Origin headers are handled safely for
state-changing browser requests. - Unsafe HTTP methods cannot change
state through GET or HEAD. - Content-Type validation is strict where
JSON is required. - SameSite cookies are defence in depth, not the only
CSRF control. - The proxy cannot be used to reach arbitrary internal
destinations. - Forwarded headers are trusted only from known
infrastructure. - CORS is not unnecessarily permissive. - Helmet headers
and CSP are compatible with the application and correctly deployed.

Test cross-origin form posts, fetch requests, missing Origin, spoofed
forwarded headers and state-changing GET routes.

### 6.4 Authorisation, ownership and IDOR

Enumerate all API routes and document their authentication and
authorisation requirements.

Verify ownership and permission checks for: - Drafts. - Profiles. -
Profile versions. - Handles. - Account claiming. - Consent records. -
Audit records. - Any administrative or maintenance endpoints.

Attempt cross-account access by changing IDs, handles, tokens and
request fields in a controlled test environment.

Enforce authorisation in the backend service layer. Frontend hiding is
not access control. Never trust client-supplied owner IDs, account IDs,
role names or publication status.

### 6.5 Anonymous drafts and account claiming

Verify: - Anonymous ownership tokens are unpredictable and high
entropy. - Only a verifier/hash is stored where the design permits. -
Ownership cookies have secure attributes and limited scope. - Draft IDs
alone do not grant access. - Every read, update, delete and claim checks
ownership. - Claiming is atomic and transactional. - Concurrent claims
cannot assign one draft to multiple accounts. - Expired or
already-claimed drafts cannot be claimed again. - Cleanup jobs cannot
delete active drafts or drafts involved in a claim transaction.

### 6.6 Profile privacy and cache safety --- highest priority

Treat privacy as an authorisation property, not a cache-invalidation
feature.

Inspect: - Public, unlisted and private profile semantics. - API read
paths. - Next.js `app/[handle]/page.tsx`. - ISR settings and cache
tags. - Next.js cache storage and cache-handler configuration. -
CloudFront cache behaviours and policies. - Cache-Control and surrogate
headers. - Worker revalidation and CloudFront invalidation jobs. -
Failure handling, retries and observability for invalidation.

Required properties: - Private profiles are never returned to
unauthorised visitors. - Unlisted profiles are not exposed through
discovery, listing or search endpoints. - Public pages return only
explicitly publishable fields. - Draft or unpublished content is never
rendered publicly. - A privacy downgrade must not leave stale public
content accessible. - A failed or delayed invalidation must not bypass
current privacy rules. - Authenticated, private or personalised
responses are never stored in a shared public cache. - Cache keys cannot
be manipulated to bypass privacy checks. - Multiple Next.js ECS tasks do
not serve inconsistent profile versions without a documented consistency
strategy.

Design a fail-safe privacy transition. Where necessary, use an
authoritative privacy check or a revocation mechanism that protects the
read path before asynchronous cache invalidation completes. Do not
assume CloudFront invalidation alone is immediate authorisation
enforcement.

Create automated tests for public-to-private, private-to-public,
unpublish, handle change, stale ISR data, invalidation failure and
concurrent reads during a privacy change.

### 6.7 XSS and content sanitisation

Inspect user input, AI-generated content, markdown/HTML rendering,
profile URLs, cover generation and any use of `dangerouslySetInnerHTML`.

Verify: - Sanitisation uses a maintained allowlist-based library. -
Sanitisation is applied consistently at the correct trust boundary. -
Output is encoded for its rendering context. - Unsafe URL protocols and
malformed URLs are rejected. - SVG and HTML cannot introduce script
execution. - AI output is treated as untrusted. - CSP provides
meaningful defence in depth.

Test script tags, event handlers, SVG payloads, encoded payloads, CSS
injection and unsafe URL schemes.

### 6.8 AI gateway and prompt safety

The AI gateway is the only module allowed to call Anthropic.

Verify: - Provider calls cannot be made directly from controllers or
workers outside the gateway. - Inputs have sensible length and content
limits. - Prompt injection is considered; user content is clearly
separated from trusted instructions. - The `save_profile` tool schema is
strict. - Tool arguments are parsed and validated using shared Zod
schemas. - Unknown fields and invalid values are rejected or safely
handled. - Every model output passes through `sanitizeDraft`. - The
offline/rule-based drafter follows the same validation and sanitisation
path. - Timeouts, bounded retries and provider error handling exist. -
Jobs are idempotent and duplicate executions do not create duplicate
drafts. - Token counts, latency and model/prompt versions are recorded
without logging unnecessary personal content. - Per-user, per-IP and
global usage/cost limits are considered. - Provider keys are obtained
from secure configuration and never logged.

Test prompt injection, malformed tool output, oversized input, provider
timeout, rate limit, duplicate job and fallback behaviour.

### 6.9 Redis and BullMQ

Inspect Redis topology, TLS/authentication, network access, memory
policy, persistence, client configuration and queue settings.

Verify: - Redis is not publicly exposed. - TLS and authentication are
enabled where supported by the deployed service. -
OTP/session/rate-limit keys have deliberate TTLs and cannot silently
disappear due to an unsuitable eviction policy. - Queue persistence and
recovery meet the job reliability requirements. - Job processors are
idempotent. - Retries use bounded attempts and appropriate backoff. -
Permanent failures are observable. - Stalled jobs are handled. - Queue
retention is bounded. - Worker concurrency respects database and
provider limits. - Workers handle SIGTERM and close Redis/database
connections gracefully. - Queue payloads do not contain unnecessary
sensitive personal data.

Determine whether authentication state and BullMQ queue data need
separate Redis deployments or isolated configurations. Recommend
separation only with evidence and cost/operational impact.

### 6.10 API and Fastify security

Review every controller, service, pipe, hook, interceptor and exception
filter.

Verify: - All inputs are validated at the API boundary. - Shared Zod
contracts are used consistently. - Unknown or dangerous fields cannot be
mass-assigned. - Request body, header, query and path sizes are
bounded. - Rate limiting is distributed across API tasks. - Error
responses consistently use `{ error: { code, message } }`. - Internal
stack traces and secrets are not returned. - Security-sensitive routes
have appropriate throttling. - Health endpoints do not reveal sensitive
infrastructure details. - File uploads, if present, enforce size/type
limits and safe storage. - Logs include request correlation IDs without
sensitive data.

### 6.11 AWS and Terraform security

Review Terraform source and state configuration without exposing state
secrets.

Inspect: - VPC and subnet layout. - Route tables and NAT/internet
paths. - ECS task and execution roles. - IAM policy scope. - RDS
encryption, subnet group, backups and public accessibility. -
ElastiCache encryption, authentication and network restrictions. - ALB
ingress and origin restrictions. - CloudFront origin protection, cache
policies and TLS. - WAF rules and rate-based controls. - Secrets Manager
access and rotation options. - ECR image scanning and image
provenance. - KMS key policies. - CloudWatch log retention and alarms. -
SNS notification paths. - Terraform state encryption, access control and
locking.

Verify that direct ALB access cannot bypass CloudFront protections.
Treat a secret origin header as one layer of defence, not the sole
control. Ensure it is not exposed in browser responses, logs or public
configuration.

Do not run Terraform apply/destroy or modify live AWS resources without
explicit approval.

### 6.12 Dependencies and software supply chain

Use the repository's package manager and lockfile.

Review: - `pnpm audit` or an equivalent supported scanner. - Direct and
transitive dependency advisories. - Deprecated packages. - Package
lifecycle scripts. - Lockfile integrity. - Secret scanning. - Static
analysis. - Docker image scanning. - Terraform security scanning.

Upgrade selectively. Check Node 22, TypeScript, ESM, NestJS, Fastify and
plugin compatibility. Run tests and builds after upgrades.

## 7. Database and data integrity

Inspect Drizzle schema, SQL migrations, indexes, transactions and query
patterns.

Verify: - Foreign keys and uniqueness constraints enforce important
invariants. - Profile version immutability is enforced by application
logic and, where appropriate, database constraints. - Handle history and
redirects are consistent. - Draft ownership and account claims are
transaction-safe. - Consent and audit events are durable and
tamper-resistant within the application's threat model. - Cleanup
operations are bounded and safe. - Query values are parameterised. -
Pagination is stable and bounded. - Timestamps use a consistent UTC
strategy. - Precision-sensitive values use suitable PostgreSQL numeric
types. - Connection limits account for all ECS API and worker tasks. -
Indexes are supported by actual query patterns.

Use `EXPLAIN (ANALYZE, BUFFERS)` in a safe environment. Do not add
indexes blindly. Never modify an applied migration; create a forward
migration and document compatibility and rollback considerations.

Review DPDP Act-related technical controls: data minimisation,
purpose/consent records, retention, correction, deletion, export where
applicable, auditability and third-party processing. Flag legal
interpretations for qualified legal review; do not claim compliance
based only on code.

## 8. Performance and reliability audit

Measure before optimising. Establish reproducible baselines for
representative flows.

### Web and CDN

-   Next.js server rendering and ISR behaviour.
-   Bundle size and client JavaScript.
-   Hydration and browser performance.
-   Image and font delivery.
-   CloudFront cache hit ratio and origin traffic.
-   Revalidation and invalidation latency.
-   Cache consistency across ECS tasks.

### API

-   p50, p95 and p99 latency by route.
-   Throughput and error rates.
-   Fastify serialisation and validation cost.
-   Database round trips.
-   Request/response size.
-   Memory and event-loop pressure.

### PostgreSQL

-   Slow queries and execution plans.
-   Missing or redundant indexes.
-   N+1 patterns.
-   Connection exhaustion.
-   Lock waits and long transactions.
-   Audit log growth and cleanup.

### Redis and queues

-   Memory and connections.
-   Queue wait and processing time.
-   Failed/retried/stalled jobs.
-   Worker concurrency and throughput.
-   Redis latency and availability.

### AI and email

-   Model latency and token usage.
-   Cost per generated profile.
-   Retry and fallback rate.
-   SES delivery failures and throttling.
-   Duplicate notifications.

### ECS

-   CPU/memory utilisation.
-   Task startup and health-check behaviour.
-   Scaling thresholds.
-   Graceful termination.
-   Deployment stability.

Do not optimise based on guesswork. Document the measured bottleneck,
change, test method and before/after results. Use realistic, authorised
load tests in staging.

## 9. Observability and incident readiness

Review or implement: - Structured JSON logs. - Request and job
correlation IDs. - API latency and error metrics. - Database connection
and query metrics. - Redis health and memory. - Queue depth, age and
failure counts. - AI latency, token use and cost. - SES send failures. -
ECS task health and resource alarms. - ALB and CloudFront error
metrics. - WAF blocked-request metrics. - Sentry PII scrubbing. -
CloudWatch alarms and SNS notifications.

Never log OTPs, raw session tokens, secrets, full private profile
content or unnecessary personal information.

Document alert ownership, severity and first-response actions.

## 10. Testing requirements

Use the existing test stack: Vitest and Playwright. Add tools only when
a clear gap exists.

Required regression coverage includes:

### Authentication

-   Invalid, expired and reused OTP.
-   Too many attempts.
-   Resend invalidation.
-   Concurrent verification.
-   Session expiry, renewal and revocation.
-   Logout.

### Authorisation

-   Unauthenticated access.
-   Cross-user draft/profile access.
-   IDOR through IDs and handles.
-   Privilege escalation.
-   Concurrent account claiming.

### Privacy and caching

-   Public, unlisted and private access.
-   Public-to-private transition.
-   Private-to-public transition.
-   Unpublish.
-   Stale ISR response.
-   Failed/delayed invalidation.
-   Multiple web tasks/cache consistency.
-   No private response in shared cache.

### AI and jobs

-   Prompt injection.
-   Invalid structured output.
-   Sanitisation.
-   Timeout and provider throttling.
-   Bounded retry.
-   Fallback.
-   Duplicate job execution.
-   Worker interruption and recovery.

### Operations

-   Redis interruption.
-   Database interruption.
-   Graceful worker shutdown.
-   Migration failure handling.
-   Backup restoration.
-   Deployment rollback.

Use isolated test data and a test database. Never point destructive
tests at production.

## 11. Infrastructure and deployment safeguards

The intended AWS architecture uses: - Region `ap-south-1`. - ECS Fargate
ARM64 services: web, API and worker. - A one-off migration task. - RDS
PostgreSQL. - ElastiCache Redis. - ALB and CloudFront. - Secrets
Manager, ECR, Route 53, WAF, CloudWatch and SNS.

Verify the actual Terraform implementation rather than assuming the
intended architecture is deployed.

Deployment requirements: - CI runs install consistency, lint, typecheck,
tests and builds. - Images are built reproducibly for ARM64. - Images
are scanned and tagged immutably. - GitHub Actions uses OIDC rather than
long-lived AWS keys. - IAM permissions are limited to required
deployment actions. - Migrations are a controlled one-off task. -
Migration compatibility with old and new application versions is
considered. - ECS rollout health is verified. - Smoke tests run after
deployment. - Rollback steps are documented and tested. - Production
deployment requires an explicit manual approval/workflow. - Secrets are
never passed as build arguments or embedded in images.

Do not deploy simply because a workflow file exists. Verify the
workflow's actual permissions, conditions, environments and commands.

## 12. Performance acceptance and production readiness

Do not invent universal latency targets. Establish an agreed workload
and environment, then record p50/p95/p99, throughput, error rate,
resource use and cost.

Minimum release gates: - No unresolved Critical security findings. - No
unresolved High findings without a documented, explicitly accepted risk
exception. - No confirmed cross-account access. - No private profile
exposure through API, Next.js, ISR or CloudFront. - OTP and session
controls pass abuse and concurrency tests. - AI output is validated and
sanitised on every path, including fallback. - Critical jobs are
idempotent and recoverable. - No known critical dependency
vulnerability. - Database backups and restoration are verified. -
Monitoring and actionable alerts are configured. - Deployment and
rollback are documented. - All critical regression tests pass. -
Remaining risks and live-AWS verification gaps are explicitly
documented.

## 13. Required documentation

Maintain these files:

``` text
docs/audit/
  INITIAL_AUDIT_REPORT.md
  SECURITY_FINDINGS.md
  PERFORMANCE_REPORT.md
  ARCHITECTURE_REVIEW.md
  REMEDIATION_TRACKER.md
  PRODUCTION_READINESS.md
  AWS_DEPLOYMENT_VERIFICATION.md
```

Update the relevant report after each remediation. Keep a finding's
status accurate: Open, In Progress, Fixed --- Pending Verification,
Verified Fixed, Accepted Risk or Not Applicable.

For each fix record: - Finding ID. - Root cause. - Files changed. -
Migration/infrastructure impact. - Regression test added. - Commands
executed. - Actual results. - Remaining risk.

## 14. How Claude must execute tasks

For every task:

1.  Read this document and applicable nested instructions.
2.  Inspect relevant code and existing patterns before editing.
3.  Check Git status and preserve user changes.
4.  Explain the proposed change and risk level.
5.  Ask for approval when the change is destructive,
    production-impacting, security-sensitive or changes product
    semantics.
6.  Implement a small, focused change.
7.  Add regression tests.
8.  Run relevant formatting, lint, typecheck, unit, integration,
    end-to-end and build checks.
9.  Inspect the complete diff for unrelated changes, secrets, debug code
    and regressions.
10. Update documentation and the remediation tracker.
11. Report exactly what changed, what was tested, what passed, what
    failed and what remains unverified.

Do not combine unrelated remediation items into one large refactor. Do
not silently skip failing tests.

## 15. First task in this repository

Start with **Stage 0 and Stage 1 only**:

-   Perform repository reconnaissance.
-   Establish safe baseline checks.
-   Complete the read-only security, performance, architecture and
    infrastructure audit.
-   Create all required audit documents.
-   Prioritise findings by severity and exploitability.
-   Identify which findings can be verified locally and which require a
    deployed AWS environment.
-   Present a phased remediation plan with dependencies and regression
    tests.

Do not modify application code, database migrations, Terraform resources
or deployment workflows during the initial audit. Do not deploy
anything.

After presenting the audit and remediation plan, wait for approval
before beginning remediation.

## 16. Final principle

The goal is not to make the code look more sophisticated or to replace
working components. The goal is to make Super Me safe for real users and
reliable in production through evidence-based changes, measurable
improvements, regression tests and controlled deployment.
