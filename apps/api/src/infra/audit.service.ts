import { Inject, Injectable, Logger } from '@nestjs/common';
import { auditLog, Db } from '@superme/db';
import { DB } from './tokens.js';

@Injectable()
export class AuditService {
  private readonly log = new Logger('audit');
  constructor(@Inject(DB) private readonly db: Db) {}
  async record(action: string, opts: { actor?: string | null; subject?: string; meta?: Record<string, unknown>; ip?: string | null } = {}) {
    try {
      await this.db.insert(auditLog).values({ action, actorUserId: opts.actor ?? null, subject: opts.subject, meta: opts.meta, ip: opts.ip ?? null });
    } catch (e) {
      this.log.error(`audit write failed for ${action}: ${(e as Error).message}`);
    }
  }
}
