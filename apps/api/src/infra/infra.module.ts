import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { createDb } from '@superme/db';
import { Redis } from 'ioredis';
import { config } from '../config.js';
import { createQueues, Queues } from './queues.js';
import { DB, QUEUES, REDIS } from './tokens.js';
import { RateLimitService } from './rate-limit.service.js';
import { AuditService } from './audit.service.js';

const PG_POOL = Symbol('PG_POOL');

@Global()
@Module({
  providers: [
    { provide: PG_POOL, useFactory: () => createDb(config().DATABASE_URL) },
    { provide: DB, useFactory: (x: ReturnType<typeof createDb>) => x.db, inject: [PG_POOL] },
    { provide: REDIS, useFactory: () => new Redis(config().REDIS_URL, { maxRetriesPerRequest: null }) },
    { provide: QUEUES, useFactory: (r: Redis) => createQueues(r), inject: [REDIS] },
    RateLimitService,
    AuditService
  ],
  exports: [DB, REDIS, QUEUES, RateLimitService, AuditService]
})
export class InfraModule implements OnApplicationShutdown {
  constructor(
    @Inject(PG_POOL) private readonly pg: ReturnType<typeof createDb>,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(QUEUES) private readonly queues: Queues
  ) {}
  async onApplicationShutdown() {
    await Promise.allSettled(Object.values(this.queues).map((q) => q.close()));
    await this.pg.pool.end().catch(() => undefined);
    this.redis.disconnect();
  }
}
