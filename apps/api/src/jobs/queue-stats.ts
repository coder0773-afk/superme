import type { Queue } from 'bullmq';

export type QueueStats = { msg: 'queue.stats'; queue: string; waiting: number; active: number; delayed: number; failed: number; oldestWaitingS: number };

/**
 * One snapshot per queue, logged as a JSON line that CloudWatch metric filters turn into metrics and alarms
 * (SM-014, infra/terraform/monitoring.tf). `oldestWaitingS` is how long the oldest job ready to run has waited:
 * the signal that sign-in emails or privacy purges are not being processed. Delayed jobs (retry backoff, schedulers)
 * are counted but not aged. No job data is read beyond timestamps.
 */
export async function queueStats(queues: Queue[], now = Date.now()): Promise<QueueStats[]> {
  return Promise.all(queues.map(async (q) => {
    const c = await q.getJobCounts('waiting', 'prioritized', 'active', 'delayed', 'failed');
    // Oldest first: one job from each ready state is enough to find the oldest.
    const oldest = await q.getJobs(['waiting', 'prioritized'], 0, 0, true);
    const ts = oldest.map((j) => j.timestamp).filter((t) => Number.isFinite(t));
    const oldestWaitingS = ts.length ? Math.max(0, Math.round((now - Math.min(...ts)) / 1000)) : 0;
    return {
      msg: 'queue.stats' as const, queue: q.name,
      waiting: (c.waiting ?? 0) + (c.prioritized ?? 0), active: c.active ?? 0, delayed: c.delayed ?? 0, failed: c.failed ?? 0,
      oldestWaitingS
    };
  }));
}

/** Logs `queueStats` now and every `everyMs`. A failed snapshot is logged and skipped; it never stops the worker. */
export function startQueueStats(queues: Queue[], everyMs = 60_000, log: (line: string) => void = console.log) {
  const tick = async () => {
    try {
      for (const s of await queueStats(queues)) log(JSON.stringify(s));
    } catch (e) {
      console.error(JSON.stringify({ msg: 'queue.stats_failed', err: (e as Error).message }));
    }
  };
  const first = tick();
  const timer = setInterval(() => void tick(), everyMs);
  timer.unref();
  return { ready: first, stop: () => clearInterval(timer) };
}
