import 'reflect-metadata';
import { Job, Worker } from 'bullmq';
import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';
import { Redis } from 'ioredis';
import { createDb, drafts, lt, sessions } from '@superme/db';
import { config } from './config.js';
import { AiGateway } from './ai/ai-gateway.js';
import { RedisAiBudget } from './ai/ai-budget.js';
import { runDraft as runDraftJob } from './jobs/drafts.js';
import { sendEmail } from './jobs/email.js';
import { QUEUE, createQueues, DraftJob, EmailJob, RevalidateJob } from './infra/queues.js';
import { initSentry } from './sentry.js';

/**
 * Background worker: AI drafts, email, CDN/page revalidation and housekeeping.
 * Every job is idempotent and safe to retry.
 */
await initSentry('worker');
const c = config();
const connection = new Redis(c.REDIS_URL, { maxRetriesPerRequest: null });
const { db, pool } = createDb(c.DATABASE_URL, 5);
const ai = new AiGateway(
  { apiKey: c.ANTHROPIC_API_KEY, model: c.AI_MODEL, timeoutMs: c.AI_TIMEOUT_MS },
  { budget: new RedisAiBudget(connection, c.AI_DAILY_CALL_BUDGET) }
);
console.log(`worker starting (ai=${ai.mode}, daily model-call budget=${c.AI_DAILY_CALL_BUDGET})`);

let cf: CloudFrontClient | undefined;
async function runRevalidate(job: Job<RevalidateJob>) {
  if (!c.REVALIDATE_SECRET) return 'skipped';
  const tags = [...job.data.handles.map((h) => `profile:${h}`), ...(job.data.sitemap ? ['sitemap'] : [])];
  const r = await fetch(`${c.WEB_INTERNAL_URL}/api/revalidate`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-revalidate-secret': c.REVALIDATE_SECRET },
    body: JSON.stringify({ tags, paths: job.data.handles.map((h) => `/${h}`) }), signal: AbortSignal.timeout(10_000)
  });
  if (!r.ok) throw new Error(`revalidate failed: ${r.status}`);
  // The CDN holds its own copy: drop it too, so a profile made private disappears from the edge within a minute.
  if (c.CLOUDFRONT_DISTRIBUTION_ID && job.data.handles.length) {
    cf ??= new CloudFrontClient({ region: 'us-east-1' });
    const items = [...job.data.handles.flatMap((h) => [`/${h}`, `/${h}/*`]), ...(job.data.sitemap ? ['/sitemap.xml'] : [])];
    await cf.send(new CreateInvalidationCommand({
      DistributionId: c.CLOUDFRONT_DISTRIBUTION_ID,
      InvalidationBatch: { CallerReference: `${job.id}-${Date.now()}`, Paths: { Quantity: items.length, Items: items } }
    }));
  }
  return 'ok';
}

async function runMaintenance() {
  const now = new Date();
  const d = await db.delete(drafts).where(lt(drafts.expiresAt, now)).returning({ id: drafts.id });
  const s = await db.delete(sessions).where(lt(sessions.expiresAt, now)).returning({ id: sessions.id });
  console.log(JSON.stringify({ msg: 'maintenance', expiredDrafts: d.length, expiredSessions: s.length }));
}

const workers = [
  new Worker<DraftJob>(QUEUE.drafts, (j) => runDraftJob(db, ai, j), { connection, concurrency: 8 }),
  new Worker<EmailJob>(QUEUE.email, async (j) => sendEmail(j.data), { connection, concurrency: 10 }),
  new Worker<RevalidateJob>(QUEUE.revalidate, runRevalidate, { connection, concurrency: 4 }),
  new Worker(QUEUE.maintenance, runMaintenance, { connection, concurrency: 1 })
];
for (const w of workers) w.on('failed', (job, err) => console.error(JSON.stringify({ msg: 'job.failed', queue: w.name, id: job?.id, attempts: job?.attemptsMade, err: err.message })));

const queues = createQueues(connection);
await queues.maintenance.upsertJobScheduler('hourly-cleanup', { every: 3600_000 }, { name: 'cleanup' });

const shutdown = async () => {
  console.log('worker shutting down');
  await Promise.allSettled(workers.map((w) => w.close()));
  await Promise.allSettled(Object.values(queues).map((q) => q.close()));
  await pool.end();
  connection.disconnect();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
