# Super Me — Architecture Review (Stage 1)

Audit date: 2026-12-06. Read-only.

## 1. As-built architecture

```
Browser ──HTTPS──► CloudFront (WAF) ──HTTPS + x-origin-verify──► ALB (public subnets, CloudFront prefix list only)
                                                                    │
                                                                    ▼
                                                        Next.js "web" (ECS Fargate ×2..10)
                                                         │  ISR cache: local to each task
                                                         │  /api/v1/* rewrite ─────────────┐
                                                         │  /api/revalidate (secret)       │
                                                         ▼                                 ▼
                                               API "api" (NestJS/Fastify, ECS ×2..10, Service Connect http://api:4000)
                                                         │                 │
                                                         ▼                 ▼
                                                 RDS PostgreSQL 17    ElastiCache Redis 7 (TLS, auth, noeviction)
                                                         ▲                 │  OTP codes, rate limits, BullMQ
                                                         │                 ▼
                                               Worker "worker" (same image, ECS ×1)
                                                 ├─ drafts      → AiGateway → Anthropic API (or local drafter)
                                                 ├─ email       → SES v2
                                                 ├─ revalidate  → http://web:3000/api/revalidate (ONE task) + CloudFront invalidation
                                                 └─ maintenance → hourly delete of expired drafts and sessions
One-off "migrate" task (same image) runs drizzle migrations before rollout.
```

Codebase layout: `apps/web`, `apps/api` (with the `main.ts` and `worker.ts` entry points), `packages/shared` and `packages/db`. Dependency direction: `web → shared`, `api → db → shared`, `api → shared`. **No cycles were found:** `db` imports only types from `shared`, and `shared` imports nothing internal.

## 2. Invariant compliance (CLAUDE.md §2)

