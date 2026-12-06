import { Inject, Injectable } from '@nestjs/common';
import { and, Db, eq, gt, sessions, users } from '@superme/db';
import { DB } from '../infra/tokens.js';
import { newToken, sha256 } from '../common/crypto.js';
import { SESSION_DAYS } from '../common/cookies.js';

@Injectable()
export class SessionService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async create(userId: string, ip: string | null, ua: string | null): Promise<string> {
    const token = newToken();
    await this.db.insert(sessions).values({
      userId, tokenHash: sha256(token), ip, userAgent: ua,
      expiresAt: new Date(Date.now() + SESSION_DAYS * 86400_000)
    });
    return token;
  }

  /** Resolve a cookie token to an active user. Sliding expiry, touched at most hourly. */
  async resolve(token: string | undefined): Promise<{ sessionId: string; user: { id: string; email: string } } | null> {
    if (!token || token.length > 100) return null;
    const rows = await this.db
      .select({ sid: sessions.id, lastSeen: sessions.lastSeenAt, uid: users.id, email: users.email, status: users.status })
      .from(sessions).innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())))
      .limit(1);
    const r = rows[0];
    if (!r || r.status !== 'active') return null;
    if (Date.now() - r.lastSeen.getTime() > 3600_000) {
      await this.db.update(sessions).set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() + SESSION_DAYS * 86400_000) }).where(eq(sessions.id, r.sid));
    }
    return { sessionId: r.sid, user: { id: r.uid, email: r.email } };
  }

  async revoke(sessionId: string) { await this.db.delete(sessions).where(eq(sessions.id, sessionId)); }
  async revokeAll(userId: string) { await this.db.delete(sessions).where(eq(sessions.userId, userId)); }
}
