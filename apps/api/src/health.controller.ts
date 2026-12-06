import { Controller, Get, Header, HttpException, HttpStatus, Inject } from '@nestjs/common';
import { Db, sql } from '@superme/db';
import type { Redis } from 'ioredis';
import { DB, REDIS } from './infra/tokens.js';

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
    const [db, redis] = await Promise.allSettled([this.db.execute(sql`select 1`), this.redis.ping()]);
    const ok = db.status === 'fulfilled' && redis.status === 'fulfilled';
    const body = { ok, db: db.status === 'fulfilled', redis: redis.status === 'fulfilled' };
    if (!ok) throw new HttpException(body, HttpStatus.SERVICE_UNAVAILABLE);
    return body;
  }
}
