#!/usr/bin/env node
/**
 * Prints a SHA-256 digest of what a Terraform plan would change (SM-017), so the Infra workflow can check that the
 * plan applied after approval is the plan the reviewer read, without passing the plan file (which embeds secret
 * values from state) between jobs.
 *
 *   terraform show -json infra.plan | node infra/scripts/plan-digest.mjs
 *
 * Covers every resource change except no-ops and data-source reads, sorted by address, plus output changes.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);

export function digest(plan) {
  const changes = (plan.resource_changes ?? [])
    .filter((rc) => rc.mode !== 'data' && !(rc.change?.actions ?? []).every((a) => a === 'no-op' || a === 'read'))
    .map((rc) => ({ address: rc.address, actions: rc.change.actions, before: rc.change.before, after: rc.change.after, after_unknown: rc.change.after_unknown }))
    .sort((a, b) => a.address.localeCompare(b.address));
  const outputs = Object.entries(plan.output_changes ?? {}).filter(([, c]) => !(c.actions ?? []).every((a) => a === 'no-op'));
  return createHash('sha256').update(JSON.stringify(canon({ changes, outputs }))).digest('hex');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { console.log(digest(JSON.parse(readFileSync(0, 'utf8')))); }
  catch { console.error('plan-digest: stdin is not a Terraform JSON plan'); process.exit(2); }
}
