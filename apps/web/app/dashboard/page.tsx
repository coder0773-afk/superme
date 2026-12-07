'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  CircleCheck, Circle, Copy, Download, ExternalLink, Globe, Link as LinkIcon, Lock, LogOut, Mail, Pencil, Search, Shuffle, Trash2, CircleAlert, PartyPopper
} from 'lucide-react';
import { completeness, firstName, MeDto, PrivacyMode, publicContent } from '@superme/shared';
import { api, ApiError, getMe } from '@/lib/api';
import { SITE_HOST } from '@/lib/site';
import { clearCreateFlow } from '@/lib/create-store';
import { Avatar } from '@/components/Avatar';
import { Cover } from '@/components/Cover';

const ring = (pct: number, size = 72) => {
  const r = (size - 8) / 2; const c = 2 * Math.PI * r;
  return (
    <div className="ring-wrap" style={{ width: size, height: size }}><svg width={size} height={size}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#E3E3E6" strokeWidth="7" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={pct >= 80 ? '#1E8A57' : '#43295E'} strokeWidth="7" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} style={{ transition: 'stroke-dashoffset .5s' }} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
    </svg><span className="v">{pct}%</span></div>
  );
};

export default function Dashboard() {
  const router = useRouter();
  const [me, setMe] = useState<MeDto | null>(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState('');
  // Deleting needs a fresh code from the account's inbox (SM-019): null until one has been sent.
  const [delSentTo, setDelSentTo] = useState<string | null>(null);
  const [delCode, setDelCode] = useState('');
  const [delBusy, setDelBusy] = useState(false);
  const [justPublished, setJustPublished] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the URL after mount so the cached shell renders the same on server and client
    setJustPublished(new URLSearchParams(window.location.search).get('published') === '1');
    getMe().then((m) => { if (!m.user) router.replace('/sign-in'); else setMe(m); }).catch((e: ApiError) => setErr(e.message));
  }, [router]);

  if (!me) return <div className="container page"><div className="skel" style={{ height: 120, borderRadius: 24 }} />{err && <div className="err-box mt-16"><CircleAlert /><span>{err}</span></div>}</div>;
  const p = me.profile;
  if (!p) return (
    <div className="container narrow page"><div className="state"><div className="icon"><Pencil /></div><h3>You haven’t created your identity yet</h3>
      <p>Signed in as <b>{me.user!.email}</b>. Write a few lines about yourself and we’ll draft it for you.</p>
      <div className="row wrap" style={{ justifyContent: 'center' }}><Link className="btn btn-primary" href="/create">Create your identity</Link></div></div></div>
  );

  const url = `${window.location.origin}/${p.handle}`;
  const comp = completeness(p.content);
  const hr = new Date().getHours();
  const greet = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const copy = async () => { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* blocked */ } };
  const run = async (fn: () => Promise<MeDto['profile']>) => {
    setErr(''); setSaving(true);
    try { const np = await fn(); setMe({ ...me, profile: np }); } catch (e) { setErr((e as ApiError).message); } finally { setSaving(false); }
  };
  const setMode = (mode: PrivacyMode) => run(() => api('/me/profile/mode', { method: 'PUT', body: { mode } }));
  const shuffle = () => run(() => api('/me/profile/cover/shuffle', { method: 'POST' }));
  const signOutAll = async () => { await api('/auth/sign-out-everywhere', { method: 'POST' }).catch(() => undefined); clearCreateFlow(); router.push('/'); router.refresh(); };
  const sendDelCode = async () => {
    setErr(''); setDelBusy(true);
    try { await api('/me/delete/code', { method: 'POST' }); setDelSentTo(me.user!.email); setDelCode(''); } catch (e) { setErr((e as ApiError).message); } finally { setDelBusy(false); }
  };
  const del = async () => {
    setErr(''); setDelBusy(true);
    try { await api('/me', { method: 'DELETE', body: { code: delCode.trim() } }); localStorage.clear(); router.push('/?deleted=1'); router.refresh(); }
    catch (e) { setErr((e as ApiError).message); setDelBusy(false); }
  };
  const modes: [PrivacyMode, typeof Lock, string, string][] = [
    ['private', Lock, 'Private', 'Only you can see it. Your link shows “not found” to everyone else.'],
    ['link', LinkIcon, 'Public link', 'Anyone with your link can view it. Hidden from search engines.'],
    ['indexed', Search, 'Public + search engines', 'People can also find you when they search your name.']
  ];
  const pub = publicContent(p.content, p.visibility);

  return (
    <div className="container page">
      {justPublished && <div className="owner-bar mt-8" role="status"><PartyPopper /><span style={{ flex: 1 }}>Your identity is published{p.mode === 'private' ? ' and private — only you can see it' : ''}. Share your link wherever people look for you.</span></div>}
      <div className="dash-head mt-16">
        <Avatar name={p.content.name} seed={p.id} photo={p.content.photo} size={72} />
        <div style={{ flex: 1, minWidth: 240 }}><h1>{greet}, {firstName(p.content.name) || 'there'}</h1><p className="muted">Here’s your identity at a glance.</p>
          <div className="row wrap mt-16"><div className="url-box"><span className="u"><LinkIcon size={16} /> {SITE_HOST}/{p.handle}</span><button className="btn btn-tonal btn-sm" onClick={copy}><Copy />{copied ? 'Copied' : 'Copy'}</button></div>
            {p.mode !== 'private' && <Link className="btn btn-primary" href={`/${p.handle}`}><ExternalLink />View public profile</Link>}</div></div>
        <div className="row">{ring(comp.pct)}<div><div style={{ fontWeight: 600 }}>Profile completeness</div><div className="small muted">{comp.pct >= 100 ? 'Your identity is complete' : `${comp.missing.length} things to add`}</div></div></div>
      </div>
      {p.mode === 'private' && <div className="owner-bar warn mt-24"><Lock /><span style={{ flex: 1 }}>Your profile is private — anyone opening your link sees “not found”.</span><button className="btn btn-sm btn-outline" onClick={() => setMode('link')} disabled={saving}>Make it public</button></div>}
      {err && <div className="err-box mt-16" role="alert"><CircleAlert /><span>{err}</span></div>}

      <div className="dash-layout mt-32">
        <div className="stack">
          <div className="card pad-lg"><div className="card-title">Who can see your identity?</div>
            <div className="vis-list mt-16" role="radiogroup" aria-label="Visibility">{modes.map(([v, I, t, d]) => (
              <label className={`radio-card ${p.mode === v ? 'active' : ''}`} key={v}><input type="radio" name="mode" value={v} checked={p.mode === v} onChange={() => setMode(v)} disabled={saving} /><span><span className="t"><I /> {t}</span><br /><span className="d">{d}</span></span></label>
            ))}</div></div>
          <div className="card pad-lg"><div className="row"><div style={{ flex: 1 }}><div className="card-title">Make it complete</div><p className="small muted">Complete profiles are easier to trust and to find.</p></div>{ring(comp.pct, 56)}</div>
            <div className="checklist mt-16">{comp.missing.length === 0 ? <div className="check-item done"><CircleCheck /><span>Everything’s there</span></div>
              : comp.missing.map((m) => <div className="check-item" key={m}><Circle /><span>{m}</span><Link className="link-btn" href="/edit">Add</Link></div>)}</div></div>
          <div className="card pad-lg danger-zone"><div className="card-title">Your data</div>
            <p className="small muted mt-8">Download everything we hold about you, sign out on every device, or delete your account. Deleting removes your profile from the web straight away.</p>
            <div className="row wrap mt-16">
              <a className="btn btn-outline btn-sm" href="/api/v1/me/export" download><Download />Download my data</a>
              <button className="btn btn-outline btn-sm" onClick={signOutAll}><LogOut />Sign out everywhere</button>
            </div>
            {delSentTo === null ? (
              <div className="field mt-24"><label className="label" htmlFor="del">To delete your account, type <b>delete</b></label>
                <div className="row wrap mt-8"><input id="del" className="input" style={{ maxWidth: 200 }} value={confirmDelete} onChange={(e) => setConfirmDelete(e.target.value)} />
                  <button className="btn btn-sm btn-outline" disabled={confirmDelete.trim().toLowerCase() !== 'delete' || delBusy} onClick={sendDelCode}><Mail />Email me a code</button></div>
                <p className="small muted mt-8">We’ll send a code to your email to confirm it’s you.</p></div>
            ) : (
              <div className="field mt-24"><label className="label" htmlFor="del-code">Enter the 6-digit code we sent to <b>{delSentTo}</b></label>
                <div className="row wrap mt-8"><input id="del-code" className="input" style={{ maxWidth: 160 }} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={delCode} onChange={(e) => setDelCode(e.target.value.replace(/D/g, ''))} />
                  <button className="btn btn-sm" style={{ background: 'var(--danger)', color: '#fff' }} disabled={delCode.length !== 6 || delBusy} onClick={del}><Trash2 />Delete my account</button>
                  <button className="link-btn" onClick={() => { setDelSentTo(null); setConfirmDelete(''); setDelCode(''); }} disabled={delBusy}>Cancel</button></div>
                <p className="small muted mt-8">Didn’t get it? <button className="link-btn" onClick={sendDelCode} disabled={delBusy}>Send a new code</button></p></div>
            )}
          </div>
        </div>
        <aside className="stack">
          <div className="card mini-profile">
            <Cover id={p.handle} seed={p.coverSeed} className="cover-thumb" />
            <div className="mt-16"><Avatar name={p.content.name} seed={p.id} size={64} /></div>
            <div className="n">{p.content.name}</div><div className="h">{p.content.headline}</div>
            <div className="tag-row mt-16" style={{ justifyContent: 'center' }}>{pub.skills.slice(0, 4).map((x) => <span className="tag" key={x}>{x}</span>)}</div>
            <div className="row wrap mt-16" style={{ justifyContent: 'center' }}>
              <Link className="btn btn-outline btn-sm" href="/edit"><Pencil />Edit profile</Link>
              <button className="btn btn-outline btn-sm" onClick={shuffle} disabled={saving}><Shuffle />New cover</button>
            </div>
          </div>
          <div className="card"><div className="card-title">{p.mode === 'indexed' ? <Globe /> : p.mode === 'link' ? <LinkIcon /> : <Lock />} On search engines</div>
            <p className="small muted mt-8">{p.mode === 'indexed' ? 'Your profile is in our sitemap and search engines may list it. It can take a few days to appear.' : 'Search engines are told not to list your profile.'}</p></div>
        </aside>
      </div>
    </div>
  );
}
