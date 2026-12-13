import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  and, auditLog, consents, Db, desc, drafts, eq, gt, ne, or, profiles, profileVersions, sessions, sql, users
} from '@superme/db';
import type { AdminStatsDto, AdminUserDetailDto, AdminUserListDto, AdminUserRow, PrivacyMode } from '@superme/shared';
import { apiError, notFound } from '../common/errors.js';
import { AuditService } from '../infra/audit.service.js';
import type { Queues } from '../infra/queues.js';
import { DB, QUEUES } from '../infra/tokens.js';
import { recordPurge } from '../jobs/purge.js';

const PAGE = 25;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ILIKE pattern for a literal substring: the user's % and _ are matched as characters, not wildcards. */
export const likeContains = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const encodeCursor = (createdAt: Date, id: string) => Buffer.from(`${createdAt.toISOString()}|${id}`).toString('base64url');
function decodeCursor(c: string): { at: Date; id: string } | null {
  const [at, id] = Buffer.from(c, 'base64url').toString().split('|');
  const d = new Date(at ?? '');
  return id && UUID.test(id) && !Number.isNaN(d.getTime()) ? { at: d, id } : null;
}

type Actor = { id: string; ip: string | null };

/**
 * Read-mostly admin queries plus suspend/restore. Every call writes an audit row in the same statement path
 * (recordIn), so an admin can't read or change anything without a record of it. Returns metadata only: no profile
 * content, drafts or IP addresses.
 */
