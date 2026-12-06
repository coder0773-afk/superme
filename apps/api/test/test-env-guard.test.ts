import { describe, expect, it } from 'vitest';
import { testTargetProblems } from './test-env-guard';

const ok = { TEST_DATABASE_URL: 'postgres://u:p@127.0.0.1:55432/superme_test', TEST_REDIS_URL: 'redis://127.0.0.1:56379/15' };

describe('test store guard (SM-029)', () => {
  it('accepts local test stores, the CI service names and the defaults', () => {
    expect(testTargetProblems(ok)).toEqual([]);
    expect(testTargetProblems({ TEST_DATABASE_URL: 'postgres://u:p@postgres:5432/superme_test', TEST_REDIS_URL: 'redis://redis:6379/14' })).toEqual([]);
    expect(testTargetProblems({})).toEqual([]);
  });

  it('refuses a non-test database name, a remote host, Redis database 0 or none', () => {
    const cases: [Record<string, string>, RegExp][] = [
      [{ ...ok, TEST_DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/superme' }, /end in "_test"/],
      [{ ...ok, TEST_DATABASE_URL: 'postgres://u:p@prod-db.abc.ap-south-1.rds.amazonaws.com:5432/superme_test' }, /not a local or CI host/],
      [{ ...ok, TEST_REDIS_URL: 'redis://127.0.0.1:6379/0' }, /other than 0/],
      [{ ...ok, TEST_REDIS_URL: 'redis://127.0.0.1:6379' }, /other than 0/],
      [{ ...ok, TEST_REDIS_URL: 'rediss://master.prod.cache.amazonaws.com:6379/15' }, /not a local or CI host/],
      [{ ...ok, TEST_DATABASE_URL: 'mysql://u:p@localhost/superme_test' }, /postgres:\/\//]
    ];
    for (const [env, msg] of cases) expect(testTargetProblems(env).join(' '), JSON.stringify(env)).toMatch(msg);
  });

  it('allows an extra host only when named explicitly, and never echoes credentials', () => {
    const env = { ...ok, TEST_DATABASE_URL: 'postgres://u:secret-pw@test-db.internal:5432/superme_test' };
    expect(testTargetProblems(env).join(' ')).not.toContain('secret-pw');
    expect(testTargetProblems({ ...env, TEST_ALLOWED_HOSTS: 'test-db.internal' })).toEqual([]);
  });
});
