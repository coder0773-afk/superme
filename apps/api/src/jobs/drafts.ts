import type { Job } from 'bullmq';
import { Db, drafts, eq } from '@superme/db';
import { AiGateway } from '../ai/ai-gateway.js';
import type { DraftJob } from '../infra/queues.js';

/** Generate or refine one draft. Retries on model errors; the last attempt falls back to rule-based drafting. */
export async function runDraft(db: Db, ai: AiGateway, job: Pick<Job<DraftJob>, "data" | "attemptsMade" | "opts">) {
  const d = (await db.select().from(drafts).where(eq(drafts.id, job.data.draftId)).limit(1))[0];
  if (!d) return 'gone';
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
      const fallback = new AiGateway({ apiKey: '', model: '', timeoutMs: 0 });
      const r = job.data.kind === 'refine' && d.content ? { content: d.content } : await fallback.draft(d.story, d.focus);
      await db.update(drafts).set({
        status: 'ready', content: r.content, updatedAt: new Date(),
        error: job.data.kind === 'refine' ? 'We couldn’t apply that change right now. Try again in a minute, or edit the fields directly.' : null,
        model: 'local-rules-fallback'
      }).where(eq(drafts.id, d.id));
      console.error(JSON.stringify({ msg: 'draft.fallback', rid: job.data.rid, draft: d.id, err: (e as Error).message }));
      return 'fallback';
    }
    await db.update(drafts).set({ status: 'queued', updatedAt: new Date() }).where(eq(drafts.id, d.id));
    throw e;
  }
}

