/**
 * SM-008: the production build sends a CSP that forbids inline event handlers and plugins, on app pages and on the
 * pages the API proxy serves. Needs the production build; no API.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertBuilt, startTask, stopTasks, type Task } from './standalone';

const tasks: Task[] = [];
beforeAll(async () => { assertBuilt(); tasks.push(await startTask('csp', {})); });
afterAll(() => stopTasks(tasks));

const directives = (csp: string) => new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k!, v]));

describe('content security policy (SM-008)', () => {
  it.each(['/', '/privacy', '/sign-in', '/create'])('%s forbids inline event handlers, plugins and framing', async (path) => {
    const r = await fetch(`${tasks[0]!.url}${path}`, { signal: AbortSignal.timeout(10_000) });
    expect(r.status).toBe(200);
    const d = directives(r.headers.get('content-security-policy') ?? '');
    expect(d.get('script-src-attr')).toEqual(["'none'"]);
    expect(d.get('object-src')).toEqual(["'none'"]);
    expect(d.get('frame-ancestors')).toEqual(["'none'"]);
    expect(d.get('script-src')).not.toContain("'unsafe-eval'");
    expect(d.get('connect-src')).toEqual(["'self'"]);
  });
});
