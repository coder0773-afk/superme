# Super Me — Performance and Reliability Report (Stage 1)

Audit date: 2026-12-06. Read-only.

## 1. Measurement status

**No performance baseline exists.** The audit machine has no Node.js, pnpm, Docker, PostgreSQL or Redis, and no AWS environment is deployed. No latency, throughput, bundle-size, query-plan or cache-hit number appears in this report, because none was measured.

Everything below is a **hypothesis from code inspection** with a measurement plan. Per CLAUDE.md §8, nothing here may be optimised until the bottleneck is measured.

## 2. Request paths and their expected cost

| Path | Route | Expected cost per request | Cached? |
|---|---|---|---|
| Visitor views a public profile | CloudFront → ALB → Next.js ISR | Edge hit: none. Edge miss: one ISR render per task (1 API call, 1 three-table join) | Edge plus per-task ISR, 24 h (see SM-001) |
| …plus the owner check | Browser → `/api/v1/me` → API | 1 API round trip. With a session cookie, also 1 session join and possibly 1 update | **No** (SM-034) |
| …plus the share image | `/<handle>/opengraph-image` | Image render (Satori) and 1 tagged fetch | Per-task ISR; edge depends on headers |
| Create draft | `POST /api/v1/drafts` | 3 Redis `INCR`, 1 insert, 1 enqueue | No |
| Draft polling | `GET /api/v1/drafts/:id` every 900 ms | 1 select (and a session join when signed in) | No (SM-035) |
| AI draft job | Worker | 1 to 6 provider calls (SM-005), 3 database writes | — |
| OTP request | `POST /auth/otp/request` | Turnstile call (5 s timeout), 2 or 3 Redis operations, 1 enqueue | No |
| Publish or edit | `POST /me/profile/publish`, `PUT /me/profile` | Transaction with 2 to 5 statements, an audit insert and a revalidate job (Next.js plus a CloudFront invalidation, about $0.005 per path beyond the free tier) | No |
| Sitemap | `/sitemap.xml` (ISR 1 h) and `/api/v1/public/sitemap` (uncached, SM-015) | Up to 50,000 rows | Page yes; API no |

## 3. Findings

### SM-034 — Every public profile view calls the API (Medium, Potential)

- **Evidence:** `apps/web/app/[handle]/profile-chrome.tsx:12` calls `getMe()` (`/api/v1/me`) in `useEffect` on every profile view, to decide whether to show the owner bar. `/api/*` is never cached at the edge (`edge.tf:149-158`).
- **Effect:** The README's claim that "visitor traffic never reaches the API or database" does not hold. Every visitor causes one CloudFront → ALB → Next.js → API round trip. Anonymous visitors get a 401 without touching the database (`session.service.ts:308`). Visitors who carry a session cookie, such as other Super Me users, cause a session lookup in the database. Web and API task load therefore grows with visitor traffic.
- **Measure:** Use ALB request count by path and API p95 for `/me` during a staging load test, comparing profile views with and without the call.
- **Candidate fix, after measurement:** Only call `/me` when a lightweight non-HttpOnly hint cookie (for example `sm_signed_in=1`, with no secret in it) is present, or render the owner bar from a client-side flag set at sign-in.
- **Result (2026-12-07, local):** measured 2 browser API calls per anonymous profile view (the header also called `/me`); after the hint cookie, 0. Method and caveats in the SM-034 fix log (`REMEDIATION_TRACKER.md`). Origin load on staging still to be measured.

### SM-035 — Draft polling load (Low, Potential)

- **Evidence:** `create-flow.tsx:65-73` polls every 900 ms for up to 90 seconds. Each poll is a database select. This also interacts with the WAF limit (SM-016).
- **Measure:** Count polls per draft and database queries per second during a staging test of N concurrent create flows.
- **Candidate fix:** Exponential backoff (1 s, then 2 s, then 3 s), or server-sent events or long-polling backed by BullMQ `QueueEvents`.

### SM-036 — Connection pool versus worker concurrency (Low, Potential)

- **Evidence:**
  - The worker pool size is 5 (`worker.ts`, `createDb(..., 5)`), while concurrency across its queues is 8 + 10 + 4 + 1 = 23.
  - Each API task gets the default pool of 10 (`client.ts`), and autoscaling allows up to 10 API tasks, so the API alone can open about 100 connections.
  - The RDS connection alarm fires at 150 (`monitoring.tf`). `db.t4g.medium` supports more than that (to be verified from `max_connections`).
