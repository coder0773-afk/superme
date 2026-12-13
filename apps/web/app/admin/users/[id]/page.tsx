'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ArrowLeft, CircleAlert, ExternalLink, LogOut, ShieldOff, ShieldCheck } from 'lucide-react';
import type { AdminUserDetailDto } from '@superme/shared';
import { api, ApiError } from '@/lib/api';
import { AdminBlock, adminBlock, fmtDate } from '@/lib/admin';
import { AdminGate, StatusBadge } from '../../admin-gate';

const MODE: Record<string, string> = { indexed: 'Public (search engines)', link: 'Anyone with the link', private: 'Private' };

function Kv({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="kv-item"><div><div className="k">{k}</div><div className="v">{v}</div></div></div>;
}

export default function AdminUser() {
  const { id } = useParams<{ id: string }>();
  const [d, setD] = useState<AdminUserDetailDto | null>(null);
  const [block, setBlock] = useState<AdminBlock | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'' | 'suspend' | 'restore' | 'signout'>('');
  const [reason, setReason] = useState('');

  useEffect(() => {
    api<AdminUserDetailDto>(`/admin/users/${id}`).then(setD).catch((e: ApiError) => setBlock(adminBlock(e)));
  }, [id]);

  if (block) return <AdminGate block={block} returnTo={`/admin/users/${id}`} />;
  if (!d) return <div className="container page"><div className="skel" style={{ height: 200, borderRadius: 24 }} /></div>;

  const u = d.user;
  const canAct = !u.admin && u.status !== 'deleted';
  const act = async () => {
    setBusy(true); setErr(''); setNote('');
    try {
      if (confirm === 'signout') {
        const r = await api<{ ended: number }>(`/admin/users/${id}/sign-out`, { method: 'POST' });
        setNote(`Signed out of ${r.ended} session${r.ended === 1 ? '' : 's'}.`);
        setD(await api<AdminUserDetailDto>(`/admin/users/${id}`));
      } else {
        setD(await api<AdminUserDetailDto>(`/admin/users/${id}/status`, { method: 'PUT', body: { status: confirm === 'suspend' ? 'suspended' : 'active', reason } }));
        setNote(confirm === 'suspend' ? 'Account suspended. Its profile is hidden and it has been signed out.' : 'Account restored.');
      }
      setConfirm(''); setReason('');
    } catch (e) {
      const b = adminBlock(e as ApiError);
      if (b.kind === 'error') setErr(b.message); else setBlock(b);
    } finally { setBusy(false); }
  };

  return (
    <div className="container page adm">
      <Link className="back-link" href="/admin"><ArrowLeft /> All users</Link>
      <div className="page-head"><div><h1 className="adm-email">{u.email}</h1><div className="mt-8"><StatusBadge status={u.status} admin={u.admin} /></div></div></div>
      {note && <div className="card adm-note mb-12">{note}</div>}
      {err && <div className="err-box mb-12"><CircleAlert /><span>{err}</span></div>}

      <div className="adm-cols">
        <div className="card"><div className="card-title">Account</div><div className="kv mt-16">
          <Kv k="Joined" v={fmtDate(u.createdAt)} />
          <Kv k="Last sign-in" v={fmtDate(u.lastSignInAt)} />
          <Kv k="Signed-in devices" v={`${d.sessions.active}${d.sessions.lastSeenAt ? ` · last active ${fmtDate(d.sessions.lastSeenAt)}` : ''}`} />
          {u.deletedAt && <Kv k="Deleted" v={fmtDate(u.deletedAt)} />}
        </div></div>

        <div className="card"><div className="card-title">Profile</div>
          {d.profile ? <div className="kv mt-16">
            <Kv k="Handle" v={d.profile.handle} />
            <Kv k="Who can see it" v={d.profile.published ? MODE[d.profile.mode] : 'Not published'} />
            <Kv k="Published" v={fmtDate(d.profile.publishedAt)} />
            <Kv k="Last changed" v={`${fmtDate(d.profile.updatedAt)} · ${d.profile.versions} version${d.profile.versions === 1 ? '' : 's'}`} />
            <Kv k="Visitors" v={d.profile.publicPath
              ? <a href={d.profile.publicPath} target="_blank" rel="noopener noreferrer">Open as a visitor <ExternalLink size={14} /></a>
              : <span className="muted">Not visible to visitors{d.profile.mode === 'private' ? ' (private: content not shown to admins)' : ''}</span>} />
          </div> : <p className="muted mt-16">No profile.</p>}
        </div>
      </div>

      {canAct && (
        <div className="card mt-16"><div className="card-title">Actions</div>
          {!confirm && <div className="row wrap mt-16">
            {u.status === 'active'
              ? <button className="btn btn-danger-outline" onClick={() => setConfirm('suspend')}><ShieldOff /> Suspend account</button>
              : <button className="btn btn-primary" onClick={() => setConfirm('restore')}><ShieldCheck /> Restore account</button>}
            <button className="btn btn-ghost" disabled={!d.sessions.active} onClick={() => setConfirm('signout')}><LogOut /> Sign out everywhere</button>
          </div>}
          {confirm && <div className="adm-confirm mt-16">
            <p>{confirm === 'suspend' ? 'They’ll be signed out, can’t sign in, and their profile stops being shown.'
              : confirm === 'restore' ? 'They’ll be able to sign in again and their profile is shown as before.'
              : 'They’ll be signed out on every device. The account stays active.'}</p>
            {confirm !== 'signout' && <label className="field"><span className="label">Reason (kept in the audit log)</span>
              <input className="input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Spam report from a visitor" autoFocus /></label>}
            <div className="row wrap mt-16">
              <button className={confirm === 'suspend' ? 'btn btn-danger' : 'btn btn-primary'} disabled={busy || (confirm !== 'signout' && reason.trim().length < 3)} onClick={act}>
                {confirm === 'suspend' ? 'Suspend' : confirm === 'restore' ? 'Restore' : 'Sign out everywhere'}
              </button>
              <button className="btn btn-ghost" disabled={busy} onClick={() => { setConfirm(''); setReason(''); }}>Cancel</button>
            </div>
          </div>}
        </div>
      )}
      {u.admin && <p className="muted mt-16">Admin accounts can only be changed on the server.</p>}

      <div className="adm-cols mt-16">
        <div className="card"><div className="card-title">Recent activity</div>
          {d.activity.length ? <ul className="adm-list mt-16">{d.activity.map((a, i) => (
            <li key={i}><span className="row" style={{ gap: 8 }}><code>{a.action}</code>{a.byAdmin && <span className="adm-badge s-admin">by admin</span>}</span><span className="muted">{fmtDate(a.at)}</span></li>
          ))}</ul> : <p className="muted mt-16">Nothing recorded.</p>}
        </div>
        <div className="card"><div className="card-title">Consents</div>
          {d.consents.length ? <ul className="adm-list mt-16">{d.consents.map((c, i) => (
            <li key={i}><span>{c.kind} <span className="muted">v{c.noticeVersion}</span></span><span className="muted">{fmtDate(c.createdAt)}</span></li>
          ))}</ul> : <p className="muted mt-16">None recorded.</p>}
        </div>
      </div>
    </div>
  );
}
