import { Db, sql } from '@superme/db';

/**
 * Deletes expired drafts and sessions in batches (SM-026), so one run never holds a long lock or a huge
 * transaction, and the whole job is bounded (`maxBatches`). `SKIP LOCKED` leaves alone any row another
 * transaction holds at that moment, such as a draft being claimed at sign-in; the next run picks it up.
 * Only rows already past `expires_at` are touched.
 */
export async function deleteExpired(db: Db, now = new Date(), batch = 500, maxBatches = 100): Promise<{ drafts: number; sessions: number }> {
  const at = now.toISOString();
  const run = async (table: 'drafts' | 'sessions') => {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const r = await db.execute(sql`
        delete from ${sql.identifier(table)} where id in (
          select id from ${sql.identifier(table)} where expires_at < ${at}::timestamptz
          order by expires_at limit ${batch} for update skip locked
        ) returning id`);
      total += r.rows.length;
      if (r.rows.length < batch) break;
    }
    return total;
  };
  return { drafts: await run('drafts'), sessions: await run('sessions') };
}
