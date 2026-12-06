'use client';
import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { CircleAlert, FlaskConical, Lock, Mail } from 'lucide-react';
import { isEmail } from '@superme/shared';
import { api, ApiError } from '@/lib/api';
import { Turnstile, turnstileEnabled } from './Turnstile';

type Props = { mode: 'signup' | 'signin'; initialEmail?: string; onDone: (r: { user: { id: string; email: string }; created: boolean }) => void };

/** Email → 6-digit code. Used for sign-up (step 2 of create) and for returning sign-in. */
export function AuthForm({ mode, initialEmail = '', onDone }: Props) {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | undefined>();
  const [consent, setConsent] = useState(false);
  const [needConsent, setNeedConsent] = useState(mode === 'signup');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [token, setToken] = useState('');
  const onToken = useCallback((t: string) => setToken(t), []);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (cooldown <= 0) return; const t = setTimeout(() => setCooldown((c) => c - 1), 1000); return () => clearTimeout(t); }, [cooldown]);
  useEffect(() => { if (step === 'code') codeRef.current?.focus(); }, [step]);

  const send = async () => {
    setErr('');
    if (!isEmail(email)) { setErr('Enter a valid email address'); return; }
    if (turnstileEnabled && !token) { setErr('Please complete the security check.'); return; }
    setBusy(true);
    try {
      const r = await api<{ resendIn: number; devCode?: string }>('/auth/otp/request', { method: 'POST', body: { email, turnstileToken: token || undefined } });
      setDevCode(r.devCode); setCode(r.devCode ?? ''); setCooldown(r.resendIn); setStep('code');
    } catch (e) { setErr((e as ApiError).message); if ((e as ApiError).retryAfter) setCooldown((e as ApiError).retryAfter!); }
    finally { setBusy(false); }
  };

  const verify = async () => {
    setErr('');
    const c = code.replace(/\D/g, '');
    if (c.length !== 6) { setErr('Enter the 6-digit code from your email'); return; }
    if (needConsent && !consent) { setErr('Please tick the box to continue'); return; }
    setBusy(true);
    try {
      const r = await api<{ user: { id: string; email: string }; created: boolean }>('/auth/otp/verify', { method: 'POST', body: { email, code: c, acceptTerms: consent || undefined, ageConfirmed: consent || undefined } });
      onDone(r);
    } catch (e) {
      const ae = e as ApiError;
      if (ae.code === 'consent_required') setNeedConsent(true);
      setErr(ae.message);
      if (ae.code === 'code_expired' || ae.code === 'too_many_attempts') { setCode(''); }
    } finally { setBusy(false); }
  };

  const submit = (e: FormEvent) => { e.preventDefault(); if (step === 'email') send(); else verify(); };

  return (
    <form className="auth-form" noValidate onSubmit={submit}>
      {step === 'email' ? <>
        <div className={`field ${err ? 'invalid' : ''}`} data-field="email">
          <label className="label" htmlFor="au-email">Email address</label>
          <div className="input-icon"><Mail /><input className="input" id="au-email" type="email" autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value.trim()); setErr(''); }} placeholder="you@example.com" /></div>
        </div>
        <Turnstile action="otp" onToken={onToken} />
        {err && <p className="inline-err" role="alert"><CircleAlert />{err}</p>}
        <button className="btn btn-primary btn-lg auth-btn" type="submit" disabled={busy}>{busy ? 'Sending code…' : mode === 'signin' ? 'Send sign-in code' : 'Send verification code'}</button>
        <p className="auth-note"><Lock /> We’ll email you a 6-digit code. No password to remember.</p>
      </> : <>
        <p className="auth-sent">We sent a 6-digit code to <b>{email}</b>. <button type="button" className="link-btn" onClick={() => { setStep('email'); setErr(''); }}>Change</button></p>
        <div className={`field ${err ? 'invalid' : ''}`} data-field="code">
          <label className="label" htmlFor="au-code">Verification code</label>
          <input ref={codeRef} className="input otp" id="au-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '')); setErr(''); }} />
        </div>
        {devCode && <div className="demo-note"><FlaskConical /><span>Development mode: no email is sent. Your code is <b>{devCode}</b>, already filled in.</span></div>}
        {needConsent && <label className="consent"><input type="checkbox" checked={consent} onChange={(e) => { setConsent(e.target.checked); setErr(''); }} />
          <span>I’m 18 or older and I agree to the <Link href="/terms" target="_blank">Terms</Link> and <Link href="/privacy" target="_blank">Privacy notice</Link>.</span></label>}
        {err && <p className="inline-err" role="alert"><CircleAlert />{err}</p>}
        <button className="btn btn-primary btn-lg auth-btn" type="submit" disabled={busy}>{busy ? 'Verifying…' : 'Verify and continue'}</button>
        <p className="auth-note">Didn’t get it? {cooldown > 0 ? <span>You can ask for a new code in {cooldown}s.</span> : <button type="button" className="link-btn" onClick={send}>Send a new code</button>}</p>
      </>}
    </form>
  );
}
