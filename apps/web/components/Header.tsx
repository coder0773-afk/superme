'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { LayoutDashboard, LogOut, Menu, Pencil, UserRound, X } from 'lucide-react';
import type { MeDto } from '@superme/shared';
import { api, getMeIfSignedIn } from '@/lib/api';
import { EXAMPLE_HANDLE } from '@/lib/site';
import { clearCreateFlow } from '@/lib/create-store';
import { Orb } from './Orb';
import { Avatar } from './Avatar';

export function Header() {
  const [me, setMe] = useState<MeDto | null>(null);
  const [menu, setMenu] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const path = usePathname();
  const router = useRouter();
  useEffect(() => { getMeIfSignedIn().then(setMe).catch(() => setMe({ user: null, profile: null })); }, [path]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- close the menus after client-side navigation
  useEffect(() => { setMenu(false); setDrawer(false); }, [path]);
  useEffect(() => {
    const on = () => document.body.classList.toggle('scrolled', window.scrollY > 8);
    on(); window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  const signed = !!me?.user;
  const p = me?.profile;
  const signOut = async () => { await api('/auth/sign-out', { method: 'POST' }).catch(() => undefined); clearCreateFlow(); setMe({ user: null, profile: null }); router.push('/'); router.refresh(); };
  const mkt = [['/#for-you', 'Who it’s for'], ['/#how', 'How it works'], ['/#pricing', 'Pricing'], ['/#privacy-info', 'Privacy'], [`/${EXAMPLE_HANDLE}`, 'Example profile']] as const;
  return (
    <header className="header" id="header">
      <div className="container">
        <Link className="logo" href="/" aria-label="Super Me home"><Orb size={30} n={3} /><span className="wordmark">Super Me</span></Link>
        <nav className="nav" aria-label="Main">
          {signed ? <>
            <Link href="/dashboard" className={path === '/dashboard' || path === '/edit' ? 'active' : ''}>My identity</Link>
            {p?.published && <Link href={`/${p.handle}`} className={path === `/${p.handle}` ? 'active' : ''}>My public profile</Link>}
          </> : mkt.map(([h, l]) => <Link key={h} href={h}>{l}</Link>)}
        </nav>
        <div className="header-actions">
          {signed ? (
            <div style={{ position: 'relative' }}>
              <button className="avatar-btn" onClick={() => setMenu((m) => !m)} aria-label="Account menu" aria-haspopup="true" aria-expanded={menu}>
                <Avatar name={p?.content.name || me!.user!.email} seed={p?.id} photo={p?.content.photo} size={36} />
              </button>
              {menu && <div className="menu" id="user-menu">
                <div className="who"><Avatar name={p?.content.name || me!.user!.email} seed={p?.id} size={40} /><div><div className="n">{p?.content.name || 'Your account'}</div><div className="e">{me!.user!.email}</div></div></div>
                {p?.published && <Link href={`/${p.handle}`}><UserRound />View public profile</Link>}
                <Link href="/dashboard"><LayoutDashboard />Dashboard</Link>
                {p && <Link href="/edit"><Pencil />Edit profile</Link>}
                <hr /><button onClick={signOut}><LogOut />Sign out</button>
              </div>}
            </div>
          ) : me ? <>
            <Link className="btn btn-ghost hide-m" href="/sign-in">Sign in</Link>
            <Link className="btn btn-primary create-btn" href="/create">Create your identity</Link>
          </> : null}
          <button className="btn btn-ghost btn-icon menu-btn" onClick={() => setDrawer((d) => !d)} aria-label={drawer ? 'Close menu' : 'Open menu'}>{drawer ? <X /> : <Menu />}</button>
        </div>
      </div>
      {drawer && <div className="drawer">
        {signed ? <>
          <Link href="/dashboard"><LayoutDashboard />My identity</Link>
          {p?.published && <Link href={`/${p.handle}`}><UserRound />View public profile</Link>}
          {p && <Link href="/edit"><Pencil />Edit profile</Link>}
          <button className="d-item" onClick={signOut}><LogOut />Sign out</button>
        </> : <>
          {mkt.map(([h, l]) => <Link key={h} href={h}>{l}</Link>)}
          <Link href="/sign-in">Sign in</Link>
          <Link href="/create">Create your identity</Link>
        </>}
      </div>}
    </header>
  );
}
