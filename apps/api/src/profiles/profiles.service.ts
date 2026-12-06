import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  and, consents, Db, desc, drafts, eq, gt, handles, profiles, profileVersions, sessions, sql, users
} from '@superme/db';
import {
  autoHandle, defaultVisibility, MeDto, PrivacyMode, ProfileContent, PublicProfileDto, PublicProfileMetaDto, publicContent, Visibility
} from '@superme/shared';
import { sha256 } from '../common/crypto.js';
import { apiError, notFound } from '../common/errors.js';
import { AuditService } from '../infra/audit.service.js';
import type { Queues } from '../infra/queues.js';
import { DB, QUEUES } from '../infra/tokens.js';
import { recordPurge } from '../jobs/purge.js';

type ProfileRow = typeof profiles.$inferSelect;

@Injectable()
export class ProfilesService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(QUEUES) private readonly queues: Queues, private readonly audit: AuditService) {}

  private dto(p: ProfileRow): NonNullable<MeDto['profile']> {
    return {
      id: p.id, handle: p.handle, mode: p.mode, published: !!p.publishedVersionId, publishedAt: p.publishedAt?.toISOString() ?? null,
      content: p.content, visibility: p.visibility, coverSeed: p.coverSeed
    };
  }

  async mine(userId: string): Promise<ProfileRow | undefined> {
    return (await this.db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1))[0];
  }

  async me(user: { id: string; email: string }): Promise<MeDto> {
    const p = await this.mine(user.id);
    return { user, profile: p ? this.dto(p) : null };
  }

  /**
   * Wakes the worker to carry out recorded purges now. Best effort: the purge itself was written to the outbox in
   * the same transaction as the change (SM-002), and the worker also drains it on a timer, so a Redis outage here
   * must not fail a request whose change has already committed.
   */
  private async nudgePurge() {
    try {
      await this.queues.revalidate.add('drain', {}, { removeOnComplete: true, removeOnFail: 100 });
    } catch (e) {
      console.error(JSON.stringify({ msg: 'purge.nudge_failed', err: (e as Error).message }));
    }
  }

  /** Free handles are name-based with a random suffix; retried on the rare collision. */
  private async allocateHandle(tx: Parameters<Parameters<Db['transaction']>[0]>[0], name: string): Promise<string> {
    for (let i = 0; i < 8; i++) {
      const h = autoHandle(name);
      const taken = await tx.select({ h: handles.handle }).from(handles).where(eq(handles.handle, h)).limit(1);
      if (!taken.length) return h;
    }
    throw apiError(HttpStatus.SERVICE_UNAVAILABLE, 'handle_alloc', 'Couldn’t create your link. Please try again.');
  }

  /** First publish (or a fresh start from a new story): create or replace the profile from a claimed draft. */
  async publishFromDraft(userId: string, draftId: string, mode: PrivacyMode, contactEmail: string): Promise<MeDto['profile']> {
    const d = (await this.db.select().from(drafts).where(and(eq(drafts.id, draftId), eq(drafts.userId, userId))).limit(1))[0];
    if (!d) throw notFound('Draft not found. Verify your email in the same browser you wrote it in.');
    if (d.status !== 'ready' || !d.content) throw apiError(HttpStatus.CONFLICT, 'not_ready', 'The draft isn’t ready yet.');
    const content: ProfileContent = { ...d.content, contact: { ...d.content.contact, email: d.content.contact.email || contactEmail } };
    const row = await this.db.transaction(async (tx) => {
      const existing = (await tx.select().from(profiles).where(eq(profiles.userId, userId)).limit(1))[0];
      let p: ProfileRow;
      if (existing) {
        p = (await tx.update(profiles).set({ content, mode, updatedAt: new Date() }).where(eq(profiles.id, existing.id)).returning())[0]!;
      } else {
        const handle = await this.allocateHandle(tx, content.name);
        p = (await tx.insert(profiles).values({ userId, handle, mode, content, visibility: defaultVisibility(), coverSeed: Math.floor(Math.random() * 1000) }).returning())[0]!;
        await tx.insert(handles).values({ handle, profileId: p.id });
      }
      const v = (await tx.insert(profileVersions).values({ profileId: p.id, content: p.content, visibility: p.visibility, source: 'draft' }).returning())[0]!;
      p = (await tx.update(profiles).set({ publishedVersionId: v.id, publishedAt: new Date() }).where(eq(profiles.id, p.id)).returning())[0]!;
      await tx.delete(drafts).where(eq(drafts.id, draftId));
      await recordPurge(tx, [p.handle], true);
      return p;
    });
    await this.audit.record('profile.publish', { actor: userId, subject: row.id, meta: { from: 'draft', mode } });
    await this.nudgePurge();
    return this.dto(row);
  }

  /** Editor save: updates the working copy and, if the profile is live, publishes a new version. */
  async update(userId: string, patch: { content?: ProfileContent; visibility?: Visibility }): Promise<MeDto['profile']> {
    const p = await this.mine(userId);
    if (!p) throw notFound('You don’t have a profile yet');
    const content = patch.content ? { ...patch.content, photo: p.content.photo } : p.content;
    const visibility = patch.visibility ?? p.visibility;
    const row = await this.db.transaction(async (tx) => {
      let r = (await tx.update(profiles).set({ content, visibility, updatedAt: new Date() }).where(eq(profiles.id, p.id)).returning())[0]!;
      if (r.publishedVersionId) {
        const v = (await tx.insert(profileVersions).values({ profileId: r.id, content, visibility, source: 'edit' }).returning())[0]!;
        r = (await tx.update(profiles).set({ publishedVersionId: v.id, publishedAt: new Date() }).where(eq(profiles.id, r.id)).returning())[0]!;
      }
      await recordPurge(tx, [r.handle], false);
      return r;
    });
    await this.nudgePurge();
    return this.dto(row);
  }

  async setMode(userId: string, mode: PrivacyMode): Promise<MeDto['profile']> {
    const p = await this.mine(userId);
    if (!p) throw notFound('You don’t have a profile yet');
    const row = await this.db.transaction(async (tx) => {
      const r = (await tx.update(profiles).set({ mode, updatedAt: new Date() }).where(eq(profiles.id, p.id)).returning())[0]!;
      await recordPurge(tx, [r.handle], true);
      return r;
    });
    await this.audit.record('profile.mode', { actor: userId, subject: p.id, meta: { from: p.mode, to: mode } });
    await this.nudgePurge();
    return this.dto(row);
  }

  async shuffleCover(userId: string): Promise<MeDto['profile']> {
    const p = await this.mine(userId);
    if (!p) throw notFound('You don’t have a profile yet');
    const row = await this.db.transaction(async (tx) => {
      const r = (await tx.update(profiles).set({ coverSeed: (p.coverSeed + 1 + Math.floor(Math.random() * 97)) % 100000, updatedAt: new Date() }).where(eq(profiles.id, p.id)).returning())[0]!;
      await recordPurge(tx, [r.handle], false);
      return r;
    });
    await this.nudgePurge();
    return this.dto(row);
  }

  /**
   * The single authoritative visibility rule for visitors: the handle must exist and be active (or be a live
   * redirect), the owner active, a version published, and the profile not private. Anything else is "not found",
   * indistinguishable from a missing profile.
   */
  private async visibleRow(handle: string) {
    const h = handle.toLowerCase();
    if (!/^[a-z0-9-]{3,30}$/.test(h)) throw notFound();
    const rows = await this.db
      .select({ p: profiles, v: profileVersions, hActive: handles.active, hUntil: handles.redirectUntil })
      .from(handles)
      .innerJoin(profiles, eq(profiles.id, handles.profileId))
      .innerJoin(users, eq(users.id, profiles.userId))
      .leftJoin(profileVersions, eq(profileVersions.id, profiles.publishedVersionId))
      .where(and(eq(handles.handle, h), eq(users.status, 'active')))
      .limit(1);
    const r = rows[0];
    if (!r || !r.v || r.p.mode === 'private') throw notFound();
    if (!r.hActive) {
      if (r.hUntil && r.hUntil > new Date()) return { kind: 'redirect' as const, redirect: r.p.handle };
      throw notFound();
    }
    return { kind: 'visible' as const, p: r.p, v: r.v };
  }

  /**
   * Changes whenever anything a visitor could see changes. Every owner mutation (publish, edit, mode, cover)
   * bumps `updated_at`, and the version id, mode and cover seed are included as well. The web tier keys its
   * cached renders by this value, so a stale render can never be served after a change on any task (SM-001).
   */
  private epoch(p: ProfileRow): string {
    return sha256(`${p.publishedVersionId}|${p.mode}|${p.coverSeed}|${p.updatedAt.toISOString()}`).slice(0, 16);
  }

  /** Cheap, uncached visibility check the web tier performs before serving any cached profile render. */
  async getPublicMeta(handle: string): Promise<PublicProfileMetaDto> {
    const r = await this.visibleRow(handle);
    if (r.kind === 'redirect') return { redirect: r.redirect };
    return { handle: r.p.handle, epoch: this.epoch(r.p) };
  }

  /** Public read. Private profiles are indistinguishable from missing ones. Old handles redirect. */
  async getPublic(handle: string): Promise<PublicProfileDto | { redirect: string }> {
    const r = await this.visibleRow(handle);
    if (r.kind === 'redirect') return { redirect: r.redirect };
    return {
      handle: r.p.handle, mode: r.p.mode, content: publicContent(r.v.content, r.v.visibility), visibility: r.v.visibility,
      publishedAt: (r.p.publishedAt ?? r.v.createdAt).toISOString(), coverSeed: r.p.coverSeed, epoch: this.epoch(r.p)
    };
  }

  async sitemap(): Promise<{ handle: string; updatedAt: string }[]> {
    const rows = await this.db.select({ handle: profiles.handle, updatedAt: profiles.publishedAt })
      .from(profiles).innerJoin(users, eq(users.id, profiles.userId))
      .where(and(eq(profiles.mode, 'indexed'), sql`${profiles.publishedVersionId} is not null`, eq(users.status, 'active')))
      .orderBy(desc(profiles.publishedAt)).limit(50000);
    return rows.map((r) => ({ handle: r.handle, updatedAt: (r.updatedAt ?? new Date()).toISOString() }));
  }

  /** DPDP: everything we hold about the person, as JSON. */
  async export(userId: string) {
    const u = (await this.db.select().from(users).where(eq(users.id, userId)).limit(1))[0];
    const p = await this.mine(userId);
    const versions = p ? await this.db.select().from(profileVersions).where(eq(profileVersions.profileId, p.id)).orderBy(desc(profileVersions.createdAt)) : [];
    const c = await this.db.select().from(consents).where(eq(consents.userId, userId));
    const s = await this.db.select({ createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt, userAgent: sessions.userAgent }).from(sessions)
      .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, new Date())));
    const d = await this.db.select({ id: drafts.id, story: drafts.story, createdAt: drafts.createdAt }).from(drafts).where(eq(drafts.userId, userId));
    return { exportedAt: new Date().toISOString(), account: { email: u?.email, createdAt: u?.createdAt }, profile: p ?? null, versions, drafts: d, consents: c, activeSessions: s };
  }

  /** Erase now: the profile leaves the CDN immediately; the user row is anonymised. */
  async deleteAccount(userId: string, ip: string | null) {
    const p = await this.mine(userId);
    await this.db.transaction(async (tx) => {
      await tx.delete(profiles).where(eq(profiles.userId, userId));
      await tx.delete(drafts).where(eq(drafts.userId, userId));
      await tx.delete(sessions).where(eq(sessions.userId, userId));
      await tx.update(users).set({ status: 'deleted', deletedAt: new Date(), email: `deleted+${userId}@deleted.invalid` }).where(eq(users.id, userId));
      if (p) await recordPurge(tx, [p.handle], true);
    });
    await this.audit.record('user.delete', { actor: userId, ip });
    if (p) await this.nudgePurge();
  }
}
