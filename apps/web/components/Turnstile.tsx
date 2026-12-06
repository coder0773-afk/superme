'use client';
import { useEffect, useRef } from 'react';

declare global { interface Window { turnstile?: { render: (el: HTMLElement, o: Record<string, unknown>) => string; remove: (id: string) => void } } }

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? '';
export const turnstileEnabled = !!SITE_KEY;

/** Cloudflare Turnstile bot check. Renders nothing when no site key is configured (dev). */
/** `action` is checked by the API (SM-018): a token solved for one form is refused on another. */
export function Turnstile({ onToken, action }: { onToken: (t: string) => void; action: 'otp' | 'draft' }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!SITE_KEY || !el.current) return;
    let id: string | undefined;
    const mount = () => { if (window.turnstile && el.current) id = window.turnstile.render(el.current, { sitekey: SITE_KEY, action, callback: onToken, appearance: 'interaction-only' }); };
    if (window.turnstile) mount();
    else {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true; s.onload = mount; document.head.appendChild(s);
    }
    return () => { if (id && window.turnstile) window.turnstile.remove(id); };
  }, [onToken, action]);
  return SITE_KEY ? <div ref={el} className="mt-16" /> : null;
}
