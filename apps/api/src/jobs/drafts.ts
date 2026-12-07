import type { Job } from 'bullmq';
import { and, Db, drafts, eq, inArray, lt, sql } from '@superme/db';
import { AiGateway } from '../ai/ai-gateway.js';
import type { DraftJob } from '../infra/queues.js';

type DraftRow = typeof drafts.$inferSelect;
const REFINE_FAILED = 'We couldn’t apply that change right now. Try again in a minute, or edit the fields directly.';

/**
 * Leave the draft usable when the model can't help: a refine keeps the current content with a message; a first
 * draft gets the rule-based drafter's version. Used after the last failed attempt and by the stuck-draft sweeper.
 * `onlyIfUnchanged` (the sweeper): write only if the row is still exactly as read, so a job that finishes in the
 * meantime is never overwritten. Returns whether the row was written.
 */
async function fallBack(db: Db, d: DraftRow, refine: boolean, onlyIfUnchanged = false): Promise<boolean> {
  const content = refine && d.content ? d.content : (await new AiGateway({ apiKey: '', model: '', timeoutMs: 0 }).draft(d.story, d.focus)).content;
  const where = onlyIfUnchanged
    // Compared at millisecond precision: Postgres keeps microseconds, a JS Date only milliseconds.
    ? and(eq(drafts.id, d.id), eq(drafts.status, d.status), sql`date_trunc('milliseconds', ${drafts.updatedAt}) = ${d.updatedAt.toISOString()}::timestamptz`)
    : eq(drafts.id, d.id);
  const r = await db.update(drafts).set({
    status: 'ready', content, updatedAt: new Date(), error: refine ? REFINE_FAILED : null, model: 'local-rules-fallback'
  }).where(where).returning({ id: drafts.id });
  return r.length > 0;
}

/**
 * True when this job's work is already done, so a re-delivered or duplicate job must not redo it (SM-026):
 *  - generate: the draft is ready with content. Running again would overwrite the person's edits.
 *  - refine: the draft became ready after this refine was queued (`queuedAt`). Running again would apply the
 *    instruction twice. Jobs from before this change carry no `queuedAt` and run as before.
 */
function alreadyDone(d: DraftRow, data: DraftJob): boolean {
  if (d.status !== 'ready' || !d.content) return false;
  if (data.kind === 'generate') return true;
  return !!data.queuedAt && d.updatedAt.getTime() > Date.parse(data.queuedAt);
}

/** Generate or refine one draft. Retries on model errors; the last attempt falls back to rule-based drafting. */
export async function runDraft(db: Db, ai: AiGateway, job: Pick<Job<DraftJob>, "data" | "attemptsMade" | "opts">) {
  const d = (await db.select().from(drafts).where(eq(drafts.id, job.data.draftId)).limit(1))[0];
  if (!d) return 'gone';
  if (alreadyDone(d, job.data)) {
    console.log(JSON.stringify({ msg: 'draft.duplicate', rid: job.data.rid, draft: d.id, kind: job.data.kind }));
    return 'duplicate';
  }
  await db.update(drafts).set({ status: 'generating', updatedAt: new Date() }).where(eq(drafts.id, d.id));
  try {
    const r = job.data.kind === 'refine' && d.content
      ? await ai.refine(d.story, d.content, job.data.instruction ?? '', d.focus)
      : await ai.draft(d.story, d.focus, d.content ?? undefined);
    await db.update(drafts).set({
      status: 'ready', content: r.content, error: null, model: r.model, promptVersion: r.promptVersion,
      inputTokens: r.inputTokens ?? null, outputTokens: r.outputTokens ?? null, latencyMs: r.latencyMs, updatedAt: new Date()
    }).where(eq(drafts.id, d.id));
    // Story text is never logged: only sizes, model and timing.
    console.log(JSON.stringify({ msg: 'draft.ready', rid: job.data.rid, draft: d.id, kind: job.data.kind, model: r.model, in: r.inputTokens, out: r.outputTokens, ms: r.latencyMs }));
    return 'ok';
  } catch (e) {
    const last = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    if (last) {
      // Fall back to the rule-based drafter so the person is never left with nothing.
      await fallBack(db, d, job.data.kind === 'refine');
      console.error(JSON.stringify({ msg: 'draft.fallback', rid: job.data.rid, draft: d.id, err: (e as Error).message }));
      return 'fallback';
    }
    await db.update(drafts).set({ status: 'queued', updatedAt: new Date() }).where(eq(drafts.id, d.id));
    throw e;
  }
}

/** How long a draft may sit in queued or generating before the sweeper takes over. Well above a normal job
 * (two model attempts with backoff), so a busy queue is not mistaken for a lost job. */
export const STUCK_DRAFT_MS = 15 * 60_000;

/**
 * Drafts whose job was lost (Redis failover, a worker killed twice so BullMQ gives up without running the
 * fallback) would otherwise stay queued or generating forever (SM-026). Gives each one the fallback: a refine keeps
 * its content with a message, a first draft gets the rule-based version. Bounded per run.
 */
export async function sweepStuckDrafts(db: Db, now = Date.now(), limit = 100): Promise<number> {
  const stuck = await db.select().from(drafts)
    .where(and(inArray(drafts.status, ['queued', 'generating']), lt(drafts.updatedAt, new Date(now - STUCK_DRAFT_MS))))
    .limit(limit);
  let swept = 0;
  for (const d of stuck) if (await fallBack(db, d, !!d.content, true)) swept++;
  if (swept) console.error(JSON.stringify({ msg: 'draft.swept', count: swept }));
  return swept;
}
