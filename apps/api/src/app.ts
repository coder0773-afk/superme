import 'reflect-metadata';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { AppModule } from './app.module.js';
import { config } from './config.js';
import { currentRequestId, requestContext, requestIdFrom, REQUEST_ID_HEADER } from './common/request-context.js';

/** Postgres SQLSTATEs that mean "cancelled or the server is going away", not a bug in the query. */
const PG_UNAVAILABLE = new Set(['57014', '57P01', '57P02', '57P03', '53300', '08000', '08001', '08003', '08006']);
const UNAVAILABLE_MESSAGES = [
  'Command timed out', 'Connection is closed', 'Reached the max retries per request limit', // ioredis
  'timeout exceeded when trying to connect', 'Connection terminated' // pg
];

/** True when the error comes from Redis or Postgres being unreachable or too slow (SM-039). Follows `cause` chains,
 * because drizzle wraps driver errors. */
export function dependencyDown(e: unknown): boolean {
  for (let x = e, depth = 0; x && depth < 5; x = (x as { cause?: unknown }).cause, depth++) {
    const err = x as { name?: string; code?: string; message?: string };
    if (err.name === 'MaxRetriesPerRequestError') return true;
    if (err.code && (PG_UNAVAILABLE.has(err.code) || ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH'].includes(err.code))) return true;
    if (typeof err.message === 'string' && UNAVAILABLE_MESSAGES.some((m) => err.message!.includes(m))) return true;
  }
  return false;
}

/** Every error leaves as { error: { code, message } } and never leaks internals. */
@Catch()
class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('http');
  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<FastifyReply>();
    if (e instanceof HttpException) {
      const status = e.getStatus();
      const body = e.getResponse();
      const normalised = typeof body === 'object' && body && 'error' in body && typeof (body as { error: unknown }).error === 'object'
        ? body
        : { error: { code: status === 404 ? 'not_found' : 'http_' + status, message: typeof body === 'string' ? body : (body as { message?: string }).message ?? 'Request failed' } };
      if (status === 429) {
        const ra = (normalised as { error: { retryAfter?: number } }).error.retryAfter;
        if (ra) res.header('Retry-After', String(ra));
      }
      return res.status(status).send(normalised);
    }
    if (dependencyDown(e)) {
      // Expected during a Redis or Postgres outage or failover: a short, retryable answer (SM-039).
      this.log.warn(`[req ${currentRequestId() ?? "-"}] dependency unavailable: ${(e as Error).message}`);
      return res.status(503).header('Retry-After', '5').send({ error: { code: 'unavailable', message: 'We’re having trouble right now. Please try again in a moment.' } });
    }
    this.log.error(`[req ${currentRequestId() ?? "-"}] ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
    return res.status(500).send({ error: { code: 'internal', message: 'Something went wrong on our side. Please try again.' } });
  }
}

export async function createApp(): Promise<NestFastifyApplication> {
  const c = config();
  const adapter = new FastifyAdapter({
    // Never derive the client IP from X-Forwarded-For here: its left-most entry is client-controlled (SM-004).
    // See common/request.ts `clientIp` for the header the web tier sets instead.
    trustProxy: false,
    bodyLimit: 64 * 1024,
    // Upper bound for receiving a whole request (SM-039). Handlers themselves are bounded by the Redis and Postgres
    // timeouts in infra.module.ts.
    requestTimeout: 30_000,
    // Correlation id (SM-031): the web tier's x-request-id when well-formed, else a fresh UUID. Logged as reqId.
    genReqId: (req: { headers: Record<string, string | string[] | undefined> }) => requestIdFrom(req.headers[REQUEST_ID_HEADER]),
    logger: c.NODE_ENV === 'test' ? false : { level: c.NODE_ENV === 'production' ? 'info' : 'warn', redact: ['req.headers.cookie', 'req.headers.authorization'] }
  });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, { logger: c.NODE_ENV === 'test' ? ['error'] : undefined });
  const f = app.getHttpAdapter().getInstance();
  await f.register(cookie as never, { secret: c.COOKIE_SECRET } as never);
  await f.register(helmet as never, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } } as never);

  // Make the request id available to everything the request triggers (queue producers stamp it into jobs), and
  // return it so a user-reported error can be found in the logs (SM-031).
  f.addHook('onRequest', (req, reply, done) => {
    reply.header(REQUEST_ID_HEADER, req.id);
    requestContext.run({ requestId: req.id }, done);
  });

  // Nothing the API answers is for a shared cache unless a route says so (SM-017 smoke test): errors, and everything
  // outside /public/, default to no-store. The web tier's hourly sitemap fetch (/public/sitemap) keeps its behaviour.
  f.addHook('onSend', async (req, reply, payload) => {
    if (!reply.hasHeader('cache-control') && (reply.statusCode >= 400 || !req.url.startsWith('/public/'))) reply.header('cache-control', 'no-store');
    return payload;
  });

  // CSRF defence on top of SameSite=Lax cookies: state-changing requests must come from our own origin.
  const allowed = new URL(c.APP_ORIGIN).origin;
  f.addHook('onRequest', async (req, reply) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    const origin = req.headers.origin;
    if (origin && origin !== allowed) {
      return reply.status(403).send({ error: { code: 'bad_origin', message: 'Cross-site request blocked' } });
    }
    const ct = String(req.headers['content-type'] ?? '');
    if (req.method !== 'DELETE' && req.headers['content-length'] !== '0' && !ct.startsWith('application/json') && !(req.method === 'POST' && !req.body && !ct)) {
      return reply.status(415).send({ error: { code: 'unsupported_media', message: 'Send JSON' } });
    }
  });

  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
  return app;
}
