'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CircleAlert, Lock, LogIn } from 'lucide-react';
import { api } from '@/lib/api';
import type { AdminBlock } from '@/lib/admin';

/** What an admin page shows instead of its content when the API refuses. */
export function AdminGate({ block, returnTo }: { block: AdminBlock; returnTo: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const signInUrl = `/sign-in?next=${encodeURIComponent(returnTo)}`;
  // A fresh admin sign-in is needed: end the current session first, so the sign-in page starts clean.
  const signInAgain = async () => {
    setBusy(true);
    try { await api('/auth/sign-out', { method: 'POST' }); } catch { /* signed out already */ }
    router.push(signInUrl);
    router.refresh();
  };
  return (
    <div className="container narrow page"><div className="state">
      <div className="icon">{block.kind === 'forbidden' ? <Lock /> : block.kind === 'error' ? <CircleAlert /> : <LogIn />}</div>
      <h3>{block.kind === 'forbidden' ? 'Not available' : block.kind === 'error' ? 'Something went wrong' : 'Sign in to continue'}</h3>
      <p>{block.message}</p>
      <div className="row wrap" style={{ justifyContent: 'center' }}>
        {block.kind === 'signin' && <Link className="btn btn-primary" href={signInUrl}>Sign in</Link>}
        {block.kind === 'reauth' && <button className="btn btn-primary" disabled={busy} onClick={signInAgain}>Sign in again</button>}
        {block.kind === 'forbidden' && <Link className="btn btn-ghost" href="/dashboard">Go to your dashboard</Link>}
        {block.kind === 'error' && <button className="btn btn-ghost" onClick={() => window.location.reload()}>Try again</button>}
      </div>
    </div></div>
  );
}

export function StatusBadge({ status, admin }: { status: string; admin?: boolean }) {
  return (
    <span className="row" style={{ gap: 6 }}>
      <span className={`adm-badge s-${status}`}>{status}</span>
      {admin && <span className="adm-badge s-admin">admin</span>}
    </span>
  );
}
