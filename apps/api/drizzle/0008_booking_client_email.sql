ALTER TABLE "bookings" ADD COLUMN "client_email" text;--> statement-breakpoint
-- Hand-written: existing bookings keep sending to the email their client has now.
UPDATE "bookings" SET "client_email" = "clients"."email" FROM "clients" WHERE "clients"."id" = "bookings"."client_id" AND "clients"."email" IS NOT NULL;
