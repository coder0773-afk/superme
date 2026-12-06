export const hash = (s: string): number => {
  let h = 0;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
};
export const slugify = (s: string): string =>
  String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
/** Plain addresses only: no query, markup or quoting characters, so a value is safe after `mailto:` (SM-008). */
export const isEmail = (s: string): boolean => /^[^\s@?&<>"'(),;:\\[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(String(s || '').trim());
export const normUrl = (s: string): string => {
  s = String(s || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
  return s;
};
export const isUrl = (s: string): boolean => {
  // No user:password@ part: "https://bank.com@evil.example" misleads visitors about where the link goes (SM-008).
  try { const u = new URL(s); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') && !u.username && !u.password; } catch { return false; }
};
export const prettyUrl = (u: string): string => String(u || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
export const initials = (name: string): string =>
  String(name || '?').replace(/^Dr\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
export const firstName = (name: string): string => String(name || '').replace(/^Dr\.?\s+/i, '').split(/\s+/)[0] || '';
export const maskEmail = (e: string): string => {
  const [u, d] = String(e).split('@');
  if (!d || !u) return e;
  return u.slice(0, 2) + '•••@' + d;
};
