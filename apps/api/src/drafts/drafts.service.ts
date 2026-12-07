import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Db, drafts, eq } from '@superme/db';
import { DraftDto, Focus, LIMITS, ProfileContent } from '@superme/shared';
import { sha256 } from '../common/crypto.js';
import { apiError, notFound } from '../common/errors.js';
import { RateLimitService } from '../infra/rate-limit.service.js';
import type { Queues } from '../infra/queues.js';
import { DB, QUEUES } from '../infra/tokens.js';

export type Owner = { userId?: string; anonToken?: string };
type DraftRow = typeof drafts.$inferSelect;

export const toDto = (d: DraftRow): DraftDto => ({
  id: d.id, status: d.status, story: d.story, focus: d.focus, content: d.content ?? null, error: d.error, claimed: !!d.userId
});

@Injectable()
export class DraftsService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(QUEUES) private readonly queues: Queues, private readonly limits: RateLimitService) {}

  async create(owner: Owner, story: string, focus: Focus, ip: string | null): Promise<DraftDto> {
    if (owner.userId) await this.limits.hit(`draft:user:${owner.userId}`, LIMITS.draftsPerUserPerDay, 86400, 'You’ve made a lot of drafts today. Try again tomorrow, or edit this one.');
    else await this.limits.hit(`draft:anon:${sha256(owner.anonToken!)}`, LIMITS.draftsPerAnonPerDay, 86400, 'You’ve made a few drafts already. Verify your email to make more.');
    if (ip) await this.limits.hit(`draft:ip:${ip}`, 30, 86400);
    const row = (await this.db.insert(drafts).values({
      story, focus,
      userId: owner.userId ?? null,
      anonTokenHash: owner.userId ? null : sha256(owner.anonToken!),
      expiresAt: new Date(Date.now() + (owner.userId ? LIMITS.ownedDraftTtlDays : LIMITS.anonDraftTtlDays) * 86400_000)
    }).returning())[0]!;
    // One generate job per draft, even if this call is retried (SM-026).
    await this.queues.drafts.add('generate', { draftId: row.id, kind: 'generate' }, { jobId: `generate-${row.id}` });
    return toDto(row);
  }

  async get(owner: Owner, id: string): Promise<DraftRow> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Draft not found');
    const d = (await this.db.select().from(drafts).where(eq(drafts.id, id)).limit(1))[0];
    const mine = d && ((owner.userId && d.userId === owner.userId) || (owner.anonToken && !d.userId && d.anonTokenHash === sha256(owner.anonToken)));
    if (!d || !mine || d.expiresAt < new Date()) throw notFound('Draft not found');
    return d;
  }

  async refine(owner: Owner, id: string, instruction: string): Promise<DraftDto> {
    const d = await this.get(owner, id);
    if (d.status !== 'ready' || !d.content) throw apiError(HttpStatus.CONFLICT, 'not_ready', 'The draft isn’t ready yet.');
    await this.limits.hit(`refine:${id}`, 15, 86400, 'That’s a lot of changes for one draft. Edit the fields directly instead.');
    const row = (await this.db.update(drafts).set({ status: 'queued', error: null, updatedAt: new Date() }).where(eq(drafts.id, id)).returning())[0]!;
    const queuedAt = row.updatedAt.toISOString();
    await this.queues.drafts.add('refine', { draftId: id, kind: 'refine', instruction, queuedAt }, { jobId: `refine-${id}-${row.updatedAt.getTime()}` });
    return toDto(row);
  }

  async update(owner: Owner, id: string, content: ProfileContent): Promise<DraftDto> {
    const d = await this.get(owner, id);
    if (d.status !== 'ready') throw apiError(HttpStatus.CONFLICT, 'not_ready', 'The draft isn’t ready yet.');
    // `photo` is server-owned (no upload yet): keep the draft's own, never the client's (SM-008). Publishing copies
    // the draft, so a client value here would otherwise reach the public page.
    const safe = { ...content, photo: d.content?.photo ?? '' };
    const row = (await this.db.update(drafts).set({ content: safe, updatedAt: new Date() }).where(eq(drafts.id, id)).returning())[0]!;
    return toDto(row);
  }
}
