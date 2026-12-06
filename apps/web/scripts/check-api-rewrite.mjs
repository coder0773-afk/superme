// Build guard for SM-043. Next.js fixes the /api/v1 rewrite destination at `next build` time (next.config.ts reads
// API_INTERNAL_URL then), so the image must be built with the address the web task can actually reach.
// Run after `next build` from apps/web:  API_INTERNAL_URL=http://api:4000 node scripts/check-api-rewrite.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0']);

/** Returns a list of problems (empty when the manifest is right). */
export function checkApiRewrite(manifest, expected, { allowLoopback = false } = {}) {
  const problems = [];
  if (!expected) return ['API_INTERNAL_URL is not set for the check'];
  let host;
  try { host = new URL(expected).hostname; } catch { return [`API_INTERNAL_URL is not a URL: ${expected}`]; }
  if (!allowLoopback && LOOPBACK.has(host)) problems.push(`API_INTERNAL_URL points at loopback (${expected}); in a container nothing listens there`);
  const rules = [...(manifest?.rewrites?.beforeFiles ?? []), ...(manifest?.rewrites?.afterFiles ?? []), ...(manifest?.rewrites?.fallback ?? [])];
  const api = rules.filter((r) => r.source === '/api/v1/:path*');
  if (api.length !== 1) problems.push(`expected exactly one /api/v1 rewrite, found ${api.length}`);
  else if (api[0].destination !== `${expected.replace(/\/$/, '')}/:path*`) problems.push(`/api/v1 rewrite goes to ${api[0].destination}, expected ${expected}/:path*`);
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifest = JSON.parse(readFileSync(new URL('../.next/routes-manifest.json', import.meta.url), 'utf8'));
  const problems = checkApiRewrite(manifest, process.env.API_INTERNAL_URL, { allowLoopback: process.env.ALLOW_LOOPBACK_API === '1' });
  if (problems.length) {
    console.error(`API rewrite check failed (SM-043):\n - ${problems.join('\n - ')}`);
    process.exit(1);
  }
  console.log(`API rewrite check passed: /api/v1/* -> ${process.env.API_INTERNAL_URL}`);
}
