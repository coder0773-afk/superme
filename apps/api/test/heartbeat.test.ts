/**
 * SM-013: worker liveness for the ECS health check. Uses a real Redis connection for the "connection lost" case
 * and runs the compiled check script the way ECS does (`node dist/healthcheck-worker.js`).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Redis } from 'ioredis';
import { isAlive, startHeartbeat } from '../src/jobs/heartbeat.js';

const REDIS = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15';
const dir = mkdtempSync(path.join(tmpdir(), 'superme-heartbeat-'));
let n = 0;
const fresh = () => path.join(dir, `hb-${++n}`);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stops: Array<() => void> = [];
afterEach(() => { while (stops.length) stops.pop()!(); });

describe('heartbeat file (SM-013)', () => {
  it('only a recent, well-formed timestamp counts as alive', () => {
    const f = fresh();
    expect(isAlive(f)).toBe(false); // missing
    writeFileSync(f, String(Date.now()));
    expect(isAlive(f)).toBe(true);
    writeFileSync(f, String(Date.now() - 61_000));
    expect(isAlive(f)).toBe(false); // stale
    writeFileSync(f, 'not a time');
    expect(isAlive(f)).toBe(false);
    writeFileSync(f, String(Date.now() + 3600_000));
    expect(isAlive(f)).toBe(false); // from the future
  });

  it('beats while Redis answers, stops when the connection is lost, and stop() removes the file', async () => {
    const redis = new Redis(REDIS, { maxRetriesPerRequest: null });
    const f = fresh();
    const hb = startHeartbeat(async () => (await redis.ping()) === 'PONG', { file: f, everyMs: 50, checkTimeoutMs: 100 });
    stops.push(() => hb.stop());
    await hb.ready;
    await wait(150);
    expect(isAlive(f, Date.now(), 300)).toBe(true);
    redis.disconnect(); // as when the worker's connection is closed or wedged
    await wait(600);
    expect(isAlive(f, Date.now(), 300)).toBe(false);
    hb.stop();
    expect(existsSync(f)).toBe(false);
  });

  it('a check that hangs or throws does not write a heartbeat', async () => {
    const hung = fresh(); const threw = fresh();
    const a = startHeartbeat(() => new Promise<boolean>(() => {}), { file: hung, everyMs: 50, checkTimeoutMs: 50 });
    const b = startHeartbeat(async () => { throw new Error('boom'); }, { file: threw, everyMs: 50 });
    stops.push(() => a.stop(), () => b.stop());
    await Promise.all([a.ready, b.ready]);
    await wait(150);
    expect(existsSync(hung)).toBe(false);
    expect(existsSync(threw)).toBe(false);
  });

  it('an unwritable heartbeat file never crashes the worker', async () => {
    const rejections: unknown[] = [];
    const onRejection = (e: unknown) => rejections.push(e);
    process.on('unhandledRejection', onRejection);
    try {
      const f = path.join(dir, 'no-such-dir', 'hb');
      const hb = startHeartbeat(async () => true, { file: f, everyMs: 20 });
      stops.push(() => hb.stop());
      await hb.ready;
      await wait(100);
      expect(rejections).toEqual([]);
      expect(isAlive(f)).toBe(false);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });

  it('the ECS check script exits 0 for a fresh heartbeat and 1 for a stale or missing one', () => {
    const script = path.resolve(import.meta.dirname, '../dist/healthcheck-worker.js');
    expect(existsSync(script), 'build the API first (tsc -p tsconfig.json)').toBe(true);
    const run = (file: string) => spawnSync(process.execPath, [script], { env: { ...process.env, WORKER_HEARTBEAT_FILE: file }, timeout: 10_000 }).status;
    const f = fresh();
    expect(run(f)).toBe(1);
    writeFileSync(f, String(Date.now()));
    expect(run(f)).toBe(0);
    writeFileSync(f, String(Date.now() - 120_000));
    expect(run(f)).toBe(1);
  });
});
