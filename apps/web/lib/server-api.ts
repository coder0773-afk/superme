import 'server-only';
import type { PublicProfileDto } from '@superme/shared';
import { API_INTERNAL } from './site';

type ProfileResult = PublicProfileDto | { redirect: string } | null;

async function readProfile(r: Response): Promise<ProfileResult> {
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`profile fetch failed: ${r.status}`);
  return r.json();
}

/**
 * Profile data for one render. The epoch is part of the URL, so Next's data cache keys the entry by the
 * profile state it was fetched for: a stale entry can never satisfy a request for a newer state (SM-001).
 * The tag still lets the worker purge old entries early; correctness no longer depends on it.
 */
export async function fetchPublicProfile(handle: string, epoch: string): Promise<ProfileResult> {
  const r = await fetch(`${API_INTERNAL}/public/profiles/${encodeURIComponent(handle)}?v=${encodeURIComponent(epoch)}`, {
    next: { tags: [`profile:${handle}`], revalidate: 60 },
    signal: AbortSignal.timeout(5000)
  });
  return readProfile(r);
}

/** Always-fresh read, for responses that are not epoch-keyed (the share image). */
export async function fetchPublicProfileFresh(handle: string): Promise<ProfileResult> {
  const r = await fetch(`${API_INTERNAL}/public/profiles/${encodeURIComponent(handle)}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
  return readProfile(r);
}

export async function fetchSitemap(): Promise<{ handle: string; updatedAt: string }[]> {
  try {
    const r = await fetch(`${API_INTERNAL}/public/sitemap`, { next: { tags: ['sitemap'], revalidate: 3600 }, signal: AbortSignal.timeout(5000) });
    return r.ok ? r.json() : [];
  } catch { return []; }
}
