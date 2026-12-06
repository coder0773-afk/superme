import type { FastifyReply, FastifyRequest } from 'fastify';

export type Req = FastifyRequest & { user?: { id: string; email: string }; sessionId?: string };
export type Res = FastifyReply;

export const clientIp = (req: FastifyRequest): string | null => req.ip || null;
export const userAgent = (req: FastifyRequest): string | null => String(req.headers['user-agent'] ?? '').slice(0, 300) || null;
