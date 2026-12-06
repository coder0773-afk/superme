import type { FastifyReply } from 'fastify';
import { config } from '../config.js';

export const SESSION_COOKIE = 'sm_session';
export const ANON_COOKIE = 'sm_anon';
export const SESSION_DAYS = 30;

const base = () => ({ path: '/', httpOnly: true, sameSite: 'lax' as const, secure: config().COOKIE_SECURE });

export const setSessionCookie = (res: FastifyReply, token: string) =>
  res.setCookie(SESSION_COOKIE, token, { ...base(), maxAge: SESSION_DAYS * 86400 });
export const clearSessionCookie = (res: FastifyReply) => res.clearCookie(SESSION_COOKIE, base());
export const setAnonCookie = (res: FastifyReply, token: string) =>
  res.setCookie(ANON_COOKIE, token, { ...base(), maxAge: 7 * 86400 });
export const clearAnonCookie = (res: FastifyReply) => res.clearCookie(ANON_COOKIE, base());
