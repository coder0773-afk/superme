import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { currentRequestId } from '../common/request-context.js';

export const QUEUE = { drafts: 'drafts', email: 'email', revalidate: 'revalidate', maintenance: 'maintenance' } as const;

/** `rid` on every job type: the id of the API request that queued it, for joining worker logs to it (SM-031). */
/** `queuedAt` (refine): when the refine was queued, so a re-delivered job can tell it already ran (SM-026). */
export type DraftJob = { draftId: string; kind: 'generate' | 'refine'; instruction?: string; queuedAt?: string; rid?: string };
export type EmailJob = { to: string; template: 'otp' | 'welcome' | 'account-deleted'; data: Record<string, string>; rid?: string };
/** 'drain' (no data) carries out due rows of purge_outbox (SM-002). 'purge' with handles is the pre-outbox format,
 * still accepted so jobs queued by the previous version during a rollout are not lost. */
export type RevalidateJob = { handles?: string[]; sitemap?: boolean; rid?: string };

export interface Queues {
  drafts: Queue<DraftJob>;
  email: Queue<EmailJob>;
  revalidate: Queue<RevalidateJob>;
  maintenance: Queue;
}

const defaultJobOptions = { attempts: 3, backoff: { type: 'exponential' as const, delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 };

/** Copies the current request id into the data of each job added from within a request (SM-031). */
function stamped<Q extends Queue>(q: Q): Q {
  const add = q.add.bind(q);
  q.add = ((name: string, data: unknown, opts?: unknown) => {
    const rid = currentRequestId();
    const d = rid && data && typeof data === 'object' && !('rid' in data) ? { ...data, rid } : data;
    return (add as (n: string, d: unknown, o?: unknown) => ReturnType<Q['add']>)(name, d, opts);
  }) as Q['add'];
  return q;
}

export function createQueues(connection: Redis): Queues {
  return {
    drafts: stamped(new Queue<DraftJob>(QUEUE.drafts, { connection, defaultJobOptions: { ...defaultJobOptions, attempts: 2 } })),
    // Email jobs hold an address (and, sealed, a sign-in code): drop them once sent, keep few failures (SM-006).
    email: stamped(new Queue<EmailJob>(QUEUE.email, { connection, defaultJobOptions: { ...defaultJobOptions, attempts: 5, removeOnComplete: true, removeOnFail: 100 } })),
    revalidate: stamped(new Queue<RevalidateJob>(QUEUE.revalidate, { connection, defaultJobOptions })),
    maintenance: new Queue(QUEUE.maintenance, { connection, defaultJobOptions })
  };
}
