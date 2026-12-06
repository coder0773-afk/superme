/**
 * SM-001 / SM-002 regression: privacy changes must hold on EVERY web task, without relying on
 * cache invalidation reaching that task.
 *
 * Setup mirrors production: two copies of the standalone build (two ECS tasks, separate disks and
 * memory) in front of one API. The API is a small in-process mock so the test needs no Postgres
 * or Redis. The worker's revalidation is simulated by POSTing /api/revalidate to task A only,
 * which is exactly what `http://web:3000` via Service Connect does today.
 *
 * Requires a production build first: `pnpm --filter @superme/web test:privacy` builds, then runs this.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { AddressInfo, createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defaultVisibility, emptyProfile, type PrivacyMode, type ProfileContent, type Visibility } from '@superme/shared';

const WEB = path.resolve(import.meta.dirname, '..');
const STANDALONE = path.join(WEB, '.next', 'standalone');
const SECRET = 'privacy-test-revalidate-secret';
let HANDLE = '';
let seq = 0;
const EMAIL = 'asha@example.com';

/* ---------------- mock API (the authoritative source of truth) ---------------- */

type Row = { mode: PrivacyMode; content: ProfileContent; visibility: Visibility; coverSeed: number; version: number };
const db = new Map<string, Row>();
let apiDown = false;

function publicDto(handle: string, r: Row) {
  const content = structuredClone(r.content);
  if (!r.visibility.email) content.contact.email = '';
  return { handle, mode: r.mode, content, visibility: r.visibility, publishedAt: new Date(0).toISOString(), coverSeed: r.coverSeed, epoch: `v${r.version}` };
}

function startApi(): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    if (apiDown) { req.socket.destroy(); return; }
    const u = new URL(req.url ?? '/', 'http://x');
    const send = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (u.pathname === '/public/sitemap') return send(200, []);
    const m = u.pathname.match(/^\/public\/profiles\/([a-z0-9-]+)(\/meta)?$/);
    if (m) {
      const r = db.get(m[1]!);
      if (!r || r.mode === 'private') return send(404, { error: { code: 'not_found', message: 'Not found' } });
      return send(200, m[2] ? { handle: m[1], epoch: `v${r.version}` } : publicDto(m[1]!, r));
    }
    send(404, { error: { code: 'not_found', message: 'Not found' } });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })));
}

/** Owner action: change the row (the API is correct immediately, as in production). */
function change(fn: (r: Row) => void) {
  const r = db.get(HANDLE)!;
  fn(r);
  r.version += 1;
}

/* ---------------- two web tasks ---------------- */

const freePort = () => new Promise<number>((ok) => { const s = netServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as AddressInfo).port; s.close(() => ok(p)); }); });

type Task = { name: string; url: string; proc: ChildProcess; dir: string };
const tasks: Task[] = [];
let api: { server: Server; url: string };

