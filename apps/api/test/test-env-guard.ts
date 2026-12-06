/**
 * SM-029: the API test files reset their database (`drop schema public cascade`) and Redis (`flushdb`). This guard
 * runs before every test file (vitest `setupFiles`) and refuses to start unless both point at throwaway test stores.
 */

/** Hosts tests may reset: this machine, and the CI / docker-compose service names. Extend with TEST_ALLOWED_HOSTS. */
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]', 'postgres', 'redis'];

/** The URLs the test files actually use, with the same defaults they fall back to. */
export const testTargets = (env: Record<string, string | undefined> = process.env) => ({
  db: env.TEST_DATABASE_URL ?? 'postgres://superme:superme@localhost:5432/superme_test',
  redis: env.TEST_REDIS_URL ?? 'redis://localhost:6379/15'
});

/** Problems that make the targets unsafe to wipe; empty when they are fine. */
export function testTargetProblems(env: Record<string, string | undefined> = process.env): string[] {
  const allowed = new Set([...LOCAL_HOSTS, ...(env.TEST_ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean)]);
  const { db, redis } = testTargets(env);
  const problems: string[] = [];
  let u: URL;
  try { u = new URL(db); } catch { return [`TEST_DATABASE_URL is not a URL`]; }
  const name = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!/^postgres(ql)?:$/.test(u.protocol)) problems.push('TEST_DATABASE_URL must be a postgres:// URL');
  if (!name.endsWith('_test')) problems.push(`test database name must end in "_test" (got "${name || '(none)'}")`);
  if (!allowed.has(u.hostname)) problems.push(`test database host "${u.hostname}" is not a local or CI host (set TEST_ALLOWED_HOSTS to allow it)`);
  try {
    const r = new URL(redis);
    const index = r.pathname.replace(/^\//, '');
    if (!/^rediss?:$/.test(r.protocol)) problems.push('TEST_REDIS_URL must be a redis:// URL');
    if (!/^\d+$/.test(index) || index === '0') problems.push(`test Redis must use a numbered database other than 0 (got "${index || '(none)'}")`);
    if (!allowed.has(r.hostname)) problems.push(`test Redis host "${r.hostname}" is not a local or CI host (set TEST_ALLOWED_HOSTS to allow it)`);
  } catch { problems.push('TEST_REDIS_URL is not a URL'); }
  return problems;
}

/** Credentials are never echoed: only host, database name and index appear in the messages. */
export function assertTestTargets(env: Record<string, string | undefined> = process.env): void {
  const problems = testTargetProblems(env);
  if (problems.length) throw new Error(`Refusing to run tests that reset the database and Redis:\n - ${problems.join('\n - ')}`);
}
