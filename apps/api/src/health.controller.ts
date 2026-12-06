import { Controller, Get, Header, HttpException, HttpStatus, Inject } from '@nestjs/common';
import { Db, sql } from '@superme/db';
import type { Redis } from 'ioredis';
import { DB, REDIS } from './infra/tokens.js';

const PROBE_TIMEOUT_MS = 2_000;
const within = <T>(p: PromiseLike<T>) => {
  let t: NodeJS.Timeout;
  return Promise.race([p, new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error('probe timeout')), PROBE_TIMEOUT_MS); })])
    .finally(() => clearTimeout(t));
};

@Controller('health')
export class HealthController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(REDIS) private readonly redis: Redis) {}

  /** Liveness: the process is up. */
  @Get('live')
  live() { return { ok: true }; }

  /** Readiness: dependencies answer. Used by the load balancer. */
  @Get()
  @Header('Cache-Control', 'no-store')
  async ready() {
    // Each check is bounded, so the probe answers 503 promptly while a dependency hangs (SM-039).
    const [db, redis] = await Promise.allSettled([within(this.db.execute(sql`select 1`)), within(this.redis.ping())]);
    const ok = db.status === 'fulfilled' && redis.status === 'fulfilled';
    const body = { ok, db: db.status === 'fulfilled', redis: redis.status === 'fulfilled' };
    if (!ok) throw new HttpException(body, HttpStatus.SERVICE_UNAVAILABLE);
    return body;
  }
}
