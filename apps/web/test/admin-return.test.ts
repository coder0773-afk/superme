import { describe, expect, it } from 'vitest';
import { adminReturnPath } from '../lib/admin';

describe('sign-in ?next= (admin pages only)', () => {
  it('allows the admin overview and a user page', () => {
    expect(adminReturnPath('/admin')).toBe('/admin');
    expect(adminReturnPath('/admin/users/0b7f8e7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b')).toBe('/admin/users/0b7f8e7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b');
  });
  it('ignores everything else, so it cannot be an open redirect', () => {
    for (const p of [null, '', '//evil.example', 'https://evil.example/admin', '/admin/../dashboard', '/admin?x=1', '/admin/users/x',
      '/\\evil.example', '/dashboard', '/adminx', '/admin/', 'javascript:alert(1)'])
      expect(adminReturnPath(p), String(p)).toBeNull();
  });
});
