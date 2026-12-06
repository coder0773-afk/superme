export const hash = (s: string): number => {
  let h = 0;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
};
export const slugify = (s: string): string =>
  String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
export const isEmail = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || '').trim());
export const normUrl = (s: string): string => {
  s = String(s || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
  return s;
};
export const isUrl = (s: string): boolean => {
  try { const u = new URL(s); return /^https?:$/.test(u.protocol) && u.hostname.includes('.'); } catch { return false; }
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
