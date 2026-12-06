import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from './tokens.js';

/** Fixed-window counters in Redis. Shared across every API task, so limits hold when scaled out. */
@Injectable()
export class RateLimitService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async hit(key: string, limit: number, windowSeconds: number, message = 'Too many attempts. Please wait a little and try again.'): Promise<void> {
    const k = `rl:${key}`;
    const n = await this.redis.incr(k);
    if (n === 1) await this.redis.expire(k, windowSeconds);
    if (n > limit) {
      const ttl = await this.redis.ttl(k);
      throw new HttpException({ error: { code: 'rate_limited', message, retryAfter: Math.max(ttl, 1) } }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
