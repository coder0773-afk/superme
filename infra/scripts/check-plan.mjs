#!/usr/bin/env node
/**
 * Refuses a Terraform plan that changes anything an application deploy should not touch (SM-017).
 *
 *   terraform show -json app.plan | node infra/scripts/check-plan.mjs <phase>
 *
 * phase "task-definitions": only aws_ecs_task_definition may be created or replaced.
 * phase "rollout":          task definitions as above, and aws_ecs_service updated in place.
 *
 * Anything else (IAM, networking, data stores, the edge, a service being replaced or destroyed) means the commit
 * carries an infrastructure change: it must go through the Infra workflow, where a person reviews the saved plan
 * before it is applied. Exit 0 = allowed, 1 = refused (with the offending resources listed), 2 = bad input.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RULES = {
  'task-definitions': { aws_ecs_task_definition: ['create', 'delete'] },
  rollout: { aws_ecs_task_definition: ['create', 'delete'], aws_ecs_service: ['update'] }
};

export function check(plan, phase) {
  const allowed = RULES[phase];
  if (!allowed) throw new Error(`unknown phase "${phase}" (use ${Object.keys(RULES).join(' or ')})`);
  const refused = [];
  const changed = [];
  for (const rc of plan.resource_changes ?? []) {
    const actions = rc.change?.actions ?? [];
    if (rc.mode === 'data' || actions.every((a) => a === 'no-op' || a === 'read')) continue;
    const ok = allowed[rc.type] && actions.every((a) => allowed[rc.type].includes(a));
    (ok ? changed : refused).push(`${actions.join('+')} ${rc.address}`);
  }
  return { refused, changed };
}

const isMain = !!process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const phase = process.argv[2] ?? '';
  let plan;
  try { plan = JSON.parse(readFileSync(0, 'utf8')); } catch { console.error('check-plan: stdin is not a Terraform JSON plan'); process.exit(2); }
  let r;
  try { r = check(plan, phase); } catch (e) { console.error(`check-plan: ${e.message}`); process.exit(2); }
  for (const c of r.changed) console.log(`allowed: ${c}`);
  if (r.refused.length) {
    console.error(`This deploy would also change infrastructure (${phase} phase). Nothing was applied.`);
    for (const c of r.refused) console.error(`  refused: ${c}`);
    console.error('Apply infrastructure changes with the Infra workflow (reviewed plan) first, then re-run this deploy.');
    process.exit(1);
  }
  console.log(`check-plan: ${phase} plan is application-only (${r.changed.length} change(s)).`);
}
