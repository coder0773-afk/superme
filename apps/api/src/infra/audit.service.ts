import { Inject, Injectable, Logger } from '@nestjs/common';
import { auditLog, Db } from '@superme/db';
import { DB } from './tokens.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type AuditOpts = { actor?: string | null; subject?: string; meta?: Record<string, unknown>; ip?: string | null };

/**
 * Audit trail. Rows carry who, what and on which object, plus field NAMES where useful, never personal content
 * (SM-042). Two ways to write:
 *  - `recordIn(tx, ...)`: inside the caller's transaction, so the change and its audit row commit or fail together.
 *    Use it for security-relevant actions.
 *  - `record(...)`: best effort, after the fact; a failed write is logged and does not fail the request.
 */
@Injectable()
export class AuditService {
  private readonly log = new Logger('audit');
  constructor(@Inject(DB) private readonly db: Db) {}

  private row = (action: string, o: AuditOpts) => ({ action, actorUserId: o.actor ?? null, subject: o.subject, meta: o.meta, ip: o.ip ?? null });

  async recordIn(tx: Tx | Db, action: string, opts: AuditOpts = {}): Promise<void> {
    await tx.insert(auditLog).values(this.row(action, opts));
  }

  async record(action: string, opts: AuditOpts = {}): Promise<void> {
    try {
      await this.db.insert(auditLog).values(this.row(action, opts));
    } catch (e) {
      this.log.error(`audit write failed for ${action}: ${(e as Error).message}`);
    }
  }
}
