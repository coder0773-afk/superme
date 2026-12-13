import { describe, expect, it } from 'vitest';
import { browserApiAllowed } from '../lib/browser-api';

describe('browserApiAllowed (SM-015)', () => {
  it('ignores non-API paths', () => {
    for (const p of ['/', '/clara-novak', '/api', '/api/v2/public', '/api/v1x/public', '/dashboard']) expect(browserApiAllowed(p), p).toBeNull();
  });
  it('allows only the app routes, by exact first segment', () => {
    for (const p of ['/api/v1/auth/otp/verify', '/api/v1/drafts', '/api/v1/drafts/abc/refine', '/api/v1/me', '/api/v1/me/export', '/api/v1/health', '/API/V1/me', '/api/v1/admin/stats', '/api/v1/admin/users/x/status'])
      expect(browserApiAllowed(p), p).toBe(true);
    for (const p of ['/api/v1/public/sitemap', '/api/v1/Public/sitemap', '/api/v1/%70ublic', '/api/v1', '/api/v1/', '/api/v1//me', '/api/v1/mE', '/api/v1/me.json', '/api/v1/healthz', '/api/v1/Admin/stats', '/api/v1/admins', '/api/v1/%61dmin'])
      expect(browserApiAllowed(p), p).toBe(false);
  });
});
