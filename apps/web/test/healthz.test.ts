/**
 * SM-012: the ALB health check must not depend on the API, database or Redis. Runs the production build with
 * nothing listening at the baked-in API address (port 4000), as during an API or data-tier outage.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConnection } from 'node:net';
import { assertBuilt, startTask, stopTasks, type Task } from './standalone';

const tasks: Task[] = [];
const portOpen = (port: number) => new Promise<boolean>((ok) => {
  const s = createConnection({ port, host: '127.0.0.1' }, () => { s.destroy(); ok(true); });
  s.on('error', () => ok(false));
});

beforeAll(async () => {
  assertBuilt();
  if (await portOpen(4000)) throw new Error('Port 4000 is in use: stop the local API before running the web tests.');
  tasks.push(await startTask('healthz', {}));
});
afterAll(() => stopTasks(tasks));

describe('web liveness (SM-012)', () => {
  it('answers 200 while the API is down, and is never cached', async () => {
    const r = await fetch(`${tasks[0]!.url}/api/healthz`, { signal: AbortSignal.timeout(5000) });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(r.headers.get('cache-control')).toMatch(/no-store/);
    const head = await fetch(`${tasks[0]!.url}/api/healthz`, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
    expect(head.status).toBe(200);
  });

  it('the old check, /api/v1/health, fails in the same outage (why the ALB must not use it)', async () => {
    const r = await fetch(`${tasks[0]!.url}/api/v1/health`, { signal: AbortSignal.timeout(15_000) });
    expect(r.status).toBeGreaterThanOrEqual(500);
  });
});
