import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createDb } from './client.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const { db, pool } = createDb(process.env.DATABASE_URL, 1);
await migrate(db, { migrationsFolder: path.resolve(here, '../migrations') });
await pool.end();
console.log('migrations applied');
