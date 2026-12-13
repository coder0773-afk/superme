import { sql } from 'drizzle-orm';
import { boolean, index, inet, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Focus, ProfileContent, Visibility } from '@superme/shared';

const id = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const privacyMode = pgEnum('privacy_mode', ['private', 'link', 'indexed']);
export const draftStatus = pgEnum('draft_status', ['queued', 'generating', 'ready', 'failed']);
export const userStatus = pgEnum('user_status', ['active', 'suspended', 'deleted']);
/** Admins can open /admin. Granted and revoked only from the server (apps/api/src/scripts/admin.ts), never through the API. */
export const userRole = pgEnum('user_role', ['user', 'admin']);

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull(),
  status: userStatus('status').notNull().default('active'),
  role: userRole('role').notNull().default('user'),
  createdAt: createdAt(),
  lastSignInAt: timestamp('last_sign_in_at', { withTimezone: true }),
  deletedAt: timestamp('deleted_at', { withTimezone: true })
}, (t) => [uniqueIndex('users_email_uq').on(sql`lower(${t.email})`)]);

/** Opaque session tokens: only the SHA-256 of the cookie value is stored. */
export const sessions = pgTable('sessions', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  createdAt: createdAt(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  ip: inet('ip'),
  userAgent: text('user_agent')
}, (t) => [uniqueIndex('sessions_token_uq').on(t.tokenHash), index('sessions_user_idx').on(t.userId)]);

export const profiles = pgTable('profiles', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  handle: text('handle').notNull(),
  mode: privacyMode('mode').notNull().default('link'),
  /** The version visitors see; null until first publish. Must be an existing version (SM-025, migration 0002). */
  publishedVersionId: uuid('published_version_id').references((): AnyPgColumn => profileVersions.id),
  /** The owner's working copy (editor state). */
  content: jsonb('content').$type<ProfileContent>().notNull(),
  visibility: jsonb('visibility').$type<Visibility>().notNull(),
  coverSeed: integer('cover_seed').notNull().default(0),
  plan: text('plan').notNull().default('free'),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
}, (t) => [uniqueIndex('profiles_user_uq').on(t.userId), uniqueIndex('profiles_handle_uq').on(t.handle), index('profiles_mode_idx').on(t.mode)]);

/** Immutable snapshots: publishing points the profile at one; gives undo and an audit trail. */
export const profileVersions = pgTable('profile_versions', {
  id: id(),
  profileId: uuid('profile_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  content: jsonb('content').$type<ProfileContent>().notNull(),
  visibility: jsonb('visibility').$type<Visibility>().notNull(),
  source: text('source').notNull(),
  createdAt: createdAt()
}, (t) => [index('profile_versions_profile_idx').on(t.profileId, t.createdAt)]);

/** Every handle a profile has used; old ones redirect until redirect_until. */
export const handles = pgTable('handles', {
  handle: text('handle').primaryKey(),
  profileId: uuid('profile_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  active: boolean('active').notNull().default(true),
  redirectUntil: timestamp('redirect_until', { withTimezone: true }),
  createdAt: createdAt()
});

/** Drafts start anonymous (owned by a signed cookie) and are claimed by the account at email verification. */
export const drafts = pgTable('drafts', {
  id: id(),
  anonTokenHash: text('anon_token_hash'),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  story: text('story').notNull(),
  focus: text('focus').$type<Focus>().notNull().default('both'),
  status: draftStatus('status').notNull().default('queued'),
  content: jsonb('content').$type<ProfileContent>(),
  error: text('error'),
  model: text('model'),
  promptVersion: text('prompt_version'),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  latencyMs: integer('latency_ms'),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
}, (t) => [index('drafts_anon_idx').on(t.anonTokenHash), index('drafts_user_idx').on(t.userId), index('drafts_expires_idx').on(t.expiresAt)]);

/** DPDP: what the person agreed to, which notice version, when and from where. */
export const consents = pgTable('consents', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  noticeVersion: text('notice_version').notNull(),
  ip: inet('ip'),
  userAgent: text('user_agent'),
  createdAt: createdAt()
}, (t) => [index('consents_user_idx').on(t.userId)]);

export const auditLog = pgTable('audit_log', {
  id: id(),
  actorUserId: uuid('actor_user_id'),
  action: text('action').notNull(),
  subject: text('subject'),
  meta: jsonb('meta').$type<Record<string, unknown>>(),
  ip: inet('ip'),
  createdAt: createdAt()
}, (t) => [index('audit_action_idx').on(t.action, t.createdAt)]);

/**
 * Transactional outbox for cache purges (SM-002). A row is written in the same transaction as the profile change
 * that makes cached copies stale, so a purge can't be lost to a crash or a Redis outage after the commit. The worker
 * claims due rows, purges, and deletes them; failures are retried with backoff until they succeed.
 */
export const purgeOutbox = pgTable('purge_outbox', {
  id: id(),
  handles: text('handles').array().notNull(),
  sitemap: boolean('sitemap').notNull().default(false),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  lastError: text('last_error'),
  createdAt: createdAt()
}, (t) => [index('purge_outbox_due_idx').on(t.nextAttemptAt)]);
