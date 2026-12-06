'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AuthForm } from '@/components/AuthForm';

export default function SignInPage() {
  const router = useRouter();
  return (
    <div className="container page"><div className="auth-wrap">
      <div className="auth-side"><h1>Sign in</h1><p>Enter the email you verified when you created your identity. We’ll send you a one-time code.</p></div>
      <div className="card pad-lg auth-card">
        <AuthForm mode="signin" onDone={(r) => { router.push(r.created ? '/create' : '/dashboard'); router.refresh(); }} />
        <p className="auth-foot">New here? <Link className="link-btn" href="/create">Create your identity</Link></p>
      </div>
    </div></div>
  );
}
