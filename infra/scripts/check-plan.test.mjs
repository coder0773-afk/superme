// Self-test for check-plan.mjs and plan-digest.mjs (SM-017): node --test infra/scripts/check-plan.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { check } from './check-plan.mjs';
import { digest } from './plan-digest.mjs';

const rc = (address, actions, mode = 'managed') => ({ address, mode, type: address.split('.')[0], change: { actions } });
const plan = (...changes) => ({ resource_changes: changes });
const script = fileURLToPath(new URL('./check-plan.mjs', import.meta.url));
const run = (p, phase) => {
  try { execFileSync(process.execPath, [script, phase], { input: JSON.stringify(p), stdio: 'pipe' }); return 0; }
  catch (e) { return e.status; }
};

test('a normal release: new task definitions, services updated in place', () => {
  const p = plan(
    rc('aws_ecs_task_definition.api', ['delete', 'create']),
    rc('aws_ecs_task_definition.web', ['create', 'delete']),
    rc('aws_ecs_service.api', ['update']),
    rc('aws_iam_role.api', ['no-op']),
    rc('data.aws_iam_policy_document.ecs_assume', ['read'], 'data')
  );
  assert.deepEqual(check(p, 'rollout').refused, []);
  assert.equal(run(p, 'rollout'), 0);
});

test('the first phase may only touch task definitions', () => {
  assert.equal(run(plan(rc('aws_ecs_task_definition.migrate', ['delete', 'create'])), 'task-definitions'), 0);
  assert.equal(run(plan(rc('aws_ecs_service.api', ['update'])), 'task-definitions'), 1);
});

test('infrastructure changes are refused', () => {
  for (const c of [
    rc('aws_iam_role_policy.worker', ['update']),
    rc('aws_security_group.app', ['delete', 'create']),
    rc('aws_db_instance.main', ['update']),
    rc('aws_wafv2_web_acl.main', ['update']),
    rc('aws_ecs_service.web', ['delete', 'create']),
    rc('aws_ecs_service.web', ['delete'])
  ]) {
    const r = check(plan(c), 'rollout');
    assert.equal(r.refused.length, 1, c.address);
    assert.equal(run(plan(c), 'rollout'), 1, c.address);
  }
});

test('bad input exits 2', () => {
  assert.equal(run(plan(), 'everything'), 2);
  try { execFileSync(process.execPath, [script, 'rollout'], { input: 'not json', stdio: 'pipe' }); assert.fail(); }
  catch (e) { assert.equal(e.status, 2); }
});

// plan-digest.mjs: the apply job refuses a plan that differs from the reviewed one.
test('plan digest: same changes in any order give the same digest; any difference changes it', () => {
  const a = plan(rc('aws_ecs_service.api', ['update']), rc('aws_iam_role.api', ['no-op']));
  a.resource_changes[0].change.after = { desired_count: 2, name: 'api' };
  const b = structuredClone(a);
  b.resource_changes.reverse();
  b.resource_changes.find((x) => x.address === 'aws_ecs_service.api').change.after = { name: 'api', desired_count: 2 };
  assert.equal(digest(a), digest(b));
  const c = structuredClone(a);
  c.resource_changes[0].change.after.desired_count = 3;
  assert.notEqual(digest(a), digest(c));
  const d = structuredClone(a);
  d.resource_changes.push(rc('aws_security_group.app', ['delete', 'create']));
  assert.notEqual(digest(a), digest(d));
  assert.equal(digest(plan(rc('aws_iam_role.api', ['no-op']))), digest(plan())); // no-ops do not count
});
