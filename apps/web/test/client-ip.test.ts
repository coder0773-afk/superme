/** SM-004 unit tests: choosing the client address from X-Forwarded-For. No build needed. */
import { describe, expect, it } from 'vitest';
import { clientIpFromForwarded, trustedHops } from '../lib/client-ip';

describe('clientIpFromForwarded (SM-004)', () => {
  // Production: CloudFront appends the viewer, the ALB appends the CloudFront edge.
  it('takes the address CloudFront appended, ignoring anything the client prepended', () => {
    expect(clientIpFromForwarded('6.6.6.6, 203.0.113.7, 198.51.100.1', 2)).toBe('203.0.113.7');
    expect(clientIpFromForwarded('1.1.1.1, 2.2.2.2, 3.3.3.3, 203.0.113.7, 198.51.100.1', 2)).toBe('203.0.113.7');
    expect(clientIpFromForwarded('203.0.113.7, 198.51.100.1', 2)).toBe('203.0.113.7');
  });
  it('handles IPv6 viewers', () => {
    expect(clientIpFromForwarded('6.6.6.6, 2001:db8::7, 198.51.100.1', 2)).toBe('2001:db8::7');
  });
  it('with fewer entries than trusted hops, uses the left-most', () => {
    expect(clientIpFromForwarded('198.51.100.1', 2)).toBe('198.51.100.1');
  });
  it('with no proxies (local), uses the last entry', () => {
    expect(clientIpFromForwarded('127.0.0.1', 0)).toBe('127.0.0.1');
  });
  it('rejects anything that is not a plain IP address', () => {
    expect(clientIpFromForwarded(null, 2)).toBeNull();
    expect(clientIpFromForwarded('', 2)).toBeNull();
    expect(clientIpFromForwarded('<script>, evil, 198.51.100.1', 2)).toBeNull();
    expect(clientIpFromForwarded('x, 203.0.113.7:443, 198.51.100.1', 2)).toBeNull();
    expect(clientIpFromForwarded(`x, ${'1'.repeat(60)}, 198.51.100.1`, 2)).toBeNull();
  });
});

describe('trustedHops', () => {
  it('defaults to CloudFront + ALB in production and none elsewhere; env overrides', () => {
    expect(trustedHops({ NODE_ENV: 'production' })).toBe(2);
    expect(trustedHops({ NODE_ENV: 'development' })).toBe(0);
    expect(trustedHops({ NODE_ENV: 'production', TRUSTED_PROXY_HOPS: '1' })).toBe(1);
    expect(trustedHops({ NODE_ENV: 'production', TRUSTED_PROXY_HOPS: 'lots' })).toBe(2);
  });
});
