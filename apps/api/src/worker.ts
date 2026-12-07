import 'reflect-metadata';
import { Job, Worker } from 'bullmq';
import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';
import { Redis } from 'ioredis';
import { createDb } from '@superme/db';
import { config, requireProcessSecrets } from './config.js';
import { AiGateway } from './ai/ai-gateway.js';
import { RedisAiBudget } from './ai/ai-budget.js';
import { runDraft as runDraftJob, sweepStuckDrafts } from './jobs/drafts.js';
import { deleteExpired } from './jobs/maintenance.js';
import { startHeartbeat } from './jobs/heartbeat.js';
import { startQueueStats } from './jobs/queue-stats.js';
import { drainPurgeOutbox, type Purge } from './jobs/purge.js';
import { sendEmail } from './jobs/email.js';
import { QUEUE, createQueues, DraftJob, EmailJob, RevalidateJob } from './infra/queues.js';
import { initSentry } from './sentry.js';

/**
 * Background worker: AI drafts, email, CDN/page revalidation and housekeeping.
 * Every job is idempotent and safe to retry.
 */
await initSentry('worker');
const c = config();
requireProcessSecrets('worker', c);
const connection = new Redis(c.REDIS_URL, { maxRetriesPerRequest: null });
// Bounded waits (SM-039); longer than the API's, for batch housekeeping.
const { db, pool } = createDb(c.DATABASE_URL, 5, { statementMs: 30_000 });
const ai = new AiGateway(
  { apiKey: c.ANTHROPIC_API_KEY, model: c.AI_MODEL, timeoutMs: c.AI_TIMEOUT_MS },
  { budget: new RedisAiBudget(connection, c.AI_DAILY_CALL_BUDGET) }
);
console.log(`worker starting (ai=${ai.mode}, daily model-call budget=${c.AI_DAILY_CALL_BUDGET})`);

let cf: CloudFrontClient | undefined;
/** One purge: the web tier's cache, then the CDN's copy. Throws on failure so the outbox retries it. */
async function purgeNow(p: Purge, ref: string) {
  if (!c.REVALIDATE_SECRET) return; // development only: production config refuses to start without it
  const tags = [...p.handles.map((h) => `profile:${h}`), ...(p.sitemap ? ['sitemap'] : [])];
  const r = await fetch(`${c.WEB_INTERNAL_URL}/api/revalidate`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-revalidate-secret': c.REVALIDATE_SECRET },
    body: JSON.stringify({ tags, paths: p.handles.map((h) => `/${h}`) }), signal: AbortSignal.timeout(10_000)
  });
  if (!r.ok) throw new Error(`revalidate failed: ${r.status}`);
  // The CDN holds its own copy: drop it too, so a profile made private disappears from the edge within a minute.
  if (c.CLOUDFRONT_DISTRIBUTION_ID && p.handles.length) {
    cf ??= new CloudFrontClient({ region: 'us-east-1' });
    const items = [...p.handles.flatMap((h) => [`/${h}`, `/${h}/*`]), ...(p.sitemap ? ['/sitemap.xml'] : [])];
    await cf.send(new CreateInvalidationCommand({
      DistributionId: c.CLOUDFRONT_DISTRIBUTION_ID,
      InvalidationBatch: { CallerReference: ref, Paths: { Quantity: items.length, Items: items } }
    }));
  }
}

async function runRevalidate(job: Job<RevalidateJob>) {
  // Legacy job from the previous version (queued before this deploy): purge directly, retried by BullMQ.
  if (job.name === 'purge' && job.data.handles?.length) { await purgeNow({ handles: job.data.handles, sitemap: !!job.data.sitemap }, `job-${job.id}-${job.attemptsMade}`); return 'legacy'; }
  return drainPurgeOutbox(db, purgeNow);
}

async function runMaintenance(job: Job) {
  // Stuck drafts every few minutes; expired rows hourly (SM-026).
  if (job.name === 'sweep-drafts') return sweepStuckDrafts(db);
  const r = await deleteExpired(db);
  console.log(JSON.stringify({ msg: 'maintenance', expiredDrafts: r.drafts, expiredSessions: r.sessions }));
  return r;
}

const workers = [
  new Worker<DraftJob>(QUEUE.drafts, (j) => runDraftJob(db, ai, j), { connection, concurrency: 8 }),
  new Worker<EmailJob>(QUEUE.email, async (j) => sendEmail(j.data), { connection, concurrency: 10 }),
  new Worker<RevalidateJob>(QUEUE.revalidate, runRevalidate, { connection, concurrency: 4 }),
  new Worker(QUEUE.maintenance, runMaintenance, { connection, concurrency: 1 })
];
for (const w of workers) w.on('failed', (job, err) => console.error(JSON.stringify({ msg: 'job.failed', queue: w.name, id: job?.id, rid: (job?.data as { rid?: string } | undefined)?.rid, attempts: job?.attemptsMade, err: err.message })));

const queues = createQueues(connection);
await queues.maintenance.upsertJobScheduler('hourly-cleanup', { every: 3600_000 }, { name: 'cleanup' });
await queues.maintenance.upsertJobScheduler('draft-sweep', { every: 5 * 60_000 }, { name: 'sweep-drafts', opts: { removeOnComplete: true, removeOnFail: 100 } });
// Safety net for the purge outbox (SM-002): drains even when the API's post-commit nudge was lost.
await queues.revalidate.upsertJobScheduler('purge-drain', { every: 15_000 }, { name: 'drain', data: {}, opts: { removeOnComplete: true, removeOnFail: 100 } });

// Liveness for ECS (SM-013): only while Redis answers and every consumer is running.
const heartbeat = startHeartbeat(async () => (await connection.ping()) === 'PONG' && workers.every((w) => w.isRunning()));

// Queue depth and age for CloudWatch alarms (SM-014); also the dead-man signal that the worker is running.
const stats = startQueueStats([queues.drafts, queues.email, queues.revalidate, queues.maintenance]);

const shutdown = async () => {
  console.log('worker shutting down');
  heartbeat.stop();
  stats.stop();
  await Promise.allSettled(workers.map((w) => w.close()));
  await Promise.allSettled(Object.values(queues).map((q) => q.close()));
  await pool.end();
  connection.disconnect();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
