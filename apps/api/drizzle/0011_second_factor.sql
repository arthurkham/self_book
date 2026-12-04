CREATE TYPE "public"."recovery_codes_renewal_reason" AS ENUM('REISSUE', 'NEW_AUTHENTICATOR');--> statement-breakpoint
CREATE TYPE "public"."session_login_method" AS ENUM('PASSWORD_TOTP', 'RECOVERY_CODE');--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "totp_pending_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "login_method" "session_login_method" DEFAULT 'PASSWORD_TOTP' NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "login_recovery_batch_id" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "failed_rechecks" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "recovery_codes_renewal_required_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "recovery_codes_renewal_reason" "recovery_codes_renewal_reason";--> statement-breakpoint
-- Drafts of unfinished first logins started at the password check (at most 15 minutes ago).
UPDATE "sessions" SET "totp_pending_started_at" = "created_at" WHERE "totp_pending_secret_enc" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_totp_pending_complete" CHECK (("sessions"."totp_pending_secret_enc" IS NULL) = ("sessions"."totp_pending_started_at" IS NULL));--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_login_recovery_batch" CHECK (("sessions"."login_method" = 'RECOVERY_CODE') = ("sessions"."login_recovery_batch_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_recovery_codes_renewal_complete" CHECK (("users"."recovery_codes_renewal_required_at" IS NULL) = ("users"."recovery_codes_renewal_reason" IS NULL));