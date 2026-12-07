import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  and, auditLog, consents, Db, desc, drafts, eq, gt, handles, or, profiles, profileVersions, sessions, sql, users
} from '@superme/db';
import type { Redis } from 'ioredis';
import {
  autoHandle, defaultVisibility, MeDto, PrivacyMode, ProfileContent, PublicProfileDto, PublicProfileMetaDto, publicContent, Visibility
} from '@superme/shared';
import { hmac, sha256 } from '../common/crypto.js';
import { otpKeys } from '../config.js';
import { apiError, notFound } from '../common/errors.js';
import { AuditService } from '../infra/audit.service.js';
import type { Queues } from '../infra/queues.js';
import { DB, QUEUES, REDIS } from '../infra/tokens.js';
import { recordPurge } from '../jobs/purge.js';

type ProfileRow = typeof profiles.$inferSelect;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Thrown inside a savepoint to undo one handle attempt (createProfile). */
class HandleTaken extends Error {}

/** JSON with object keys sorted: Postgres jsonb returns keys in its own order, which must not count as a change. */
const canonical = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) =>
  x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x);

/** Names of the content fields (and "visibility") an edit changed: for the audit trail, never the values (SM-042). */
function changedFields(before: ProfileRow, content: ProfileContent, visibility: Visibility): string[] {
  const keys = Object.keys(content) as (keyof ProfileContent)[];
  const fields: string[] = keys.filter((k) => canonical(before.content[k]) !== canonical(content[k]));
  if (canonical(before.visibility) !== canonical(visibility)) fields.push('visibility');
  return fields.sort();
}

