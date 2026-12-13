import { Inject, Injectable } from '@nestjs/common';
import { and, Db, eq, gt, sessions, users } from '@superme/db';
import { AuditService } from '../infra/audit.service.js';
import { DB } from '../infra/tokens.js';
import { newToken, sha256 } from '../common/crypto.js';
import { SESSION_DAYS, SESSION_MAX_DAYS } from '../common/cookies.js';

const DAY_MS = 86400_000;

@Injectable()
export class SessionService {
  constructor(@Inject(DB) private readonly db: Db, private readonly audit: AuditService) {}

  async create(userId: string, ip: string | null, ua: string | null): Promise<string> {
    const token = newToken();
    await this.db.insert(sessions).values({
      userId, tokenHash: sha256(token), ip, userAgent: ua,
      expiresAt: new Date(Date.now() + SESSION_DAYS * DAY_MS)
    });
    return token;
  }

  /**
   * Resolve a cookie token to an active user. Sliding expiry, touched at most hourly, but never past
   * SESSION_MAX_DAYS after sign-in (SM-019): a stolen token that keeps being used still dies.
   */
  async resolve(token: string | undefined): Promise<{ sessionId: string; createdAt: Date; expiresAt: Date; role: 'user' | 'admin'; user: { id: string; email: string } } | null> {
    if (!token || token.length > 100) return null;
    const now = Date.now();
    const rows = await this.db
      .select({ sid: sessions.id, lastSeen: sessions.lastSeenAt, createdAt: sessions.createdAt, expiresAt: sessions.expiresAt, uid: users.id, email: users.email, status: users.status, role: users.role })
      .from(sessions).innerJoin(users, eq(users.id, sessions.userId))
      .where(and(
        eq(sessions.tokenHash, sha256(token)),
        gt(sessions.expiresAt, new Date(now)),
        gt(sessions.createdAt, new Date(now - SESSION_MAX_DAYS * DAY_MS))
      ))
      .limit(1);
    const r = rows[0];
    if (!r || r.status !== 'active') return null;
    let expiresAt = r.expiresAt;
    if (now - r.lastSeen.getTime() > 3600_000) {
      expiresAt = new Date(Math.min(now + SESSION_DAYS * DAY_MS, r.createdAt.getTime() + SESSION_MAX_DAYS * DAY_MS));
      await this.db.update(sessions).set({ lastSeenAt: new Date(now), expiresAt }).where(eq(sessions.id, r.sid));
    }
    return { sessionId: r.sid, createdAt: r.createdAt, expiresAt, role: r.role, user: { id: r.uid, email: r.email } };
  }

  /** Sign-out. Audited in the same transaction (SM-042). */
  async revoke(sessionId: string, actor: string, ip: string | null = null) {
    await this.db.transaction(async (tx) => {
      await tx.delete(sessions).where(eq(sessions.id, sessionId));
      await this.audit.recordIn(tx, 'session.revoke', { actor, subject: sessionId, ip });
    });
  }
  /** Sign-out everywhere. Audited with the number of sessions ended (SM-042). */
  async revokeAll(userId: string, ip: string | null = null) {
    await this.db.transaction(async (tx) => {
      const gone = await tx.delete(sessions).where(eq(sessions.userId, userId)).returning({ id: sessions.id });
      await this.audit.recordIn(tx, 'session.revoke_all', { actor: userId, subject: userId, meta: { sessions: gone.length }, ip });
    });
  }
}
