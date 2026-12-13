-- Admin role (owner request, 2026-12-13). Additive: existing rows get 'user'; the previous app version ignores the column.
-- Rollback is not needed for the old version to run; leave the column in place.
CREATE TYPE "public"."user_role" AS ENUM('user', 'admin');--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "role" "user_role" DEFAULT 'user' NOT NULL;