@Injectable()
export class ProfilesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(QUEUES) private readonly queues: Queues,
    private readonly audit: AuditService,
    @Inject(REDIS) private readonly redis: Redis
  ) {}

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

  /**
   * Creates the user's first profile under a fresh name-based handle (random suffix). Conflict-safe (SM-025): each
   * attempt runs in a savepoint and inserts with ON CONFLICT DO NOTHING, so a handle taken meanwhile (in `profiles`
   * or in `handles`) just undoes that attempt and tries another, instead of failing the request with a 500.
   * Returns null when the user's profile already exists, for example created by a concurrent first publish; that
   * insert waits for the other transaction, so by then its row is committed and the caller updates it.
   */
  private async createProfile(tx: Tx, userId: string, content: ProfileContent, mode: PrivacyMode): Promise<ProfileRow | null> {
    for (let i = 0; i < 8; i++) {
      const handle = autoHandle(content.name);
      const created = await tx.transaction(async (sp) => {
        const p = (await sp.insert(profiles)
          .values({ userId, handle, mode, content, visibility: defaultVisibility(), coverSeed: Math.floor(Math.random() * 1000) })
          .onConflictDoNothing().returning())[0];
        if (!p) return 'conflict' as const;
        const h = await sp.insert(handles).values({ handle, profileId: p.id }).onConflictDoNothing().returning({ handle: handles.handle });
        if (!h.length) throw new HandleTaken(); // rolls back this savepoint, profile row included
        return p;
      }).catch((e: unknown) => { if (e instanceof HandleTaken) return 'conflict' as const; throw e; });
      if (created !== 'conflict') return created;
      const mine = (await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.userId, userId)).limit(1))[0];
      if (mine) return null;
    }
    throw apiError(HttpStatus.SERVICE_UNAVAILABLE, 'handle_alloc', 'Couldn’t create your link. Please try again.');
  }

  /**
   * First publish (or a fresh start from a new story): create or replace the profile from a claimed draft.
   * `contactEmail` fills the profile's contact email only when the draft has none; pass '' unless the user opted in
   * to showing their sign-in email (SM-009).
   */
  async publishFromDraft(userId: string, draftId: string, mode: PrivacyMode, contactEmail = ''): Promise<MeDto['profile']> {
    // An expired draft can't be published, even in the window before the hourly cleanup deletes it (SM-025).
    const d = (await this.db.select().from(drafts)
      .where(and(eq(drafts.id, draftId), eq(drafts.userId, userId), gt(drafts.expiresAt, new Date()))).limit(1))[0];
    if (!d) throw notFound('Draft not found. Verify your email in the same browser you wrote it in.');
    if (d.status !== 'ready' || !d.content) throw apiError(HttpStatus.CONFLICT, 'not_ready', 'The draft isn’t ready yet.');
    const content: ProfileContent = { ...d.content, contact: { ...d.content.contact, email: d.content.contact.email || contactEmail } };
    const row = await this.db.transaction(async (tx) => {
      const existing = (await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.userId, userId)).limit(1))[0];
      let p = existing ? null : await this.createProfile(tx, userId, content, mode);
      if (!p) {
        // Replace an existing profile's content; also the outcome when a concurrent first publish created it.
        p = (await tx.update(profiles).set({ content, mode, updatedAt: new Date() }).where(eq(profiles.userId, userId)).returning())[0]!;
      }
      const v = (await tx.insert(profileVersions).values({ profileId: p.id, content: p.content, visibility: p.visibility, source: 'draft' }).returning())[0]!;
      p = (await tx.update(profiles).set({ publishedVersionId: v.id, publishedAt: new Date() }).where(eq(profiles.id, p.id)).returning())[0]!;
      await tx.delete(drafts).where(eq(drafts.id, draftId));
      await recordPurge(tx, [p.handle], true);
      await this.audit.recordIn(tx, 'profile.publish', { actor: userId, subject: p.id, meta: { from: 'draft', mode } });
      return p;
    });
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
      // Field names only, never values (SM-042).
      await this.audit.recordIn(tx, 'profile.update', { actor: userId, subject: p.id, meta: { fields: changedFields(p, content, visibility) } });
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
      await this.audit.recordIn(tx, 'profile.mode', { actor: userId, subject: p.id, meta: { from: p.mode, to: mode } });
      return r;
    });
    await this.nudgePurge();
    return this.dto(row);
  }

  async shuffleCover(userId: string): Promise<MeDto['profile']> {
    const p = await this.mine(userId);
    if (!p) throw notFound('You don’t have a profile yet');
    const row = await this.db.transaction(async (tx) => {
      const r = (await tx.update(profiles).set({ coverSeed: (p.coverSeed + 1 + Math.floor(Math.random() * 97)) % 100000, updatedAt: new Date() }).where(eq(profiles.id, p.id)).returning())[0]!;
      await recordPurge(tx, [r.handle], false);
      await this.audit.recordIn(tx, 'profile.cover', { actor: userId, subject: p.id });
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

  /** DPDP: everything we hold about the person, as JSON. Audited before anything is read (SM-042): no audit, no export. */
  async export(userId: string, ip: string | null = null) {
    await this.audit.recordIn(this.db, 'user.export', { actor: userId, ip });
    const u = (await this.db.select().from(users).where(eq(users.id, userId)).limit(1))[0];
    const p = await this.mine(userId);
    const versions = p ? await this.db.select().from(profileVersions).where(eq(profileVersions.profileId, p.id)).orderBy(desc(profileVersions.createdAt)) : [];
    const c = await this.db.select().from(consents).where(eq(consents.userId, userId));
    const s = await this.db.select({ createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt, userAgent: sessions.userAgent }).from(sessions)
      .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, new Date())));
    const d = await this.db.select({ id: drafts.id, story: drafts.story, createdAt: drafts.createdAt }).from(drafts).where(eq(drafts.userId, userId));
    // The account's own audit trail (SM-033): actions it took, and sign-in lockouts on its address (recorded under a
    // keyed hash of the address, otp.service.ts). Newest first, at most 1,000 rows.
    const lockoutSubject = u?.email ? `email:${hmac(otpKeys()[0]!, `audit:${u.email}`).slice(0, 24)}` : null;
    const activity = await this.db.select({ action: auditLog.action, at: auditLog.createdAt, ip: auditLog.ip, meta: auditLog.meta }).from(auditLog)
      .where(lockoutSubject ? or(eq(auditLog.actorUserId, userId), eq(auditLog.subject, lockoutSubject)) : eq(auditLog.actorUserId, userId))
      .orderBy(desc(auditLog.createdAt)).limit(1000);
    return { exportedAt: new Date().toISOString(), account: { email: u?.email, createdAt: u?.createdAt }, profile: p ?? null, versions, drafts: d, consents: c, activeSessions: s, activity };
  }

  /** Erase now: the profile leaves the CDN immediately; the user row is anonymised. */
  async deleteAccount(userId: string, ip: string | null) {
    const p = await this.mine(userId);
    const email = (await this.db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1))[0]?.email;
    await this.db.transaction(async (tx) => {
      await tx.delete(profiles).where(eq(profiles.userId, userId));
      await tx.delete(drafts).where(eq(drafts.userId, userId));
      await tx.delete(sessions).where(eq(sessions.userId, userId));
      await tx.update(users).set({ status: 'deleted', deletedAt: new Date(), email: `deleted+${userId}@deleted.invalid` }).where(eq(users.id, userId));
      if (p) await recordPurge(tx, [p.handle], true);
      await this.audit.recordIn(tx, 'user.delete', { actor: userId, ip });
    });
    if (p) await this.nudgePurge();
    if (email) await this.afterDelete(email);
  }

  /**
   * After the deletion has committed (SM-033): confirm it by email, and drop the Redis keys that hold the address
   * (pending codes and send counters; they would otherwise expire within an hour). Neither may undo or fail the
   * deletion, so errors are logged, not thrown.
   */
  private async afterDelete(email: string) {
    try {
      await this.queues.email.add('account-deleted', { to: email, template: 'account-deleted', data: {} });
    } catch (e) { console.error('account-deleted email not queued:', (e as Error).message); }
    try {
      await this.redis.del(`otp:${email}`, `otpdel:${email}`, `rl:otp:email:${email}`);
    } catch (e) { console.error('redis keys for a deleted account not removed:', (e as Error).message); }
  }
}
