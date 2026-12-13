import type { ApiError } from './api';

/**
 * The only places sign-in's ?next= may lead: the admin overview and one user's page. Anything else (other paths,
 * other hosts, "//evil.example") returns null and the normal destination is used.
 */
export function adminReturnPath(next: string | null): string | null {
  if (!next) return null;
  return /^\/admin(\/users\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/.test(next) ? next : null;
}

export type AdminBlock = { kind: 'signin' | 'reauth' | 'forbidden' | 'error'; message: string };

/** Turns an admin API failure into what the page should show. */
export function adminBlock(e: ApiError): AdminBlock {
  if (e.status === 401 && e.code === 'reauth') return { kind: 'reauth', message: e.message };
  if (e.status === 401) return { kind: 'signin', message: 'Sign in to open the admin page.' };
  if (e.status === 403 && e.code === 'forbidden') return { kind: 'forbidden', message: 'This page is only for Super Me admins.' };
  return { kind: 'error', message: e.message };
}

export const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const fmtDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
