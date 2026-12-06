import { ImageResponse } from 'next/og';
import { coverPalette } from '@superme/shared';
import { notFound } from 'next/navigation';
import { fetchPublicProfileFresh } from '@/lib/server-api';
import { SITE_HOST } from '@/lib/site';

export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'Super Me profile';
// Always rendered from fresh data: a share image must never outlive a privacy change (SM-001).
export const dynamic = 'force-dynamic';

/** Share card for WhatsApp, LinkedIn, X and email previews. `proxy.ts` has already checked visibility. */
export default async function OgImage({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  const p = await fetchPublicProfileFresh(handle.toLowerCase());
  if (!p || 'redirect' in p) notFound();
  const c = p.content;
  const pal = coverPalette(handle, p.coverSeed);
  const ink = pal.dark ? '#ffffff' : '#1d1a24';
  const initials = (c?.name || 'S M').split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('');
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', background: pal.base, position: 'relative', fontFamily: 'sans-serif' }}>
        {pal.blobs.map((b, i) => <div key={i} style={{ display: 'flex', position: 'absolute', width: 520, height: 520, borderRadius: 520, background: b, opacity: 0.7, left: [-120, 420, 760, 180][i], top: [-160, 220, -120, 320][i], filter: 'blur(90px)' }} />)}
        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '0 88px', width: '100%', color: ink }}>
          <div style={{ display: 'flex', width: 132, height: 132, borderRadius: 132, background: '#fff', color: '#43295E', alignItems: 'center', justifyContent: 'center', fontSize: 52, fontWeight: 700 }}>{initials}</div>
          <div style={{ display: 'flex', fontSize: 72, fontWeight: 700, marginTop: 36, letterSpacing: -2 }}>{c?.name || 'Super Me'}</div>
          <div style={{ display: 'flex', fontSize: 34, marginTop: 14, opacity: 0.9, maxWidth: 980 }}>{(c?.headline || 'Be known for who you are').slice(0, 90)}</div>
          <div style={{ display: 'flex', fontSize: 26, marginTop: 40, opacity: 0.8 }}>{`${SITE_HOST}/${handle}`}</div>
        </div>
      </div>
    ),
    size
  );
}
