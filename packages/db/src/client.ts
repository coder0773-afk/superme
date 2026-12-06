import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

export type Db = NodePgDatabase<typeof schema>;

export type DbTimeouts = {
  /** Give up waiting for a connection (new or from a full pool) after this long. Default 5 s (SM-039). */
  connectMs?: number;
  /** Server-side `statement_timeout`. Off unless given: migrations and scripts may run long. */
  statementMs?: number;
};

export function createDb(url = process.env.DATABASE_URL, max = Number(process.env.DB_POOL_MAX ?? 10), t: DbTimeouts = {}): { db: Db; pool: pg.Pool } {
  if (!url) throw new Error('DATABASE_URL is not set');
  const pool = new pg.Pool({
    connectionString: url,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: t.connectMs ?? 5_000,
    ...(t.statementMs ? { statement_timeout: t.statementMs } : {}),
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined
  });
  return { db: drizzle(pool, { schema }), pool };
}
