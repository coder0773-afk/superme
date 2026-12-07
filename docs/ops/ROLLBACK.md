# Super Me — Deploy and rollback runbook

Who reads this: whoever releases Super Me or is on call. Rehearse every section on staging before relying on it in production (AWS checklist #13).

## How releases work (SM-017)

| Workflow | Runs | Can change | Approval |
|---|---|---|---|
| **Deploy** (`.github/workflows/deploy.yml`) | By hand only: staging (default) or, from `main`, production. Pushes to `main` do not deploy | Container images, ECS task definitions, ECS services (new image), the migration task | Production: reviewer on the `production` GitHub environment |
| **Infra** (`.github/workflows/infra.yml`) | By hand from `main`, per environment | Everything in `infra/terraform` | Reviewer on the `<env>-infra` GitHub environment, after reading the plan in the run summary |

The Deploy workflow plans before it applies and runs `infra/scripts/check-plan.mjs` on the plan. If a commit changes anything beyond task definitions and services (IAM, security groups, WAF, data stores…), the deploy **stops before applying anything** and says so. Then:

1. Run **Infra** for staging. Read the plan in the plan job's summary; approve the `staging-infra` environment. The apply job re-plans and applies only if the digest matches what you read.
2. Re-run the failed **Deploy**.
3. Repeat for production once staging is healthy.

## Rolling back the application

Use this when a release misbehaves and the previous release was fine.

1. Find the previous good release: the commit SHA of the last successful Deploy run for that environment (Actions → Deploy → the run → its commit). Images are tagged with full commit SHAs and are immutable in ECR; the last 30 are kept.
2. Actions → **Deploy** → *Run workflow* from `main`, with `environment` = the environment and `image_tag` = that full 40-character SHA.
3. The run checks the images exist, skips build, scan and migrations, registers task definitions with the old image, rolls the services out and runs the smoke test (`infra/scripts/smoke.sh`).
4. Watch `aws ecs wait services-stable` finish and the alarms in `docs/ops/ALERTS.md` clear.
5. Leave `main` as it is until the fix lands. Deploys are started by hand, so nothing undoes the rollback by surprise; deploy again once the fix is on `main`. (If the push trigger is ever restored for staging, the next push to `main` would deploy again: revert or fix promptly.)

ECS also rolls a service back by itself when new tasks fail to become healthy (deployment circuit breaker, `ecs.tf`). In that case the Deploy run fails at `services-stable` or the smoke test, the old tasks keep serving, and Terraform's state still names the new task definition. Run a rollback as above to bring state and services back in line.

### Emergency rollback without the workflow

Only when GitHub Actions is unavailable. From an administrator's machine with access to the environment:

```bash
aws ecs list-task-definitions --family-prefix superme-<env>-api --sort DESC --max-items 3
aws ecs update-service --cluster superme-<env> --service api --task-definition superme-<env>-api:<previous revision>
# repeat for worker and web
aws ecs wait services-stable --cluster superme-<env> --services api worker web
infra/scripts/smoke.sh https://<site>
```

Then run the Deploy rollback (above) as soon as Actions is back, so Terraform's state matches what runs.

## Database migrations and rollback

Migrations only move forward; a rollback never reverses one. That is safe only if every migration works with both the new and the previous release (expand, then backfill, then contract in a later release; `infra/README.md`). Before merging a migration, check:

- The previous release still works against the new schema (no dropped or renamed columns it uses; new columns nullable or defaulted).
- Destructive steps (dropping a column or table) ship at least one release after the code stopped using them.

If a migration itself fails, the Deploy run stops before the rollout: the old release keeps running. Fix the migration in a new commit; never edit an applied migration (`packages/db/migrations`).

If a migration damaged data, stop and restore instead (`AWS_DEPLOYMENT_VERIFICATION.md` #18): RDS point-in-time restore to a new instance, check it, then switch over. This needs the owner's approval.

## Rolling back an infrastructure change

Revert the commit on `main`, then run **Infra** and review the plan: it shows exactly what will be undone. Some changes cannot be undone in place (a replaced security group, a changed RDS setting that needs a reboot); the plan says so. Changes to RDS, ElastiCache, CloudFront, WAF or DNS need the owner's approval (CLAUDE.md).

## After any rollback

- Note the time, the release rolled back from and to, and why, in the incident notes.
- Check `select count(*) from purge_outbox` drains and the `purge-stuck` alarm is quiet, so cached profiles reflect the running release.
