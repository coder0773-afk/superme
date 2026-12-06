import type { Redis } from 'ioredis';

/** Global spending guard for model calls (SM-005). `take()` reserves one call; false means "don't call the model". */
export interface AiBudget {
  take(): Promise<boolean>;
}

const TIMEOUT_MS = 2000;

/**
 * A daily (UTC) cap on model calls across every worker, counted in Redis. Every provider request counts: first
 * drafts, refinements and retries alike. Once the cap is reached, or if Redis can't answer quickly, the gateway
 * uses the offline drafter instead, so spend stays bounded and people still get a profile.
 * The first refusal of the day logs `ai.budget_exhausted`, which CloudWatch turns into an alarm (monitoring.tf).
 */
export class RedisAiBudget implements AiBudget {
  constructor(private readonly redis: Redis, private readonly limit: number, private readonly now: () => Date = () => new Date()) {}

  async take(): Promise<boolean> {
    const day = this.now().toISOString().slice(0, 10);
    try {
      const n = await withTimeout(this.count(`ai:budget:${day}`));
      if (n <= this.limit) return true;
      const first = await withTimeout(this.redis.set(`ai:budget:alerted:${day}`, '1', 'EX', 2 * 86400, 'NX'));
      if (first) console.error(JSON.stringify({ msg: 'ai.budget_exhausted', day, limit: this.limit }));
      return false;
    } catch (e) {
      console.error(JSON.stringify({ msg: 'ai.budget_unavailable', err: (e as Error).message }));
      return false; // fail closed: no budget check, no paid call
    }
  }

  private async count(key: string): Promise<number> {
    const r = await this.redis.multi().incr(key).expire(key, 2 * 86400).exec();
    const [err, n] = r?.[0] ?? [new Error('no reply'), 0];
    if (err) throw err;
    return Number(n);
  }
}

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return new Promise<T>((ok, fail) => {
    const t = setTimeout(() => fail(new Error('budget check timed out')), TIMEOUT_MS);
    p.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); fail(e); });
  });
}
