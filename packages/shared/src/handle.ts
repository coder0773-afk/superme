import { RESERVED_HANDLES } from './constants.js';
import { slugify } from './util.js';

export type HandleCheck = { ok: true } | { ok: false; reason: 'length' | 'format' | 'reserved' };

export function checkHandleFormat(raw: string): HandleCheck {
  const h = String(raw || '').trim().toLowerCase();
  if (h.length < 3 || h.length > 30) return { ok: false, reason: 'length' };
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(h)) return { ok: false, reason: 'format' };
  if (RESERVED_HANDLES.has(h)) return { ok: false, reason: 'reserved' };
  return { ok: true };
}

export const handleMessage = (c: HandleCheck): string =>
  c.ok ? '' : c.reason === 'length' ? 'Use 3 to 30 characters' : c.reason === 'format' ? 'Letters, numbers and single hyphens only' : 'That link is reserved';

/** Lower-case base-32 without i, l, o, u (Crockford), so a link read aloud or retyped is unambiguous. */
const SUFFIX_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
export const HANDLE_SUFFIX_LENGTH = 8;

/** Cryptographically secure bytes: Web Crypto, present in Node 22 and every browser. */
const secureBytes = (n: number): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(n));

/**
 * Free-plan handles: the name plus a random suffix (custom handles are a Plus feature).
 * The suffix is what keeps a "Public link" profile unguessable for someone who knows the person's name (SM-011):
 * 8 characters of base 32 from a secure generator, about 1.1 trillion options (was 4 characters from Math.random,
 * about 1.7 million). 256 is a multiple of 32, so `byte & 31` is unbiased.
 */
export function autoHandle(name: string, bytes: (n: number) => Uint8Array = secureBytes): string {
  // 30-character limit: name part + '-' + suffix.
  let base = slugify(name || '').slice(0, 30 - 1 - HANDLE_SUFFIX_LENGTH).replace(/-+$/, '');
  if (base.length < 3) base = 'me';
  const suffix = Array.from(bytes(HANDLE_SUFFIX_LENGTH), (b) => SUFFIX_ALPHABET[b & 31]).join('');
  return `${base}-${suffix}`;
}
