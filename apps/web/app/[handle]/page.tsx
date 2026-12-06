import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { cache } from 'react';
import type { PublicProfileDto } from '@superme/shared';
import { ProfileView } from '@/components/ProfileView';
import { Orb } from '@/components/Orb';
import { fetchPublicProfile } from '@/lib/server-api';
import { SITE_URL } from '@/lib/site';
import { ProfileChrome } from './profile-chrome';

type Params = { params: Promise<{ handle: string }> };

// Rendered once per profile, cached (ISR) and purged by tag when the owner publishes.
export const revalidate = 86400;
export const dynamicParams = true;
export async function generateStaticParams() { return []; }

const load = cache(async (raw: string): Promise<PublicProfileDto> => {
  const handle = raw.toLowerCase();
  if (!/^[a-z0-9-]{3,30}$/.test(handle)) notFound();
  const r = await fetchPublicProfile(handle);
  if (!r) notFound();
  if ('redirect' in r) permanentRedirect(`/${r.redirect}`);
  if (raw !== handle) permanentRedirect(`/${handle}`);
  return r;
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const p = await load((await params).handle);
  const c = p.content;
  const title = c.name ? `${c.name}${c.headline ? ' – ' + c.headline : ''}`.slice(0, 70) : 'Super Me profile';
  const description = (c.about || c.headline || `${c.name} on Super Me`).slice(0, 160);
  const indexed = p.mode === 'indexed';
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: `${SITE_URL}/${p.handle}` },
    // "Public link" profiles are served but kept out of search engines.
    robots: indexed ? { index: true, follow: true } : { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
    openGraph: { title, description, url: `${SITE_URL}/${p.handle}`, type: 'profile' },
    twitter: { card: 'summary_large_image', title, description }
  };
}

export default async function ProfilePage({ params }: Params) {
  const p = await load((await params).handle);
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