@Injectable()
export class AdminService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(QUEUES) private readonly queues: Queues, private readonly audit: AuditService) {}

  private viewed(a: Actor, page: string, subject?: string, meta: Record<string, unknown> = {}) {
    return this.audit.recordIn(this.db, 'admin.view', { actor: a.id, subject, meta: { page, ...meta }, ip: a.ip });
  }

  async stats(a: Actor): Promise<AdminStatsDto> {
    await this.viewed(a, 'stats');
    const n = (col: unknown) => sql<number>`count(*) filter (where ${col})::int`;
    const [u] = await this.db.select({
      total: sql<number>`count(*)::int`,
      active: n(sql`${users.status} = 'active'`), suspended: n(sql`${users.status} = 'suspended'`),
      deleted: n(sql`${users.status} = 'deleted'`), admins: n(sql`${users.role} = 'admin' and ${users.status} = 'active'`),
      s1: n(sql`${users.createdAt} > now() - interval '1 day'`), s7: n(sql`${users.createdAt} > now() - interval '7 days'`),
      s30: n(sql`${users.createdAt} > now() - interval '30 days'`),
      i1: n(sql`${users.lastSignInAt} > now() - interval '1 day'`), i7: n(sql`${users.lastSignInAt} > now() - interval '7 days'`)
    }).from(users);
    const [p] = await this.db.select({
      total: sql<number>`count(*)::int`, published: n(sql`${profiles.publishedVersionId} is not null`),
      private: n(sql`${profiles.mode} = 'private'`), link: n(sql`${profiles.mode} = 'link'`), indexed: n(sql`${profiles.mode} = 'indexed'`)
    }).from(profiles);
    const [d] = await this.db.select({ total: sql<number>`count(*)::int`, failed: n(sql`${drafts.status} = 'failed'`) })
      .from(drafts).where(sql`${drafts.createdAt} > now() - interval '1 day'`);
    // Sign-ups per UTC day for the last 14 days, zero-filled.
    const perDay = await this.db.execute<{ day: string; count: number }>(sql`
      select to_char(d, 'YYYY-MM-DD') as day, count(u.id)::int as count
      from generate_series((now() at time zone 'utc')::date - 13, (now() at time zone 'utc')::date, interval '1 day') as d
      left join ${users} u on (u.created_at at time zone 'utc')::date = d::date
      group by d order by d`);
    return {
      users: { total: u!.total, active: u!.active, suspended: u!.suspended, deleted: u!.deleted, admins: u!.admins },
      signups: { last24h: u!.s1, last7d: u!.s7, last30d: u!.s30, perDay: perDay.rows.map((r) => ({ day: r.day, count: Number(r.count) })) },
      signIns: { last24h: u!.i1, last7d: u!.i7 },
      profiles: { total: p!.total, published: p!.published, byMode: { private: p!.private, link: p!.link, indexed: p!.indexed } },
      drafts: { last24h: d!.total, failedLast24h: d!.failed }
    };
  }

  private rowSelect = {
    id: users.id, email: users.email, status: users.status, role: users.role, createdAt: users.createdAt,
    lastSignInAt: users.lastSignInAt, deletedAt: users.deletedAt,
    handle: profiles.handle, mode: profiles.mode, publishedVersionId: profiles.publishedVersionId
  };

  private toRow(r: { id: string; email: string; status: AdminUserRow['status']; role: 'user' | 'admin'; createdAt: Date; lastSignInAt: Date | null; handle: string | null; mode: PrivacyMode | null; publishedVersionId: string | null }): AdminUserRow {
    return {
      id: r.id, email: r.email, status: r.status, admin: r.role === 'admin', createdAt: r.createdAt.toISOString(),
      lastSignInAt: r.lastSignInAt?.toISOString() ?? null,
      profile: r.handle && r.mode ? { handle: r.handle, mode: r.mode, published: !!r.publishedVersionId } : null
    };
  }

  /** Newest first, 25 a page. `q` matches part of the email or the handle (as literal text). */
  async listUsers(a: Actor, q: { q?: string; status?: AdminUserRow['status']; cursor?: string }): Promise<AdminUserListDto> {
    const cur = q.cursor ? decodeCursor(q.cursor) : null;
    if (q.cursor && !cur) throw apiError(HttpStatus.BAD_REQUEST, 'bad_cursor', 'Invalid page cursor');
    await this.viewed(a, 'users', undefined, { search: !!q.q, status: q.status ?? null, page: cur ? 'next' : 'first' });
    const pat = q.q ? likeContains(q.q) : null;
    const rows = await this.db.select(this.rowSelect).from(users).leftJoin(profiles, eq(profiles.userId, users.id))
      .where(and(
        pat ? or(sql`${users.email} ilike ${pat}`, sql`${profiles.handle} ilike ${pat}`) : undefined,
        q.status ? eq(users.status, q.status) : undefined,
        cur ? sql`(${users.createdAt}, ${users.id}) < (${cur.at.toISOString()}::timestamptz, ${cur.id}::uuid)` : undefined
      ))
      .orderBy(desc(users.createdAt), desc(users.id)).limit(PAGE + 1);
    const page = rows.slice(0, PAGE);
    const last = page[page.length - 1];
    return { users: page.map((r) => this.toRow(r)), next: rows.length > PAGE && last ? encodeCursor(last.createdAt, last.id) : null };
  }

  async userDetail(a: Actor, id: string): Promise<AdminUserDetailDto> {
    if (!UUID.test(id)) throw notFound('No such user');
    const r = (await this.db.select(this.rowSelect).from(users).leftJoin(profiles, eq(profiles.userId, users.id)).where(eq(users.id, id)).limit(1))[0];
    if (!r) throw notFound('No such user');
    await this.viewed(a, 'user', id);
    const p = (await this.db.select({ id: profiles.id, publishedAt: profiles.publishedAt, updatedAt: profiles.updatedAt }).from(profiles).where(eq(profiles.userId, id)).limit(1))[0];
    const versions = p ? (await this.db.select({ n: sql<number>`count(*)::int` }).from(profileVersions).where(eq(profileVersions.profileId, p.id)))[0]!.n : 0;
    const [s] = await this.db.select({ n: sql<number>`count(*)::int`, last: sql<Date | null>`max(${sessions.lastSeenAt})` })
      .from(sessions).where(and(eq(sessions.userId, id), gt(sessions.expiresAt, new Date())));
    const c = await this.db.select({ kind: consents.kind, noticeVersion: consents.noticeVersion, createdAt: consents.createdAt })
      .from(consents).where(eq(consents.userId, id)).orderBy(desc(consents.createdAt));
    const subjects = p ? or(eq(auditLog.subject, id), eq(auditLog.subject, p.id)) : eq(auditLog.subject, id);
    const act = await this.db.select({ action: auditLog.action, at: auditLog.createdAt, actor: auditLog.actorUserId }).from(auditLog)
      .where(and(or(eq(auditLog.actorUserId, id), subjects), ne(auditLog.action, 'admin.view')))
      .orderBy(desc(auditLog.createdAt)).limit(30);
    const row = this.toRow(r);
    const visible = row.status === 'active' && !!row.profile?.published && row.profile.mode !== 'private';
    return {
      user: { ...row, deletedAt: r.deletedAt?.toISOString() ?? null },
      profile: p && row.profile ? {
        handle: row.profile.handle, mode: row.profile.mode, published: row.profile.published,
        publishedAt: p.publishedAt?.toISOString() ?? null, updatedAt: p.updatedAt.toISOString(), versions,
        publicPath: visible ? `/${row.profile.handle}` : null
      } : null,
      sessions: { active: s!.n, lastSeenAt: s!.last ? new Date(s!.last).toISOString() : null },
      consents: c.map((x) => ({ kind: x.kind, noticeVersion: x.noticeVersion, createdAt: x.createdAt.toISOString() })),
      activity: act.map((x) => ({ action: x.action, at: x.at.toISOString(), byAdmin: x.action.startsWith('admin.') && x.actor !== id }))
    };
  }

  /** Loads a target for an admin action. Admins can't act on themselves or on other admins. */
  private async target(a: Actor, id: string) {
    if (!UUID.test(id)) throw notFound('No such user');
    const t = (await this.db.select({ id: users.id, status: users.status, role: users.role }).from(users).where(eq(users.id, id)).limit(1))[0];
    if (!t) throw notFound('No such user');
    if (t.id === a.id) throw apiError(HttpStatus.CONFLICT, 'self', 'You can’t do this to your own account.');
    if (t.role === 'admin') throw apiError(HttpStatus.CONFLICT, 'is_admin', 'This account is an admin. Remove the admin role on the server first.');
    if (t.status === 'deleted') throw apiError(HttpStatus.CONFLICT, 'deleted', 'This account has been deleted.');
    return t;
  }

  /**
   * Suspend: the account is signed out everywhere and can't sign in; its profile stops being served at once (the
   * public read path requires an active owner, SM-001) and cached copies are purged through the outbox (SM-002).
   * Restore reverses the status and purges again, so a cached "not found" doesn't linger.
   */
  async setStatus(a: Actor, id: string, status: 'active' | 'suspended', reason: string): Promise<AdminUserDetailDto> {
    const t = await this.target(a, id);
    if (t.status !== status) {
      await this.db.transaction(async (tx) => {
        const changed = await tx.update(users).set({ status }).where(and(eq(users.id, id), ne(users.status, 'deleted'))).returning({ id: users.id });
        if (!changed.length) throw apiError(HttpStatus.CONFLICT, 'deleted', 'This account has been deleted.');
        const ended = status === 'suspended' ? (await tx.delete(sessions).where(eq(sessions.userId, id)).returning({ id: sessions.id })).length : 0;
        const p = (await tx.select({ handle: profiles.handle }).from(profiles).where(eq(profiles.userId, id)).limit(1))[0];
        if (p) await recordPurge(tx, [p.handle], true);
        await this.audit.recordIn(tx, status === 'suspended' ? 'admin.suspend' : 'admin.unsuspend', { actor: a.id, subject: id, meta: { reason, sessionsEnded: ended }, ip: a.ip });
      });
      await this.nudgePurge();
    }
    return this.userDetail(a, id);
  }

  /** Signs the account out on every device, without suspending it. */
  async revokeSessions(a: Actor, id: string): Promise<{ ended: number }> {
    await this.target(a, id);
    const ended = await this.db.transaction(async (tx) => {
      const gone = await tx.delete(sessions).where(eq(sessions.userId, id)).returning({ id: sessions.id });
      await this.audit.recordIn(tx, 'admin.sessions_revoke', { actor: a.id, subject: id, meta: { sessions: gone.length }, ip: a.ip });
      return gone.length;
    });
    return { ended };
  }

  /** Same as ProfilesService.nudgePurge: best effort, the outbox row is the guarantee. */
  private async nudgePurge() {
    try {
      await this.queues.revalidate.add('drain', {}, { removeOnComplete: true, removeOnFail: 100 });
    } catch (e) {
      console.error(JSON.stringify({ msg: 'purge.nudge_failed', err: (e as Error).message }));
    }
  }
}
