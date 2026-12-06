/** Runs copies of the production standalone build as separate "tasks" for integration tests. */
import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { AddressInfo, createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const WEB = path.resolve(import.meta.dirname, '..');
const STANDALONE = path.join(WEB, '.next', 'standalone');

export type Task = { name: string; url: string; proc: ChildProcess; dir: string };

export const freePort = () => new Promise<number>((ok) => { const s = netServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as AddressInfo).port; s.close(() => ok(p)); }); });

export function assertBuilt() {
  if (!existsSync(path.join(STANDALONE, 'apps', 'web', 'server.js'))) throw new Error('Run `next build` first (pnpm --filter @superme/web test:standalone).');
}

export async function startTask(name: string, env: Record<string, string>): Promise<Task> {
  const dir = mkdtempSync(path.join(tmpdir(), `superme-web-${name}-`));
  cpSync(STANDALONE, dir, { recursive: true });
  cpSync(path.join(WEB, '.next', 'static'), path.join(dir, 'apps', 'web', '.next', 'static'), { recursive: true });
  const port = await freePort();
  const proc = spawn(process.execPath, [path.join('apps', 'web', 'server.js')], {
    cwd: dir,
    // Bind like the container does (Dockerfile: HOSTNAME=0.0.0.0). Binding 127.0.0.1 makes Next treat the proxy's
    // same-origin rewrites as external (NextURL renames loopback IPs to "localhost") and loop; see proxy.ts.
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port), HOSTNAME: '0.0.0.0', NEXT_TELEMETRY_DISABLED: '1', ...env },
    stdio: 'ignore'
  });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${url}/privacy`)).ok) return { name, url, proc, dir }; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`web task ${name} did not start`);
}

export async function stopTasks(tasks: Task[]) {
  for (const t of tasks) t.proc.kill();
  await new Promise((r) => setTimeout(r, 500));
  for (const t of tasks) { try { rmSync(t.dir, { recursive: true, force: true }); } catch { /* Windows may hold files briefly */ } }
}
