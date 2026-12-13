'use client';
import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { CircleAlert, Search } from 'lucide-react';
import type { AdminStatsDto, AdminUserListDto, AdminUserRow } from '@superme/shared';
import { api, ApiError } from '@/lib/api';
import { AdminBlock, adminBlock, fmtDate, fmtDay } from '@/lib/admin';
import { AdminGate, StatusBadge } from './admin-gate';

type Filter = '' | 'active' | 'suspended' | 'deleted';

function Stat({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return <div className="card adm-stat"><div className="k">{label}</div><div className="n">{value.toLocaleString()}</div>{sub && <div className="s">{sub}</div>}</div>;
}

function SignupBars({ days }: { days: AdminStatsDto['signups']['perDay'] }) {
  const max = Math.max(1, ...days.map((d) => d.count));
  return (
    <div className="card">
      <div className="card-title">Sign-ups, last 14 days (UTC)</div>
      <ol className="adm-bars" aria-label="Sign-ups per day">
        {days.map((d) => (
          <li key={d.day} title={`${fmtDay(d.day)}: ${d.count}`}>
            <span className="v">{d.count}</span>
            <span className="bar" style={{ height: `${Math.round((d.count / max) * 100)}%` }} />
            <span className="d">{fmtDay(d.day)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export default function AdminHome() {
  const [block, setBlock] = useState<AdminBlock | null>(null);
  const [stats, setStats] = useState<AdminStatsDto | null>(null);
  const [rows, setRows] = useState<AdminUserRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<Filter>('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (opts: { q: string; status: Filter; cursor?: string }) => {
    setBusy(true); setErr('');
    const p = new URLSearchParams();
    if (opts.q.trim()) p.set('q', opts.q.trim());
    if (opts.status) p.set('status', opts.status);
    if (opts.cursor) p.set('cursor', opts.cursor);
    try {
      const r = await api<AdminUserListDto>(`/admin/users${p.size ? `?${p}` : ''}`);
      setRows((prev) => (opts.cursor && prev ? [...prev, ...r.users] : r.users));
      setNext(r.next);
    } catch (e) {
      const b = adminBlock(e as ApiError);
      if (b.kind === 'error') setErr(b.message); else setBlock(b);
    } finally { setBusy(false); }
  }, []);

  useEffect(() => {
    api<AdminStatsDto>('/admin/stats')
      .then((s) => { setStats(s); return load({ q: '', status: '' }); })
      .catch((e: ApiError) => setBlock(adminBlock(e)));
  }, [load]);

  if (block) return <AdminGate block={block} returnTo="/admin" />;
  if (!stats) return <div className="container page"><div className="skel" style={{ height: 160, borderRadius: 24 }} /></div>;

  const submit = (e: FormEvent) => { e.preventDefault(); void load({ q, status }); };
  const s = stats;
  return (
    <div className="container page adm">
      <div className="page-head"><div><h1>Admin</h1><p>Accounts and activity. Profile content isn’t shown here; every view is logged.</p></div></div>

      <div className="adm-stats">
        <Stat label="Users" value={s.users.active} sub={`${s.users.total} total · ${s.users.suspended} suspended · ${s.users.deleted} deleted`} />
        <Stat label="New sign-ups, 7 days" value={s.signups.last7d} sub={`${s.signups.last24h} in 24 h · ${s.signups.last30d} in 30 days`} />
        <Stat label="Signed in, 7 days" value={s.signIns.last7d} sub={`${s.signIns.last24h} in 24 h`} />
        <Stat label="Published profiles" value={s.profiles.published} sub={`Public ${s.profiles.byMode.indexed} · Link ${s.profiles.byMode.link} · Private ${s.profiles.byMode.private}`} />
        <Stat label="Drafts, 24 h" value={s.drafts.last24h} sub={`${s.drafts.failedLast24h} failed`} />
      </div>

      <SignupBars days={s.signups.perDay} />

      <div className="card mt-16">
        <div className="card-title">Users</div>
        <form className="adm-search" onSubmit={submit} role="search">
          <div className="input-icon"><Search /><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search email or handle" aria-label="Search email or handle" maxLength={254} /></div>
          <select className="input" value={status} onChange={(e) => { const v = e.target.value as Filter; setStatus(v); void load({ q, status: v }); }} aria-label="Status">
            <option value="">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="deleted">Deleted</option>
          </select>
          <button className="btn btn-primary" disabled={busy}>Search</button>
        </form>
        {err && <div className="err-box mt-16"><CircleAlert /><span>{err}</span></div>}
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>Email</th><th>Status</th><th>Profile</th><th>Joined</th><th>Last sign-in</th></tr></thead>
            <tbody>
              {rows?.map((u) => (
                <tr key={u.id}>
                  <td><Link href={`/admin/users/${u.id}`}>{u.email}</Link></td>
                  <td><StatusBadge status={u.status} admin={u.admin} /></td>
                  <td>{u.profile ? <span>{u.profile.handle} <span className="muted">· {u.profile.published ? u.profile.mode : 'not published'}</span></span> : <span className="muted">none</span>}</td>
                  <td>{fmtDate(u.createdAt)}</td>
                  <td>{fmtDate(u.lastSignInAt)}</td>
                </tr>
              ))}
              {rows?.length === 0 && <tr><td colSpan={5} className="muted">No matching accounts.</td></tr>}
            </tbody>
          </table>
        </div>
        {next && <div className="mt-16"><button className="btn btn-ghost" disabled={busy} onClick={() => load({ q, status, cursor: next })}>Load more</button></div>}
      </div>
    </div>
  );
}
