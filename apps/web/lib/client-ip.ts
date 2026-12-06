/**
 * The visitor's IP, as forwarded to the API (SM-004).
 *
 * In production the chain is fixed by Terraform: browser → CloudFront → ALB → web → API. CloudFront appends the
 * viewer's address to X-Forwarded-For and the ALB appends CloudFront's, so the header reads
 * `<anything the client sent>, <viewer>, <CloudFront edge>`. Only the entries our own proxies appended can be
 * trusted; the client's IP is the one the outermost trusted proxy appended: entry `length - hops`.
 *
 * `proxy.ts` sets CLIENT_IP_HEADER on every request, replacing any value the client sent, and the API trusts
 * only that header (it is reachable only from inside the private network, through the web tier).
 */
export const CLIENT_IP_HEADER = 'x-superme-client-ip';

/** Trusted proxies in front of the web server: CloudFront + ALB in production; none locally. */
export function trustedHops(env: Record<string, string | undefined> = process.env): number {
  const raw = env.TRUSTED_PROXY_HOPS;
  if (raw !== undefined && /^\d{1,2}$/.test(raw)) return Number(raw);
  return env.NODE_ENV === 'production' ? 2 : 0;
}

const IP = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-fA-F:]*:[0-9a-fA-F:.]*)$/;

/**
 * Picks the client address from X-Forwarded-For. With `hops` = 0 (local development, no proxy) it takes the last
 * entry, which Next.js fills with the socket address when the client sent none. If the header has fewer entries than
 * `hops`, the request did not come through the whole proxy chain (blocked in production by the ALB's origin rule),
 * and the left-most entry is the best available. Returns null for anything that is not a plain IP address.
 */
export function clientIpFromForwarded(xff: string | null, hops: number): string | null {
  const parts = (xff ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  const i = hops <= 0 ? parts.length - 1 : Math.max(0, parts.length - hops);
  const ip = parts[i]!;
  return ip.length <= 45 && IP.test(ip) ? ip : null;
}
