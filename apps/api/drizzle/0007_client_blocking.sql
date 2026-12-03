ALTER TABLE "clients" ADD COLUMN "blocked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "blocked_reason" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "blocked_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_blocked_by_user_id_users_id_fk" FOREIGN KEY ("blocked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Hand-written: clients blocked before reasons existed (manually, in the database) keep their block.
UPDATE "clients" SET "blocked_at" = now(), "blocked_reason" = 'Blocked before block reasons were recorded' WHERE "is_blocked";--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_block_complete" CHECK (("clients"."is_blocked" AND "clients"."blocked_at" IS NOT NULL AND coalesce(btrim("clients"."blocked_reason"), '') <> '') OR (NOT "clients"."is_blocked" AND "clients"."blocked_at" IS NULL AND "clients"."blocked_reason" IS NULL));