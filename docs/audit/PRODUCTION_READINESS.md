# Super Me — Production Readiness

Assessment date: 2026-12-07, after remediation of every finding that can be fixed and checked without an AWS account.

**Verdict: NOT READY for a production launch. Ready to build staging.**

The code, tests, CI and Terraform are in the state the audit asked for. What stands between this and a launch is no longer code. It is the checks only a deployed environment can answer, two decisions that need qualified people, and alert owners. No AWS environment exists, so nothing below has been seen working in AWS.

## Release gates (CLAUDE.md §12)

| Gate | Status | Evidence / what is left |
|---|---|---|
| No unresolved Critical findings | ⚠ Fixed, staging check left | SM-001: privacy gate in the web tier, two-task regression tests pass. CloudFront behaviour: AWS checklist #1 |
| No unresolved High findings without an accepted risk | ⚠ Fixed, staging checks left | SM-003 and SM-043 verified locally; SM-002, SM-004, SM-005 need staging (#2, #4, #24–#26) |
| No confirmed cross-account access | ✅ Locally (none found) | Another user's draft can be neither read nor published (404); profile and account routes take no owner id from the client (always the signed-in account); expired drafts cannot be claimed; cross-site writes refused. **Gap:** no test of two accounts claiming one anonymous draft at the same moment (the claim is a single conditional update, so only one can match; add the test) |
| No private profile exposure (API, Next.js, ISR, CloudFront) | ⚠ Locally ✅, CloudFront unverified | Privacy-cache suite (web), purge outbox; #1–#3, #17, #26 |
| OTP and session controls pass abuse and concurrency tests | ✅ Locally | Atomic single-use codes, lockout, resend, concurrent verify, absolute session lifetime, `__Host-` cookie, deletion re-authentication, OTP key rotation |
| AI output validated and sanitised on every path, including fallback | ✅ Locally; one real-model call left | Strict tool schema, Zod, sanitiser on model and offline paths; #30 |
| Critical jobs idempotent and recoverable | ✅ Locally | Draft job ids, stuck-draft sweep, durable purge outbox, sealed email jobs, bounded cleanup |
| No known critical dependency vulnerability | ✅ 2026-12-07 | `pnpm audit --prod`: none known. CI fails on high or critical; images are scanned before push |
| Database backups and restoration verified | ❌ Not possible yet | #18: restore a snapshot on staging and run the smoke test |
| Monitoring and actionable alerts | ⚠ Defined, not live | Alarms and runbook (`docs/ops/ALERTS.md`); **owners still "_assign_"**; #9, #33 |
| Resilient to Redis and database failures | ✅ Locally; failover timing on staging | Bounded waits, 503 on outage, health checks independent of the data tier; #7, #31, #32 |
| No unbounded OTP or AI abuse paths | ⚠ Locally ✅; WAF thresholds unmeasured | App limits, Turnstile fail-closed, AI daily budget; WAF starts in Count mode on staging (#34) |
| No plaintext authentication secrets | ✅ | HMAC-only codes, sealed codes in jobs, hashed session and draft tokens, dedicated OTP key |
| Deployment and rollback documented | ✅ Documented; ❌ not rehearsed | `docs/ops/ROLLBACK.md`, reviewed Infra workflow, app-only Deploy; rehearsal #13, #39 |
| All critical regression tests pass | ✅ 2026-12-07 | API 112/112 (12 files), web 38/38 (8 files), shared 15/15, Playwright 10/10 (desktop and mobile), deploy-safety scripts 5/5 |
| Remaining risks and live-AWS gaps documented | ✅ | `AWS_DEPLOYMENT_VERIFICATION.md` (39 checks), this file |

## What must happen before launch

1. **Staging.** The owner provides an AWS account, a state bucket locked down per `infra/README.md`, a Route 53 zone, real values in `envs/staging.tfvars`, the GitHub OIDC provider and the four GitHub environments with reviewers. Then the first `terraform apply` from an administrator's machine (it needs the owner's explicit approval), SES out of the sandbox, and the third-party keys in Secrets Manager.
2. **Run `AWS_DEPLOYMENT_VERIFICATION.md` on staging**, all 39 checks, with results written into the file. These are the ones that decide launch:
   - privacy through CloudFront: #1 to #3, #17, #26;
   - backup restore: #18;
   - the narrowed security-group egress still reaching every outside service: #38;
   - the deploy, refusal and rollback rehearsal: #13, #39;
   - the WAF in Count mode, then blocking: #34.
3. **Legal review (SM-033, SM-037).** A qualified person decides retention periods for consents and audit records after deletion, the disclosure of Anthropic as a processor outside India, and the export scope. The retention jobs follow that decision.
4. **Alert owners.** Put a name against every alarm in `docs/ops/ALERTS.md` and confirm both SNS subscriptions.
5. **Then production**: same steps, production tfvars, WAF blocking, deletion protection on.

## Accepted risks (owner decisions)

| Finding | Decision |
|---|---|
| SM-022 | Keep the per-address sign-in lockout (CLAUDE.md §6.1); a victim can be locked out for up to an hour |
| SM-041 | AWS-managed encryption keys for launch; SNS alarm topics unencrypted as a consequence |
| SM-008 (part) | `script-src 'unsafe-inline'` stays for `<script>` elements: nonces would end caching of public profiles. Inline event handlers are blocked |

## Open, lower priority (not launch blockers)

- **SM-032:** CloudFront cache key for RSC and HTML responses (staging header checks, #17).
- **SM-035, SM-036, SM-038:** draft polling, pool sizing and worker scaling need staging load numbers before any change. This follows the rule not to optimise without a measurement.
- **ESLint is not configured** (the root `lint` script checks nothing). Recommended as a separate change; strict `tsc` runs in CI meanwhile.
- **Infra role:** `AdministratorAccess` behind required reviewers; narrow it after the first applies show which actions are used.
- **From the IaC scan:** CloudFront access logs and VPC flow logs (cost decision).

## Change since the previous assessment (2026-12-06)

Every gate that failed then is now fixed locally, except the two that need an environment: backups and live alarms. The remaining work is verification and decisions, listed above.