async function startTask(name: string): Promise<Task> {
  const dir = mkdtempSync(path.join(tmpdir(), `superme-web-${name}-`));
  cpSync(STANDALONE, dir, { recursive: true });
  cpSync(path.join(WEB, '.next', 'static'), path.join(dir, 'apps', 'web', '.next', 'static'), { recursive: true });
  const port = await freePort();
  const proc = spawn(process.execPath, [path.join('apps', 'web', 'server.js')], {
    cwd: dir,
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port), HOSTNAME: '0.0.0.0', API_INTERNAL_URL: api.url, REVALIDATE_SECRET: SECRET, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore'
  });
  // Bind like the container does (Dockerfile: HOSTNAME=0.0.0.0). Binding 127.0.0.1 makes Next treat the proxy's
  // same-origin rewrites as external (NextURL renames loopback IPs to "localhost") and loop; see proxy.ts.
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${url}/privacy`)).ok) return { name, url, proc, dir }; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`web task ${name} did not start`);
}

const A = () => tasks[0]!;
const B = () => tasks[1]!;
// A hang is a failure, not a stuck suite.
const get = (t: Task, p: string) => fetch(`${t.url}${p}`, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });

/** What the worker does today: purge reaches ONE task only. */
async function revalidateOnly(t: Task) {
  const r = await fetch(`${t.url}/api/revalidate`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-revalidate-secret': SECRET },
    body: JSON.stringify({ tags: [`profile:${HANDLE}`], paths: [`/${HANDLE}`] })
  });
  expect(r.status).toBe(200);
}

/** Load the profile on both tasks so each has it in its own cache. */
async function warm() {
  for (const t of tasks) {
    const r = await get(t, `/${HANDLE}`);
    expect(r.status, `warm ${t.name}`).toBe(200);
    expect(await r.text()).toContain('Asha Verma');
  }
}

beforeAll(async () => {
  if (!existsSync(path.join(STANDALONE, 'apps', 'web', 'server.js'))) throw new Error('Run `next build` first (pnpm --filter @superme/web test:privacy).');
  api = await startApi();
  tasks.push(await startTask('A'), await startTask('B'));
});

afterAll(async () => {
  for (const t of tasks) { t.proc.kill(); }
  await new Promise((r) => setTimeout(r, 500));
  for (const t of tasks) { try { rmSync(t.dir, { recursive: true, force: true }); } catch { /* Windows may hold files briefly */ } }
  api?.server.close();
});

beforeEach(() => {
  apiDown = false;
  // A fresh handle per test, so one test's cached state cannot leak into the next.
  HANDLE = `asha-verma-t${++seq}`;
  const content = { ...emptyProfile(), name: 'Asha Verma', headline: 'Product designer in Pune', contact: { email: EMAIL, phone: '' } };
  db.set(HANDLE, { mode: 'link', content, visibility: defaultVisibility(), coverSeed: 7, version: Date.now() });
});

describe('profile privacy across multiple web tasks (SM-001)', () => {
  it('public → private: every task returns 404, even the one the purge never reached', async () => {
    await warm();
    change((r) => { r.mode = 'private'; });
    await revalidateOnly(A());
    expect((await get(A(), `/${HANDLE}`)).status).toBe(404);
    expect((await get(B(), `/${HANDLE}`)).status).toBe(404);
  });

  it('public → private with NO purge at all (invalidation lost): still 404 everywhere', async () => {
    await warm();
    change((r) => { r.mode = 'private'; });
    for (const t of tasks) expect((await get(t, `/${HANDLE}`)).status, t.name).toBe(404);
  });

  it('hiding a field takes effect on every task without a purge', async () => {
    await warm();
    for (const t of tasks) expect(await (await get(t, `/${HANDLE}`)).text()).toContain(EMAIL);
    change((r) => { r.visibility = { ...r.visibility, email: false }; });
    for (const t of tasks) {
      const r = await get(t, `/${HANDLE}`);
      expect(r.status).toBe(200);
      expect(await r.text(), t.name).not.toContain(EMAIL);
    }
  });

  it('concurrent reads after the change never return the private profile', async () => {
    await warm();
    change((r) => { r.mode = 'private'; });
    const statuses = await Promise.all(Array.from({ length: 20 }, (_, i) => get(tasks[i % 2]!, `/${HANDLE}`).then((r) => r.status)));
    expect(new Set(statuses)).toEqual(new Set([404]));
  });

  it('private → public: every task serves the profile immediately', async () => {
    change((r) => { r.mode = 'private'; });
    for (const t of tasks) expect((await get(t, `/${HANDLE}`)).status).toBe(404);
    change((r) => { r.mode = 'link'; });
    for (const t of tasks) expect((await get(t, `/${HANDLE}`)).status, t.name).toBe(200);
  });

  it('the share image of a private profile is not served', async () => {
    for (const t of tasks) expect((await get(t, `/${HANDLE}/opengraph-image`)).status).toBe(200);
    change((r) => { r.mode = 'private'; });
    for (const t of tasks) expect((await get(t, `/${HANDLE}/opengraph-image`)).status, t.name).toBe(404);
  });

  it('fails closed: if the privacy check cannot reach the API, cached content is not served', async () => {
    await warm();
    apiDown = true;
    for (const t of tasks) {
      const r = await get(t, `/${HANDLE}`);
      expect(r.status, t.name).toBe(503);
      expect(r.headers.get('cache-control') ?? '').toContain('no-store');
    }
  });

  it('edge cache lifetime for profile pages is short and bounded', async () => {
    const cc = (await get(A(), `/${HANDLE}`)).headers.get('cache-control') ?? '';
    const sMaxAge = Number(cc.match(/s-maxage=(\d+)/)?.[1] ?? 'NaN');
    const swr = Number(cc.match(/stale-while-revalidate=(\d+)/)?.[1] ?? '0');
    expect(sMaxAge).toBeLessThanOrEqual(60);
    expect(sMaxAge + swr).toBeLessThanOrEqual(300);
  });

  it('internal render paths cannot be requested directly', async () => {
    const r = await get(A(), `/profile-render/${HANDLE}/v1`);
    expect(r.status).toBe(404);
  });

  it('mixed-case handles redirect to the canonical lowercase link', async () => {
    const r = await get(A(), `/${HANDLE.toUpperCase()}`);
    expect([301, 308]).toContain(r.status);
    expect(r.headers.get('location')).toMatch(new RegExp(`/${HANDLE}$`));
  });
});
