'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Copy, Globe, Link as LinkIcon, Pencil, Share, X } from 'lucide-react';
import type { PrivacyMode } from '@superme/shared';
import { getMeIfSignedIn } from '@/lib/api';

/** Client-only extras on top of the cached profile: share/copy for visitors, an owner bar for the owner. */
export function ProfileChrome({ handle, name, mode }: { handle: string; name: string; mode: PrivacyMode }) {
  const [owner, setOwner] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => { getMeIfSignedIn().then((m) => setOwner(m.profile?.handle === handle)).catch(() => undefined); }, [handle]);
  const url = typeof window !== 'undefined' ? window.location.origin + '/' + handle : '';
  const copy = async () => { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* clipboard blocked */ } };
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: `${name} — Super Me`, url }); return; } catch { return; } }
    copy();
  };
  const first = name.split(/\s+/)[0] || 'this';
  return (
    <>
      <div className="pf-top" id="pf-top">
        <Link className="circ" href="/" aria-label="Close"><X /></Link>
        <div className="pf-top-r"><button className="circ" onClick={share} aria-label="Share profile"><Share /></button><button className="circ" onClick={copy} aria-label="Copy link"><Copy /></button></div>
      </div>
      {owner ? (
        <div className="pf-cta pf-cta-owner"><div className="pf-cta-in">
          <span className="pf-cta-chip">{mode === 'indexed' ? <Globe /> : <LinkIcon />}<b>Public</b>{mode === 'indexed' ? ', listed on search engines' : ', hidden from search engines'}</span>
          <div className="owner-dock">
            <Link className="circ" href="/edit" aria-label="Edit profile" title="Edit profile"><Pencil /></Link>
            <Link className="dock-btn" href="/dashboard"><span className="dock-l">Dashboard</span></Link>
          </div>
        </div></div>
      ) : (
        <div className="pf-cta"><div className="pf-cta-in">
          <button className="btn-sheet" onClick={share}><Share />{copied ? 'Link copied' : `Share ${first}’s profile`}</button>
        </div></div>
      )}
      <span className="sr-only" aria-live="polite">{copied ? 'Link copied' : ''}</span>
    </>
  );
}
