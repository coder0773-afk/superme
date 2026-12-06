import { RESERVED_HANDLES } from '@superme/shared';

/** Internal path prefix for profile renders. Only `proxy.ts` may route here (direct requests get 404). */
export const RENDER_PREFIX = '/profile-render';
/** Epoch used to render the styled 404 page for a profile that is missing or private. */
export const MISSING_EPOCH = 'missing';

/** `/<handle>` or `/<handle>/opengraph-image…` as a visitor requests it. Handles are case-insensitive. */
const PROFILE_PATH = /^\/([A-Za-z0-9-]{3,30})(\/opengraph-image[^/]*)?\/?$/;

export type ProfilePath = { handle: string; raw: string; og: boolean };

/** Returns the profile this path addresses, or null for app routes (create, dashboard, privacy…) and anything else. */
export function parseProfilePath(pathname: string): ProfilePath | null {
  const m = PROFILE_PATH.exec(pathname);
  if (!m) return null;
  const raw = m[1]!;
  const handle = raw.toLowerCase();
  if (RESERVED_HANDLES.has(handle)) return null;
  return { handle, raw, og: !!m[2] };
}
