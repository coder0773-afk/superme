/**
 * Admin role management, run on the server only:
 *   node dist/scripts/admin.js grant <email>    the account must have signed in once
 *   node dist/scripts/admin.js revoke <email>
 *   node dist/scripts/admin.js list
 * Single server: cd /opt/superme && sudo docker compose run --rm api node dist/scripts/admin.js grant you@example.com
 * Changes apply on the admin's next request; revoking also ends admin access immediately.
 */
import { createDb } from '@superme/db';
import { listAdmins, setAdminRole } from '../admin/admin-role.js';

const [cmd, email] = process.argv.slice(2);
const { db, pool } = createDb(process.env.DATABASE_URL, 1);
let code = 0;
try {
  if (cmd === 'list') {
    const rows = await listAdmins(db);
    console.log(rows.length ? rows.map((r) => `${r.email}  (${r.status})`).join('\n') : 'No admins.');
  } else if ((cmd === 'grant' || cmd === 'revoke') && email) {
    const r = await setAdminRole(db, email, cmd === 'grant');
    if (!r.ok) {
      code = 1;
      console.error(r.reason === 'no_account'
        ? 'No account with that email. Sign in on the site once with it, then run this again.'
        : 'That account is suspended or deleted.');
    } else console.log(r.changed ? `${cmd === 'grant' ? 'Granted' : 'Revoked'} admin for ${email}.` : 'No change: already set.');
  } else {
    code = 2;
    console.error('Usage: node dist/scripts/admin.js grant <email> | revoke <email> | list');
  }
} finally {
  await pool.end();
}
process.exit(code);
