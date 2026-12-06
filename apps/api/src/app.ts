import 'reflect-metadata';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { AppModule } from './app.module.js';
import { config } from './config.js';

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
    this.log.error(e instanceof Error ? e.stack ?? e.message : String(e));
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
    logger: c.NODE_ENV === 'test' ? false : { level: c.NODE_ENV === 'production' ? 'info' : 'warn', redact: ['req.headers.cookie', 'req.headers.authorization'] }
  });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, { logger: c.NODE_ENV === 'test' ? ['error'] : undefined });
  const f = app.getHttpAdapter().getInstance();
  await f.register(cookie as never, { secret: c.COOKIE_SECRET } as never);
  await f.register(helmet as never, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } } as never);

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
