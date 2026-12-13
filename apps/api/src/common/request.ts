import { isIP } from 'node:net';
import type { FastifyReply, FastifyRequest } from 'fastify';

/** `role` and `sessionCreatedAt` are kept off `user`, which /me returns as is. */
export type Req = FastifyRequest & { user?: { id: string; email: string }; sessionId?: string; role?: 'user' | 'admin'; sessionCreatedAt?: Date };
export type Res = FastifyReply;

/** Set by the web tier's proxy.ts on every forwarded request, replacing anything the client sent (SM-004). */
export const CLIENT_IP_HEADER = 'x-superme-client-ip';

/**
 * The visitor's IP. X-Forwarded-For is never trusted here (`trustProxy` is off): its left-most entry is whatever
 * the client sent. The API is reachable only from inside the private network, through the web tier, which derives
 * the address from the hops its own trusted proxies appended and passes it in CLIENT_IP_HEADER. Without a valid
 * header (internal callers, tests) the socket peer is used.
 */
export const clientIp = (req: FastifyRequest): string | null => {
  const h = req.headers[CLIENT_IP_HEADER];
  const v = typeof h === 'string' ? h.trim() : '';
  if (v && isIP(v)) return v;
  return req.socket?.remoteAddress || req.ip || null;
};
export const userAgent = (req: FastifyRequest): string | null => String(req.headers['user-agent'] ?? '').slice(0, 300) || null;
