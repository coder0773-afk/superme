import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

/**
 * Per-request context (SM-031). The web tier gives every request an `x-request-id` (apps/web/proxy.ts); the API uses
 * it as Fastify's request id, so every log line for the request carries it, and queue producers copy it into job
 * data (`rid`) so worker logs can be joined to the request that caused them.
 */
export const REQUEST_ID_HEADER = 'x-request-id';
const VALID = /^[A-Za-z0-9-]{8,64}$/;

/** The id to use for an incoming request: the web tier's, if well-formed, else a fresh one. Never logs raw input. */
export const requestIdFrom = (header: string | string[] | undefined): string =>
  typeof header === 'string' && VALID.test(header) ? header : randomUUID();

export const requestContext = new AsyncLocalStorage<{ requestId: string }>();
export const currentRequestId = (): string | undefined => requestContext.getStore()?.requestId;
