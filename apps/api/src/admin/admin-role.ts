import { auditLog, Db, eq, sql, users } from '@superme/db';

export type RoleResult = { ok: true; changed: boolean } | { ok: false; reason: 'no_account' | 'not_active' };

/**
 * Grants or revokes the admin role by email. Only run from the server (scripts/admin.ts); there is no API for it,
 * so a stolen admin session can't create more admins. The account must exist (signed in at least once) and be
 * active to be granted. Audited as admin.grant / admin.revoke with no actor (the server operator).
 */
export async function setAdminRole(db: Db, email: string, admin: boolean): Promise<RoleResult> {
  const u = (await db.select({ id: users.id, status: users.status, role: users.role }).from(users)
    .where(eq(sql`lower(${users.email})`, email.trim().toLowerCase())).limit(1))[0];
  if (!u) return { ok: false, reason: 'no_account' };
  if (admin && u.status !== 'active') return { ok: false, reason: 'not_active' };
  const role = admin ? 'admin' : 'user';
  if (u.role === role) return { ok: true, changed: false };
  await db.transaction(async (tx) => {
    await tx.update(users).set({ role }).where(eq(users.id, u.id));
    await tx.insert(auditLog).values({ action: admin ? 'admin.grant' : 'admin.revoke', actorUserId: null, subject: u.id, meta: { via: 'server' } });
  });
  return { ok: true, changed: true };
}

export async function listAdmins(db: Db): Promise<{ email: string; status: string }[]> {
  return db.select({ email: users.email, status: users.status }).from(users).where(eq(users.role, 'admin')).orderBy(users.email);
}
