import { Inject, Injectable } from '@nestjs/common';
import { and, consents, Db, drafts, eq, gt, isNull, sql, users } from '@superme/db';
import { LIMITS } from '@superme/shared';
import { config } from '../config.js';
import { sha256 } from '../common/crypto.js';
import { AuditService } from '../infra/audit.service.js';
import { DB } from '../infra/tokens.js';
import { SessionService } from './session.service.js';

@Injectable()
export class AuthService {
  constructor(@Inject(DB) private readonly db: Db, private readonly sessions: SessionService, private readonly audit: AuditService) {}

  async userExists(email: string): Promise<boolean> {
    const r = await this.db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email}`).limit(1);
    return r.length > 0;
  }

  /**
   * Called after a correct OTP: find or create the user, record consent, open a session and
   * claim any anonymous drafts from this browser.
   */
  async signIn(email: string, anonToken: string | undefined, ip: string | null, ua: string | null, consented: boolean) {
    const result = await this.db.transaction(async (tx) => {
      const found = await tx.select().from(users).where(sql`lower(${users.email}) = ${email}`).limit(1);
      let user = found[0];
      let created = false;
      if (!user) {
        user = (await tx.insert(users).values({ email }).returning())[0]!;
        created = true;
      } else if (user.status !== 'active') {
        return { blocked: true as const };
      }
      await tx.update(users).set({ lastSignInAt: new Date() }).where(eq(users.id, user.id));
      if (consented) await tx.insert(consents).values([
        { userId: user.id, kind: 'terms_and_privacy', noticeVersion: config().NOTICE_VERSION, ip, userAgent: ua },
        { userId: user.id, kind: 'age_18_plus', noticeVersion: config().NOTICE_VERSION, ip, userAgent: ua }
      ]);
      let claimed = 0;
      if (anonToken) {
        // Only unexpired drafts can be claimed; once owned by the account they are kept for
        // ownedDraftTtlDays from now (SM-026).
        const now = new Date();
        const r = await tx.update(drafts).set({ userId: user.id, anonTokenHash: null, expiresAt: new Date(now.getTime() + LIMITS.ownedDraftTtlDays * 86400_000) })
          .where(and(eq(drafts.anonTokenHash, sha256(anonToken)), isNull(drafts.userId), gt(drafts.expiresAt, now))).returning({ id: drafts.id });
        claimed = r.length;
      }
      return { blocked: false as const, user, created, claimed };
    });
    if (result.blocked) return null;
    const token = await this.sessions.create(result.user.id, ip, ua);
    await this.audit.record(result.created ? 'user.signup' : 'user.signin', { actor: result.user.id, ip, meta: { claimedDrafts: result.claimed } });
    return { token, user: { id: result.user.id, email: result.user.email }, created: result.created };
  }
}
