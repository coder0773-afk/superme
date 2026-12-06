import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import type { PublicProfileDto } from '@superme/shared';
import { ProfileView } from '@/components/ProfileView';
import { Orb } from '@/components/Orb';
import { fetchPublicProfile } from '@/lib/server-api';
import { SITE_URL } from '@/lib/site';
import { MISSING_EPOCH } from '@/lib/profile-route';
import { ProfileChrome } from './profile-chrome';

/**
 * Internal render route for public profiles. Visitors never request it directly: `proxy.ts` checks
 * visibility with the API on every origin request and rewrites `/<handle>` here, keyed by the profile's
 * current epoch. A cached render therefore only ever matches the state it was rendered from, on every
 * web task, whether or not a purge reached that task (SM-001).
 *
 * `revalidate` bounds how long CloudFront may hold a copy (s-maxage) when an invalidation is lost.
 */
type Params = { params: Promise<{ handle: string; epoch: string }> };

export const revalidate = 60;
export const dynamicParams = true;
export async function generateStaticParams() { return []; }

const load = cache(async (handle: string, epoch: string): Promise<PublicProfileDto> => {
  if (epoch === MISSING_EPOCH || !/^[a-z0-9-]{3,30}$/.test(handle) || !/^[a-z0-9]{1,64}$/.test(epoch)) notFound();
  const r = await fetchPublicProfile(handle, epoch);
  // A redirect or 404 here means the profile changed after the proxy's check: fail closed.
  if (!r || 'redirect' in r) notFound();
  return r;
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { handle, epoch } = await params;
  const p = await load(handle, epoch);
  const c = p.content;
  const title = c.name ? `${c.name}${c.headline ? ' – ' + c.headline : ''}`.slice(0, 70) : 'Super Me profile';
  const description = (c.about || c.headline || `${c.name} on Super Me`).slice(0, 160);
  const indexed = p.mode === 'indexed';
  const url = `${SITE_URL}/${p.handle}`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    // "Public link" profiles are served but kept out of search engines.
    robots: indexed ? { index: true, follow: true } : { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
    // The share image lives at the public URL (app/[handle]/opengraph-image.tsx), never at the internal path.
    openGraph: { title, description, url, type: 'profile', images: [{ url: `${url}/opengraph-image`, width: 1200, height: 630, alt: 'Super Me profile' }] },
    twitter: { card: 'summary_large_image', title, description, images: [`${url}/opengraph-image`] }
  };
}

export default async function ProfilePage({ params }: Params) {
  const { handle, epoch } = await params;
  const p = await load(handle, epoch);
  const c = p.content;
  const sameAs = Object.values(c.social).filter(Boolean);
  const jsonLd = p.mode === 'indexed' ? {
    '@context': 'https://schema.org', '@type': 'ProfilePage', dateModified: p.publishedAt,
    mainEntity: {
      '@type': 'Person', name: c.name, description: c.about || c.headline, url: `${SITE_URL}/${p.handle}`,
      ...(c.designation ? { jobTitle: c.designation } : {}),
      ...(c.organization ? { worksFor: { '@type': 'Organization', name: c.organization } } : {}),
      ...(c.location.city ? { address: { '@type': 'PostalAddress', addressLocality: c.location.city, addressRegion: c.location.region, addressCountry: c.location.country } } : {}),
      ...(c.skills.length ? { knowsAbout: c.skills } : {}),
      ...(c.personal.languages.length ? { knowsLanguage: c.personal.languages } : {}),
      ...(sameAs.length ? { sameAs } : {})
    }
  } : null;
  return (
    <>
      {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />}
      <ProfileChrome handle={p.handle} name={c.name} mode={p.mode} />
      <div className="container pf-page">
        <ProfileView id={p.handle} content={c} coverSeed={p.coverSeed} visibility={p.visibility} />
        <Link className="pf-made" href="/"><Orb size={16} n={3} />Made with Super Me</Link>
      </div>
    </>
  );
}
