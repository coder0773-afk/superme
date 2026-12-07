import type { FastifyReply } from 'fastify';
import { config } from '../config.js';

/** Pre-SM-019 session cookie name. Still read (and then replaced) so a rollout does not sign anyone out. */
export const LEGACY_SESSION_COOKIE = 'sm_session';
/**
 * `__Host-` makes the browser refuse the cookie unless it is Secure, has Path=/ and no Domain, so a sibling
 * subdomain can't plant or overwrite it (SM-019). Browsers reject `__Host-` cookies over plain http, so local
 * development (COOKIE_SECURE=false) keeps the legacy name.
 */
export const SECURE_SESSION_COOKIE = '__Host-sm_session';
export const ANON_COOKIE = 'sm_anon';
/**
 * "Probably signed in" hint for the browser (SM-034): readable by scripts, holds no secret ('1'), proves nothing. The
 * header and public profile pages ask /api/v1/me only when it is present, so anonymous visitors cost the origin no
 * API call. Authorisation never looks at it.
 */
export const HINT_COOKIE = 'sm_signed_in';
/** Sliding lifetime: renewed on use, at most hourly. */
export const SESSION_DAYS = 30;
/** Absolute lifetime from sign-in, however active the session is (SM-019). */
export const SESSION_MAX_DAYS = 90;

const base = () => ({ path: '/', httpOnly: true, sameSite: 'lax' as const, secure: config().COOKIE_SECURE });
export const sessionCookieName = () => (config().COOKIE_SECURE ? SECURE_SESSION_COOKIE : LEGACY_SESSION_COOKIE);

/** The session token a request carries, and whether it came in under the legacy name and should be re-issued. */
export function readSessionCookie(cookies: Record<string, string | undefined> | undefined): { token?: string; legacy: boolean } {
  const current = cookies?.[sessionCookieName()];
  if (current) return { token: current, legacy: false };
  const old = cookies?.[LEGACY_SESSION_COOKIE];
  return { token: old, legacy: !!old && sessionCookieName() !== LEGACY_SESSION_COOKIE };
}

/** Sets the session cookie, living `maxAgeS` seconds (never beyond the server-side expiry). */
export const setSessionCookie = (res: FastifyReply, token: string, maxAgeS = SESSION_DAYS * 86400) => {
  res.setCookie(sessionCookieName(), token, { ...base(), maxAge: Math.max(0, Math.floor(maxAgeS)) });
  setHintCookie(res, maxAgeS);
  if (sessionCookieName() !== LEGACY_SESSION_COOKIE) res.clearCookie(LEGACY_SESSION_COOKIE, base());
};
export const clearSessionCookie = (res: FastifyReply) => {
  res.clearCookie(sessionCookieName(), base());
  res.clearCookie(HINT_COOKIE, { ...base(), httpOnly: false });
  if (sessionCookieName() !== LEGACY_SESSION_COOKIE) res.clearCookie(LEGACY_SESSION_COOKIE, base());
};
export const setHintCookie = (res: FastifyReply, maxAgeS: number) =>
  res.setCookie(HINT_COOKIE, '1', { ...base(), httpOnly: false, maxAge: Math.max(0, Math.floor(maxAgeS)) });
export const setAnonCookie = (res: FastifyReply, token: string) =>
  res.setCookie(ANON_COOKIE, token, { ...base(), maxAge: 7 * 86400 });
export const clearAnonCookie = (res: FastifyReply) => res.clearCookie(ANON_COOKIE, base());
