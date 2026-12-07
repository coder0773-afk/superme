/**
 * SM-014: the `queue.stats` log lines the CloudWatch metric filters and alarms read. Real Redis, throwaway queue
 * names (the app's own queues are not touched).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { queueStats, startQueueStats } from '../src/jobs/queue-stats.js';

const connection = new Redis(process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15', { maxRetriesPerRequest: null });
const made: Queue[] = [];
const mk = () => { const q = new Queue(`test-stats-${randomUUID().slice(0, 8)}`, { connection }); made.push(q); return q; };
afterAll(async () => { for (const q of made) { await q.obliterate({ force: true }).catch(() => {}); await q.close(); } connection.disconnect(); });

describe('queue stats (SM-014)', () => {
  it('reports counts and the age of the oldest job ready to run', async () => {
    const q = mk();
    await q.add('a', { to: 'person@example.com' });
    await q.add('b', { to: 'person@example.com' }, { priority: 1 });
    await q.add('c', {}, { delay: 3600_000 });
    const [s] = await queueStats([q], Date.now() + 120_000);
    expect(s).toMatchObject({ msg: 'queue.stats', queue: q.name, waiting: 2, active: 0, delayed: 1, failed: 0 });
    expect(s!.oldestWaitingS).toBeGreaterThanOrEqual(119);
    expect(s!.oldestWaitingS).toBeLessThanOrEqual(125);
  });

  it('an empty queue, or one with only delayed jobs, has age 0', async () => {
    const empty = mk(); const delayedOnly = mk();
    await delayedOnly.add('later', {}, { delay: 3600_000 });
    const [a, b] = await queueStats([empty, delayedOnly], Date.now() + 600_000);
    expect(a).toMatchObject({ waiting: 0, delayed: 0, oldestWaitingS: 0 });
    expect(b).toMatchObject({ waiting: 0, delayed: 1, oldestWaitingS: 0 });
  });

  it('log lines are flat JSON with numeric fields and carry no job data', async () => {
    const q = mk();
    await q.add('otp', { to: 'secret-person@example.com', data: { sealedCode: 'xyz' } });
    const lines: string[] = [];
    const s = startQueueStats([q], 60_000, (l) => lines.push(l));
    await s.ready; s.stop();
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]!);
    expect(Object.keys(parsed).sort()).toEqual(['active', 'delayed', 'failed', 'msg', 'oldestWaitingS', 'queue', 'waiting']);
    for (const k of ['active', 'delayed', 'failed', 'oldestWaitingS', 'waiting']) expect(typeof parsed[k]).toBe('number');
    expect(lines[0]).not.toMatch(/secret-person|sealedCode|xyz/);
  });

  it('a failed snapshot is logged and does not throw', async () => {
    const dead = new Redis('redis://127.0.0.1:1', { maxRetriesPerRequest: 1, lazyConnect: true, retryStrategy: () => null });
    const q = new Queue('test-stats-dead', { connection: dead });
    const errors: unknown[] = [];
    const orig = console.error; console.error = (l: unknown) => errors.push(l);
    try {
      const s = startQueueStats([q], 60_000, () => {});
      await expect(s.ready).resolves.toBeUndefined();
      s.stop();
    } finally { console.error = orig; }
    expect(errors.some((e) => String(e).includes('queue.stats_failed'))).toBe(true);
    await q.close().catch(() => {}); dead.disconnect();
  });
});
