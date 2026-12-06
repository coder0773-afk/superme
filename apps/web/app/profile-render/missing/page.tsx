import { notFound } from 'next/navigation';

/**
 * Target of `proxy.ts` for profiles that are missing, private or deleted, and for direct requests to the
 * internal render path. Dynamic on purpose: the 404 is sent with no-store, so a profile made public again
 * is visible at once rather than after a cached "not found" expires.
 */
export const dynamic = 'force-dynamic';

export default function MissingProfile() {
  notFound();
}