- **Effect:** Draft jobs queue for pool slots during bursts. This is fine at low volume but invisible without metrics.
- **Measure:** `pg_stat_activity` and pool wait time during a worker burst test.

### SM-037 — Unbounded growth tables (Low, Confirmed)

- **Evidence:**
  - Every editor save creates a `profile_versions` row (`profiles.service.ts:83-86`).
  - `audit_log` has no retention.
  - Maintenance deletes expired drafts in one unbounded statement (`worker.ts:45-50`).
- **Effect:** Linear storage growth. A large one-off delete can hold locks after an outage backlog.
- **Measure:** Rows per active user per month on staging; `EXPLAIN (ANALYZE, BUFFERS)` for the maintenance delete with realistic volumes.
- **Candidate fix:** Version retention (keep the last N plus the published version), audit retention (legal input, SM-033), and batched deletes with `LIMIT`.

### SM-038 — Autoscaling on CPU only (Informational)

- **Evidence:** `ecs.tf:239-250` uses target tracking at 60% CPU for web and API. The worker has no scaling.
- **Effect:** Latency caused by I/O (provider waits, database waits) or queue backlog does not trigger scaling.
- **Candidate fix, after measurement:** Scale the worker on queue depth (a custom metric) and the API on ALB request count per target. This requires routing API traffic through a load balancer or a custom metric.

### Related reliability findings (detailed in `SECURITY_FINDINGS.md`)

- SM-001 and SM-002: per-task ISR caches, so each extra web task also **lowers** the ISR hit ratio, because every task renders each profile once.
- SM-012: the web ALB health check depends on the database and Redis, a cascading-outage risk.
- SM-013 and SM-014: no worker or API health checks and no queue alarms.
- SM-015: uncached sitemap and public API endpoints.
- SM-016: WAF limit versus polling.

## 4. Index review (static)

| Query (source) | Index used (expected) | Note |
|---|---|---|
| Session resolve: `sessions.token_hash = ?` (`session.service.ts`) | `sessions_token_uq` | Good |
| Public profile: `handles.handle = ?` → profiles → users → versions (`profiles.service.ts:114-121`) | `handles` PK, then primary keys | Good |
| Draft by anonymous hash or user (`auth.service.ts`, `drafts.service.ts`) | `drafts_anon_idx`, `drafts_user_idx` | Good |
| Draft expiry cleanup | `drafts_expires_idx` | Good |
| Sessions expiry cleanup: `sessions.expires_at < now()` | **none** | Sequential scan hourly; add an index only if measurement shows a cost |
| Sitemap: `profiles.mode = 'indexed' AND published_version_id IS NOT NULL ORDER BY published_at DESC` | `profiles_mode_idx` plus a sort | Fine below about 100k profiles; consider a partial index later |
| Export: `profile_versions` by profile ordered by `created_at` | `profile_versions_profile_idx` | Good |
| `users` lookup by `lower(email)` | `users_email_uq` (expression index) | Good |

No N+1 patterns were found; each service method uses a fixed number of queries.

## 5. Measurement plan (to run once a staging stack exists)

1. **Local reproducible baseline:** `docker compose up`, build, seed, then use autocannon or k6 against `/oliver-grant`, `/api/v1/me`, `POST /drafts` (local drafter) and `GET /drafts/:id`. Record p50, p95 and p99, throughput, error rate and the CPU and RSS of each process.
2. **Web:** `next build` output sizes (first-load JS per route); Lighthouse on `/`, `/create` and a profile page for mobile; check hydration warnings.
3. **Database:** enable `pg_stat_statements`; run `EXPLAIN (ANALYZE, BUFFERS)` for the public profile join, the sitemap query, session resolve and the maintenance deletes with synthetic data (10k and 100k users).
4. **Queues:** BullMQ wait time and processing time per queue at N = 10, 50 and 100 concurrent drafts; worker event-loop lag.
5. **AI:** tokens in and out and latency per job from the `drafts` table (`input_tokens`, `output_tokens`, `latency_ms`); fallback rate; cost per generated profile.
6. **Edge (staging):** CloudFront hit ratio on profile pages; time from a privacy change until every path returns 404 (the SLA for SM-001); invalidation latency.
7. **ECS:** task startup to healthy, behaviour on `SIGTERM` during an AI job, and scale-out time.

Results, with commands and environment, go into this file. Any optimisation must cite a before and after result from this plan.
