import { z } from 'zod';
import type { PrivacyMode } from './schema.js';

/**
 * Admin page contracts. Admins see account and profile METADATA only: no profile content, bios or drafts, whatever
 * the privacy mode (owner decision, 2026-12-13). Public and link-only profiles can be opened like any visitor would.
 */

export type UserStatus = 'active' | 'suspended' | 'deleted';

export interface AdminStatsDto {
  users: { total: number; active: number; suspended: number; deleted: number; admins: number };
  signups: { last24h: number; last7d: number; last30d: number; perDay: { day: string; count: number }[] };
  signIns: { last24h: number; last7d: number };
  profiles: { total: number; published: number; byMode: Record<PrivacyMode, number> };
  drafts: { last24h: number; failedLast24h: number };
}

export interface AdminUserRow {
  id: string;
  email: string;
  status: UserStatus;
  admin: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  profile: { handle: string; mode: PrivacyMode; published: boolean } | null;
}

export interface AdminUserListDto { users: AdminUserRow[]; next: string | null }

export interface AdminUserDetailDto {
  user: AdminUserRow & { deletedAt: string | null };
  profile: null | {
    handle: string; mode: PrivacyMode; published: boolean; publishedAt: string | null; updatedAt: string; versions: number;
    /** Set only when a visitor could open it right now (published, not private, owner active). */
    publicPath: string | null;
  };
  sessions: { active: number; lastSeenAt: string | null };
  consents: { kind: string; noticeVersion: string; createdAt: string }[];
  /** The account's recent audit trail: what happened and when. No IPs or meta values. */
  activity: { action: string; at: string; byAdmin: boolean }[];
}

export const AdminUserQuery = z.object({
  q: z.string().trim().max(254).optional(),
  status: z.enum(['active', 'suspended', 'deleted']).optional(),
  cursor: z.string().max(200).optional()
}).strict();

/** Suspending or restoring an account needs a short reason; it is kept in the audit log. */
export const AdminStatusBody = z.object({
  status: z.enum(['active', 'suspended']),
  reason: z.string().trim().min(3, 'Give a short reason').max(200)
}).strict();