| # | Invariant | Verdict | Evidence or notes |
|---|---|---|---|
| 1 | `shared` is the single source of truth for schemas and sanitisation | **Partial** | Request and DTO schemas are shared. However, user-entered content is validated by `ProfileContentSchema` (lengths only), while AI output passes through the stricter `sanitizeDraft`. That makes two validation strengths for the same data (SM-008). |
| 2 | Dependency direction, no cycles | Holds | Workspace manifests and imports checked. |
| 3 | Browser uses same-origin `/api/v1/*`; no direct API calls | Holds, but too broad | The rewrite exposes the **whole** API, including `/public/*` and `/health`, which only the web server needs (SM-015, SM-011). |
| 4 | API and worker are separate entry points | Holds | `dist/main.js` and `dist/worker.js`. The worker does not use Nest DI; it builds its own database pool, Redis client and AiGateway (acceptable, but not covered by the API's shutdown and DI tests). |
| 5 | Modular NestJS: Infra, Auth, Drafts, Profiles | Holds | `app.module.ts`. `ProfilesModule` holds both the owner (`me`) and public controllers. `AuthModule` is `@Global`. |
| 6 | Postgres is durable truth; Redis is ephemeral auth, rate-limit and queue data | Holds, with risk | One Redis serves OTP, rate limits and BullMQ with `noeviction`, so memory pressure from any one of them stops all three (§4.3). Queue jobs carry plaintext OTP codes (SM-006). |
| 7 | One AI gateway; output untrusted, validated and sanitised | Holds | `@anthropic-ai/sdk` is imported only in `ai-gateway.ts`. Every model and fallback path ends in `sanitizeDraft` (SM-027 lists hardening). |
| 8 | ISR and CloudFront only with proven privacy and cache safety | **Violated** | ISR is per task, revalidation reaches one task, and nothing protects the read path (SM-001, SM-002). |
| 9 | Immutable profile versions; history and audit | Partial | Versions are only ever inserted by the application, but there is no database enforcement and no FK on `published_version_id` (SM-025). |
| 10 | Anonymous drafts claimed atomically | Holds | A single `UPDATE … WHERE anon_token_hash = $1 AND user_id IS NULL` inside the sign-in transaction (`auth.service.ts:365-366`). Under READ COMMITTED a concurrent claimer re-checks the row and finds `user_id` set, so a draft cannot be claimed twice. Expired drafts can still be claimed (harmless; SM-026). |
| 11 | Infrastructure only through Terraform and GitHub Actions | Partial | The OIDC deploy role, the state bucket, the Route 53 zone and the GitHub environment rules live outside Terraform (SM-017). Third-party secrets are filled in by hand (documented). |

## 3. Strengths worth preserving

- A clean, small module structure with consistent `{ error: { code, message } }` responses and a global exception filter that never leaks stack traces (`app.ts`).
- Session tokens and anonymous tokens are 256-bit `randomBytes` values, stored only as SHA-256. OTP codes come from `crypto.randomInt` and are stored as an HMAC. Comparisons are constant-time.
- CSRF: an Origin allowlist check plus a JSON content-type requirement on writes, on top of `SameSite=Lax`, `HttpOnly` cookies with no `Domain`.
- Private profiles return the same 404 as missing ones, and the API privacy check is authoritative (`profiles.service.ts:123`). Visitors receive `publicContent()` built from the **published version**, not the working copy.
- Every owner query is scoped by `userId` from the session, and client-supplied owner IDs are never trusted. Draft access checks the owner (user or anonymous hash) on every read and write (`drafts.service.ts:262-268`).
- Infrastructure basics are sound:
  - private subnets for compute and data;
  - RDS encrypted, `force_ssl`, Multi-AZ in production, 14-day point-in-time recovery, deletion protection;
  - Redis with TLS and an auth token;
  - ALB restricted to the CloudFront prefix list plus a secret header;
  - immutable ECR tags;
  - OIDC deploys;
  - non-root containers;
  - Secrets Manager injection;
  - an RDS-managed master password.
- Graceful shutdown: the API enables shutdown hooks, and the worker closes its workers, queues, pool and Redis on `SIGTERM`.

## 4. Architectural issues

### 4.1 Privacy enforcement lives in the cache layer (SM-001, SM-002)

The core privacy guarantee ("private disappears within about a minute") depends on three asynchronous systems: BullMQ delivery, a Next.js revalidate call that reaches one task, and a CloudFront invalidation. None of them is authoritative, and the failure modes are silent.

**Recommendation:**
1. Add a shared Next.js cache handler (Redis) so revalidation reaches every web task.
2. Add a durable purge outbox.
3. Add a cheap authoritative guard on the profile read path, for example a per-handle privacy epoch or a `mode` check against Redis. Then a missed purge degrades only performance, never privacy.

### 4.2 Health-check coupling and blind spots (SM-012, SM-013)

The web liveness check depends on the API and the data tier, while the API and worker have no liveness check at all. That is the inverse of what is wanted.

**Recommendation:** a shallow liveness check per process, a deep readiness check used for alarms only, and a heartbeat for the worker.

### 4.3 One Redis for authentication state and queues

OTP codes, rate-limit counters and BullMQ share one replication group with `noeviction`. That is correct for BullMQ, and it means auth keys never disappear silently. The trade-off is that a queue backlog, for example from AI abuse (SM-005) or failed-job retention (`removeOnFail: 5000`), can fill memory and make **sign-in** fail.

**Recommendation:** do **not** split Redis yet, because it adds cost and operational work without evidence. Instead:
- bound queue retention (SM-006);
- alarm on memory at 60% and 75% (75% exists today);
- isolate BullMQ with a `prefix` and the auth keys with a key namespace;
- revisit separation only if load tests show contention.

### 4.4 Validation duplicated in strength (SM-008)

The same `ProfileContent` is validated strictly on the AI path and loosely on the human path. Move the URL, email and phone rules into `ProfileContentSchema` itself, so one schema serves every path and `sanitizeDraft` becomes "coerce, then parse".

### 4.5 API surface exposed through the rewrite (SM-011, SM-015)

`/api/v1/:path*` → `${API}/:path*` exposes internal-purpose routes (`/public/*`, `/health`). Use an explicit allowlist of browser routes (`auth`, `drafts`, `me`), or a Nest global prefix split between `browser` and `internal`.

### 4.6 Identity of the client (SM-004)

There is no single trusted source for the client IP across CloudFront, ALB, Next.js and the API. Define one: CloudFront `CloudFront-Viewer-Address`, read by Next.js and passed on as an internal header that the API trusts only from the web security group.

### 4.7 Data model notes (SM-025, SM-026, SM-037)

- `profiles.handle` and the `handles` table duplicate state. Handle changes (Phase 3) will need both kept in step inside one transaction, with a constraint.
- `published_version_id` needs a foreign key.
- Version and audit retention are undefined.
- Every timestamp is `timestamptz` (consistent UTC). There are no money or precision-sensitive columns yet; Plus pricing (Phase 3) should use `numeric` or integer paise.

### 4.8 Delivery pipeline (SM-017, SM-024, SM-028)

Reproducible ARM64 images built from the lockfile, tagged with the git SHA, plus a migration gate, form a good base. What is missing: a lint and security-scan stage, plan-before-apply, scoped production deploys, and a rehearsed rollback.

## 5. Not reviewed or not applicable

- File uploads: none exist (photo upload is a Later-phase feature).
- Admin endpoints: none exist. The maintenance job is internal to the worker, not exposed.
- Payments, Connect and the inbox are Phase 3 and absent from the code.
