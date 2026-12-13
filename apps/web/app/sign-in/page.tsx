'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AuthForm } from '@/components/AuthForm';
import { adminReturnPath } from '@/lib/admin';

export default function SignInPage() {
  const router = useRouter();
  const done = (r: { created: boolean }) => {
    // ?next= only ever leads back to an admin page; anything else is ignored, so it can't be an open redirect.
    const next = adminReturnPath(new URLSearchParams(window.location.search).get('next'));
    router.push(next ?? (r.created ? '/create' : '/dashboard'));
    router.refresh();
  };
  return (
    <div className="container page"><div className="auth-wrap">
      <div className="auth-side"><h1>Sign in</h1><p>Enter the email you verified when you created your identity. We’ll send you a one-time code.</p></div>
      <div className="card pad-lg auth-card">
        <AuthForm mode="signin" onDone={done} />
        <p className="auth-foot">New here? <Link className="link-btn" href="/create">Create your identity</Link></p>
      </div>
    </div></div>
  );
}
