CREATE TYPE "public"."session_stage" AS ENUM('PASSWORD_CHANGE', 'TOTP_SETUP', 'RECOVERY_CODES', 'TOTP_VERIFY', 'FULL');--> statement-breakpoint
CREATE TABLE "recovery_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
-- Hand-written: every session opened before login stages existed is logged out, so none
-- can become FULL by default (ADR-0004). The column then needs no default.
DELETE FROM "sessions";--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "stage" "session_stage" NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "failed_attempts" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "totp_pending_secret_enc" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_secret_enc" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_enabled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_last_step" bigint;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "recovery_codes_confirmed_batch_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "recovery_codes_waived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "recovery_codes" ADD CONSTRAINT "recovery_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recovery_codes_user_id_batch_id_idx" ON "recovery_codes" USING btree ("user_id","batch_id");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_totp_enabled_with_secret" CHECK (("users"."totp_secret_enc" IS NULL) = ("users"."totp_enabled_at" IS NULL));