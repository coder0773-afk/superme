/** SM-043: the build guard that stops a web image whose /api/v1 proxy points somewhere unreachable. */
import { describe, expect, it } from 'vitest';
import { checkApiRewrite } from '../scripts/check-api-rewrite.mjs';

const manifest = (destination: string) => ({ rewrites: { beforeFiles: [], afterFiles: [{ source: '/api/v1/:path*', destination }], fallback: [] } });

describe('checkApiRewrite (SM-043)', () => {
  it('passes when the baked destination is the expected internal API', () => {
    expect(checkApiRewrite(manifest('http://api:4000/:path*'), 'http://api:4000')).toEqual([]);
    expect(checkApiRewrite(manifest('http://api:4000/:path*'), 'http://api:4000/')).toEqual([]);
  });
  it('fails for the default localhost destination an image gets without the build argument', () => {
    expect(checkApiRewrite(manifest('http://localhost:4000/:path*'), 'http://api:4000')).toHaveLength(1);
    expect(checkApiRewrite(manifest('http://localhost:4000/:path*'), 'http://localhost:4000').join()).toMatch(/loopback/);
  });
  it('allows loopback only when asked (local and CI builds)', () => {
    expect(checkApiRewrite(manifest('http://localhost:4000/:path*'), 'http://localhost:4000', { allowLoopback: true })).toEqual([]);
  });
  it('fails when the rewrite is missing or the setting is absent', () => {
    expect(checkApiRewrite({ rewrites: { afterFiles: [] } }, 'http://api:4000')).toHaveLength(1);
    expect(checkApiRewrite(manifest('http://api:4000/:path*'), undefined)).toHaveLength(1);
    expect(checkApiRewrite(manifest('http://api:4000/:path*'), 'not a url')).toHaveLength(1);
  });
});
