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

/** Free-plan handles: the name plus a short random suffix (custom handles are a Plus feature). */
export function autoHandle(name: string, rand: () => number = Math.random): string {
  let base = slugify(name || '').slice(0, 22).replace(/-+$/, '');
  if (base.length < 3) base = 'me';
  const suffix = Math.floor(rand() * 36 ** 4).toString(36).padStart(4, '0');
  return `${base}-${suffix}`;
}
