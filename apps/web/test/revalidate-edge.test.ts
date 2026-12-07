/**
 * SM-023: /api/revalidate is for the worker only (Service Connect). A request that came through CloudFront carries
 * the x-origin-verify header and is refused, even with the right secret.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertBuilt, startTask, stopTasks, type Task } from './standalone';

const SECRET = 'revalidate-edge-test-secret-0123456789';
const tasks: Task[] = [];
beforeAll(async () => { assertBuilt(); tasks.push(await startTask('revalidate-edge', { REVALIDATE_SECRET: SECRET })); });
afterAll(() => stopTasks(tasks));

const call = (headers: Record<string, string>) => fetch(`${tasks[0]!.url}/api/revalidate`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-revalidate-secret': SECRET, ...headers },
  body: JSON.stringify({ tags: ['profile:someone'], paths: ['/someone'] }), signal: AbortSignal.timeout(10_000)
});

describe('revalidate is internal only (SM-023)', () => {
  it('the worker (no edge header, right secret) can purge', async () => {
    const r = await call({});
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, tags: 1, paths: 1 });
  });

  it('a request through CloudFront is refused even with the right secret, whatever the header value', async () => {
    for (const v of ['the-real-origin-secret', '', 'x']) {
      const r = await call({ 'x-origin-verify': v });
      expect(r.status).toBe(404);
    }
  });

  it('a wrong secret is still refused', async () => {
    expect((await call({ 'x-revalidate-secret': 'wrong' })).status).toBe(401);
  });
});
