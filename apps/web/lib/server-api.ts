import 'server-only';
import type { PublicProfileDto } from '@superme/shared';
import { API_INTERNAL } from './site';

/** Server-side reads for public pages. Tagged so a publish can purge exactly one profile. */
export async function fetchPublicProfile(handle: string): Promise<PublicProfileDto | { redirect: string } | null> {
  const r = await fetch(`${API_INTERNAL}/public/profiles/${encodeURIComponent(handle)}`, { next: { tags: [`profile:${handle}`], revalidate: 86400 } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`profile fetch failed: ${r.status}`);
  return r.json();
}

export async function fetchSitemap(): Promise<{ handle: string; updatedAt: string }[]> {
  try {
    const r = await fetch(`${API_INTERNAL}/public/sitemap`, { next: { tags: ['sitemap'], revalidate: 3600 } });
    return r.ok ? r.json() : [];
  } catch { return []; }
}
