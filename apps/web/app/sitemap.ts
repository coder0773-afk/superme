import type { MetadataRoute } from 'next';
import { fetchSitemap } from '@/lib/server-api';
import { SITE_URL } from '@/lib/site';

export const revalidate = 3600;

/** Only "Public + search engines" profiles appear here; private and link-only profiles never do. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const profiles = await fetchSitemap();
  return [
    { url: `${SITE_URL}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE_URL}/privacy`, changeFrequency: 'yearly', priority: 0.2 },
    ...profiles.map((p) => ({ url: `${SITE_URL}/${p.handle}`, lastModified: p.updatedAt, changeFrequency: 'monthly' as const, priority: 0.6 }))
  ];
}
