import { Db, purgeOutbox, sql } from '@superme/db';

export type Purge = { handles: string[]; sitemap: boolean };
/** Performs one purge (web revalidation, then CloudFront). Throws on failure. `ref` is unique per attempt. */
export type PurgeFn = (p: Purge, ref: string) => Promise<void>;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Records a purge as part of the caller's transaction (SM-002). It is carried out by `drainPurgeOutbox`. */
export async function recordPurge(tx: Tx | Db, handles: string[], sitemap: boolean): Promise<void> {
  if (!handles.length && !sitemap) return;
  await tx.insert(purgeOutbox).values({ handles, sitemap });
}

/** How long a claimed row is hidden from other drainers while it is being purged. */
const LEASE = '2 minutes';
/** From this attempt on, each failure is logged as `purge.stuck` (alarmed in monitoring.tf). */
export const STUCK_AFTER = 5;
const MAX_BACKOFF_S = 15 * 60;

export const backoffSeconds = (attempts: number) => Math.min(MAX_BACKOFF_S, 5 * 2 ** Math.max(0, attempts - 1));

/**
 * Carries out due purges. Rows are claimed with FOR UPDATE SKIP LOCKED and leased, so concurrent drainers never
 * take the same row and no transaction is held open during the HTTP calls. Success deletes the row; failure
 * schedules a retry with exponential backoff (5 s doubling, capped at 15 min) and never gives up.
 */
export async function drainPurgeOutbox(db: Db, purge: PurgeFn, batch = 20): Promise<{ done: number; failed: number }> {
  const claimed = await db.execute<{ id: string; handles: string[]; sitemap: boolean; attempts: number }>(sql`
    update purge_outbox set attempts = attempts + 1, next_attempt_at = now() + ${LEASE}::interval
    where id in (
      select id from purge_outbox where next_attempt_at <= now()
      order by next_attempt_at limit ${batch} for update skip locked
    )
    returning id, handles, sitemap, attempts`);
  let done = 0, failed = 0;
  for (const row of claimed.rows) {
    try {
      await purge({ handles: row.handles, sitemap: row.sitemap }, `${row.id}-${row.attempts}`);
      await db.execute(sql`delete from purge_outbox where id = ${row.id}`);
      done++;
    } catch (e) {
      failed++;
      const err = String((e as Error).message ?? e).slice(0, 300);
      const wait = backoffSeconds(row.attempts);
      await db.execute(sql`update purge_outbox set next_attempt_at = now() + ${`${wait} seconds`}::interval, last_error = ${err} where id = ${row.id}`);
      // Handles are public link names, not personal content; the error is an HTTP status or network message.
      const msg = row.attempts >= STUCK_AFTER ? 'purge.stuck' : 'purge.retry';
      console.error(JSON.stringify({ msg, id: row.id, attempts: row.attempts, retryInS: wait, err }));
    }
  }
  if (claimed.rows.length) console.log(JSON.stringify({ msg: 'purge.drain', done, failed }));
  return { done, failed };
}
