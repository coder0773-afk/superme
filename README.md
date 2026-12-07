# Super Me

**Be known for who you are.** Super Me is a personal profile builder. People write a few lines about themselves, AI turns them into a polished profile, they verify their email, and they publish it behind one link they control.

There is no directory and no people search. Each profile is reached through its own link, or through Google and Bing if the owner allows it.

| Visibility | Who can see the profile |
| --- | --- |
| Private | Only the owner. Everyone else sees "not found". |
| Public link | Anyone with the link. Search engines are told not to list it. |
| Public + search engines | Anyone, including search engines. Listed in the sitemap, with structured data. |

## Project status

This repo is the production build of **Phases 1–2** of the architecture plan.

| Area | Status |
| --- | --- |
| Monorepo, CI and deploy pipelines, AWS Terraform | Built |
| 3-step create flow: story and draft → verify email → publish | Built |
| Public profiles with privacy modes, caching and CDN purge | Built |
| Owner dashboard, profile editor, data export, account deletion | Built |
| Connect button, enquiry inbox, private WhatsApp and phone reveal | Phase 3 |
| Plus plan (₹365/year) with Razorpay, custom handles | Phase 3 |
| Profile photo upload, profile view counts | Later |

## Tech stack

| Layer | Technology |
| --- | --- |
| Web app | Next.js 16 (App Router), React 19, TypeScript |
| API | NestJS 12 on Fastify, Node.js 22 |
| Background jobs | BullMQ worker on Redis 7 |
| Database | PostgreSQL 17 with Drizzle ORM |
| Validation | Zod schemas shared by the web app and the API |
| AI drafting | Anthropic Claude API, structured output through a tool schema, with an offline fallback |
| Email | Amazon SES |
| Bot protection | Cloudflare Turnstile and AWS WAF |
| Hosting | AWS ap-south-1: ECS Fargate, RDS, ElastiCache, CloudFront, managed with Terraform |
| Tests | Vitest (unit and API integration), Playwright (end-to-end, desktop and mobile) |

## Repository layout

```
apps/
  web/              Next.js app: home page, create flow, sign-in, dashboard, editor, public profiles
  api/              NestJS API, plus the BullMQ worker (same image, different command)
packages/
  shared/           Zod schemas, draft clean-up, offline drafter, AI prompt, handle rules, cover generator
  db/               Drizzle schema, SQL migrations and the migrate script
infra/
  terraform/        AWS infrastructure (one workspace per environment)
  README.md         Deployment runbook
.github/workflows/  ci.yml (tests on every PR) and deploy.yml (staging on main, production by hand)
docker-compose.yml  Local Postgres and Redis
```

## How it works

```
Visitor ──► CloudFront ──► Next.js (cached profile page)
Owner   ──► CloudFront ──► Next.js ──/api/v1──► API ──► PostgreSQL
                                                 │ └──► Redis (OTP codes, rate limits)
                                                 └────► Worker ──► Claude API, SES, cache purge
```

- **Visitors** get public profiles from the CDN. Each profile is rendered once, cached, and refreshed only when the owner publishes, so visitor traffic never reaches the API or database.
- **Owners** call the API through the web origin (`/api/v1/*` is proxied), so session cookies stay first-party.
- **Slow work** runs in the worker: AI drafting, emails, page revalidation, CDN invalidation and hourly clean-up.
- **Privacy changes take effect fast.** Publishing or changing visibility purges the profile from the Next.js cache and from CloudFront, so a profile made private disappears within about a minute.

### The 3-step flow

