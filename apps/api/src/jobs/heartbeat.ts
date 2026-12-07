import { readFileSync, rmSync, writeFileSync } from 'node:fs';

/**
 * Worker liveness for the ECS health check (SM-013). The worker serves no HTTP, so it proves it is alive by writing
 * the time to a file, and only while it can actually do work: its Redis connection answers and every queue
 * consumer is running. `healthcheck-worker.ts` (run by ECS inside the container) fails when the file is stale, and
 * ECS replaces the task. A hung event loop also stops the writes.
 */
export const HEARTBEAT_FILE = process.env.WORKER_HEARTBEAT_FILE || '/tmp/superme-worker-heartbeat';
export const HEARTBEAT_EVERY_MS = 15_000;
export const HEARTBEAT_MAX_AGE_MS = 60_000;

/** Whether the last heartbeat in `file` is recent. Missing, unreadable or malformed counts as dead. */
export function isAlive(file = HEARTBEAT_FILE, now = Date.now(), maxAgeMs = HEARTBEAT_MAX_AGE_MS): boolean {
  try {
    const t = Number(readFileSync(file, 'utf8').trim());
    return Number.isFinite(t) && t > 0 && now - t <= maxAgeMs && t <= now + 5_000;
  } catch {
    return false;
  }
}

/** Runs `check` now and every `everyMs`; writes the heartbeat only when it resolves true in time. Returns a stop
 * function that also removes the file, so a worker shutting down is not reported alive. */
export function startHeartbeat(check: () => Promise<boolean>, { file = HEARTBEAT_FILE, everyMs = HEARTBEAT_EVERY_MS, checkTimeoutMs = 5_000 } = {}) {
  let running = false;
  let writeFailed = false;
  const beat = async () => {
    if (running) return; // a slow check must not pile up
    running = true;
    try {
      let t: NodeJS.Timeout | undefined;
      const ok = await Promise.race([check(), new Promise<boolean>((r) => { t = setTimeout(() => r(false), checkTimeoutMs); })]).catch(() => false);
      clearTimeout(t);
      // A failed write must never crash the worker: no heartbeat simply means ECS sees it as unhealthy.
      if (ok) {
        try { writeFileSync(file, String(Date.now())); } catch (e) {
          if (!writeFailed) console.error(JSON.stringify({ msg: 'heartbeat.write_failed', err: (e as Error).message }));
          writeFailed = true;
        }
      }
    } finally {
      running = false;
    }
  };
  const first = beat();
  const timer = setInterval(() => void beat(), everyMs);
  timer.unref();
  return {
    ready: first,
    stop() { clearInterval(timer); rmSync(file, { force: true }); }
  };
}
