import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export const QUEUE = { drafts: 'drafts', email: 'email', revalidate: 'revalidate', maintenance: 'maintenance' } as const;

export type DraftJob = { draftId: string; kind: 'generate' | 'refine'; instruction?: string };
export type EmailJob = { to: string; template: 'otp' | 'welcome' | 'account-deleted'; data: Record<string, string> };
/** 'drain' (no data) carries out due rows of purge_outbox (SM-002). 'purge' with handles is the pre-outbox format,
 * still accepted so jobs queued by the previous version during a rollout are not lost. */
export type RevalidateJob = { handles?: string[]; sitemap?: boolean };

export interface Queues {
  drafts: Queue<DraftJob>;
  email: Queue<EmailJob>;
  revalidate: Queue<RevalidateJob>;
  maintenance: Queue;
}

const defaultJobOptions = { attempts: 3, backoff: { type: 'exponential' as const, delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 };

export function createQueues(connection: Redis): Queues {
  return {
    drafts: new Queue<DraftJob>(QUEUE.drafts, { connection, defaultJobOptions: { ...defaultJobOptions, attempts: 2 } }),
    // Email jobs hold an address (and, sealed, a sign-in code): drop them once sent, keep few failures (SM-006).
    email: new Queue<EmailJob>(QUEUE.email, { connection, defaultJobOptions: { ...defaultJobOptions, attempts: 5, removeOnComplete: true, removeOnFail: 100 } }),
    revalidate: new Queue<RevalidateJob>(QUEUE.revalidate, { connection, defaultJobOptions }),
    maintenance: new Queue(QUEUE.maintenance, { connection, defaultJobOptions })
  };
}