1. **Tell your story and review the draft.** No account is needed. The draft belongs to the browser through an anonymous HTTP-only cookie (3 drafts a day). The owner can ask for changes in plain language.
2. **Verify your email.** A 6-digit code, stored hashed in Redis, expires after 10 minutes and allows 5 tries. Resends wait 30 seconds, with limits per email and per IP. New accounts accept the privacy notice and confirm they are 18 or older, which is recorded. Verifying moves the anonymous draft into the account.
3. **Publish.** The owner picks a visibility level. Free handles look like `name-4k2q9xm7` (8 random characters, so "Public link" profiles can't be guessed from a name; SM-011).

## Getting started

### Requirements

- Node.js 22 and pnpm 10
- Docker, for local Postgres and Redis

### Run locally

```bash
cp .env.example .env               # development defaults work as they are
docker compose up -d               # Postgres 17 and Redis 7
pnpm install
pnpm build                         # builds shared, db, api and web
pnpm db:migrate                    # creates the tables
pnpm --filter @superme/api seed    # example profile at /oliver-grant

# then, in three terminals:
pnpm --filter @superme/api start
pnpm --filter @superme/api start:worker
pnpm --filter @superme/web dev     # http://localhost:3000
```

Two development conveniences:

- Without `ANTHROPIC_API_KEY`, the worker uses a built-in rule-based drafter, so the whole app works offline.
- With `DEV_EXPOSE_OTP=true`, the sign-in code appears on screen instead of being emailed. The API refuses to start in production with this turned on.

## Environment variables

All settings are in `.env.example`, with comments. The main ones:

| Variable | Used by | Purpose |
| --- | --- | --- |
| `DATABASE_URL`, `DATABASE_SSL` | API, worker | PostgreSQL connection |
| `REDIS_URL` | API, worker | OTP codes, rate limits, job queue |
| `APP_ORIGIN` | API | Public site origin, used for the cross-site request check and email links |
| `COOKIE_SECRET`, `COOKIE_SECURE` | API | Signs cookies; secure cookies in staging and production |
| `DEV_EXPOSE_OTP` | API | Shows the code on screen (development only) |
| `ANTHROPIC_API_KEY`, `AI_MODEL`, `AI_TIMEOUT_MS`, `AI_DAILY_CALL_BUDGET` | Worker | AI drafting; empty key means the offline drafter. `AI_DAILY_CALL_BUDGET` (default 2000) caps model calls per UTC day; beyond it drafts use the offline drafter and an alarm fires |
| `EMAIL_TRANSPORT`, `EMAIL_FROM`, `AWS_REGION` | Worker | `console` logs emails; `ses` sends them |
| `TURNSTILE_SECRET`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | API, web | Bot check on sign-in codes and anonymous drafts (required in production). Tokens must match the site hostname and the form's action |
| `TURNSTILE_FAIL_OPEN` | API | `false` (default): refuse bot-checked requests while Cloudflare is unreachable. `true`: admit them, for use during a Cloudflare incident |
| `REVALIDATE_SECRET`, `WEB_INTERNAL_URL` | Worker, web | Lets the worker purge cached pages |
| `CLOUDFRONT_DISTRIBUTION_ID` | Worker | Purges profiles at the CDN edge (production) |
| `API_INTERNAL_URL`, `NEXT_PUBLIC_SITE_URL` | Web | Where the web server reaches the API; the public site URL |

In AWS, secrets live in Secrets Manager (`superme-<env>/app`), and RDS manages the database password.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm build` | Build every package and app |
| `pnpm typecheck` | Type-check everything |
| `pnpm db:migrate` | Apply database migrations |
| `pnpm db:generate` | Create a migration after changing `packages/db/src/schema.ts` |
| `pnpm --filter @superme/api seed` | Create the example profile |
| `pnpm --filter @superme/shared test` | Unit tests |
| `pnpm --filter @superme/api test` | API integration tests (needs Postgres, Redis and a `superme_test` database) |
| `pnpm e2e` | Playwright end-to-end tests (the stack must be running) |

## API overview

The browser calls these through `/api/v1`. Every error has the shape `{ "error": { "code", "message" } }`.

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `POST /auth/otp/request` | — | Email a 6-digit code |
| `POST /auth/otp/verify` | — | Check the code, sign in, claim drafts |
| `POST /auth/sign-out`, `/auth/sign-out-everywhere` | Session | End this session or all sessions |
| `POST /drafts` | Optional | Start an AI draft from a story |
| `GET /drafts/:id`, `PUT /drafts/:id` | Owner | Read or edit a draft |
| `POST /drafts/:id/refine` | Owner | Ask for changes in plain language |
| `GET /me` | Session | Current user and profile |
| `POST /me/profile/publish` | Session | Publish from a draft |
| `PUT /me/profile`, `PUT /me/profile/mode` | Session | Edit the profile; change visibility |
| `POST /me/profile/cover/shuffle` | Session | New generated cover |
| `GET /me/export`, `DELETE /me` | Session | Download all data; delete the account |
| `GET /public/profiles/:handle` | — | Public profile (404 when private) |
| `GET /public/sitemap` | — | Profiles listed for search engines |
| `GET /health`, `GET /health/live` | — | Readiness and liveness checks |

## Testing

| Suite | Covers |
| --- | --- |
| Unit (7 tests) | Drafting, input clean-up, handle rules, visibility filtering, covers |
| API integration (11 tests) | The full 3-step flow, wrong-code lockout, resend limits, consent, cross-site request blocking, one user unable to see another's draft, draft limits, export and deletion |
| End-to-end (desktop and mobile) | Home → story → draft → change request → email code → publish → public profile → private (404) → edit → sign out and back in; example profile, sitemap, robots, share image |

## Security and privacy

- Session tokens and OTP codes are stored only as hashes.
- Cookies are `HttpOnly`, `Secure` and `SameSite=Lax`, and every write must come from the site's own origin.
- Rate limits are kept in Redis, so they hold across every server.
- Every database query is scoped to the signed-in owner.
- Visitors only ever receive the fields the owner chose to show.
- Built for India's DPDP Act 2023 and DPDP Rules 2025: a consent record, data export, deletion, 18+ only, and data hosted in Mumbai.
- The privacy notice and terms in `apps/web/app/privacy` and `apps/web/app/terms` are drafts for legal review.

## Deployment

Pushing to `main` deploys to staging: build images → run migrations → roll out → smoke test. Production is promoted by running the Deploy workflow by hand. One-time AWS and GitHub setup is in [infra/README.md](infra/README.md).

The Docker images and Terraform have not yet been run against a real AWS account, so expect small fixes on the first deployment.
