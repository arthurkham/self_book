CREATE TYPE "public"."booking_status" AS ENUM('PENDING', 'CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "booking_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"service_name" jsonb NOT NULL,
	"duration_min" integer NOT NULL,
	"price_type" "service_price_type" NOT NULL,
	"price_minor" integer,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_items_duration_positive" CHECK ("booking_items"."duration_min" > 0),
	CONSTRAINT "booking_items_price_matches_type" CHECK (("booking_items"."price_type" = 'ON_REQUEST' AND "booking_items"."price_minor" IS NULL) OR ("booking_items"."price_type" <> 'ON_REQUEST' AND "booking_items"."price_minor" IS NOT NULL AND "booking_items"."price_minor" >= 0))
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"public_id" text NOT NULL,
	"master_profile_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"created_by_user_id" uuid,
	"client_name" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"blocked_until" timestamp with time zone NOT NULL,
	"status" "booking_status" NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_user_id" uuid,
	"cancel_reason" text,
	"privacy_accepted_at" timestamp with time zone,
	"privacy_policy_version" text,
	"comment" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookings_ends_after_starts" CHECK ("bookings"."ends_at" > "bookings"."starts_at"),
	CONSTRAINT "bookings_blocked_until_after_ends" CHECK ("bookings"."blocked_until" >= "bookings"."ends_at"),
	CONSTRAINT "bookings_cancelled_at_matches_status" CHECK (("bookings"."status" = 'CANCELLED') = ("bookings"."cancelled_at" IS NOT NULL)),
	CONSTRAINT "bookings_privacy_consent_complete" CHECK (("bookings"."privacy_accepted_at" IS NULL) = ("bookings"."privacy_policy_version" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"phone" text,
	"name" text NOT NULL,
	"email" text,
	"is_blocked" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clients_phone_e164" CHECK ("clients"."phone" ~ '^\+[1-9][0-9]{6,14}$'),
	CONSTRAINT "clients_name_not_blank" CHECK (btrim("clients"."name") <> '')
);
--> statement-breakpoint
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_master_profile_id_master_profiles_id_fk" FOREIGN KEY ("master_profile_id") REFERENCES "public"."master_profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_items_booking_id_idx" ON "booking_items" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "booking_items_service_id_idx" ON "booking_items" USING btree ("service_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_public_id_key" ON "bookings" USING btree ("public_id");--> statement-breakpoint
CREATE INDEX "bookings_master_profile_id_starts_at_idx" ON "bookings" USING btree ("master_profile_id","starts_at");--> statement-breakpoint
CREATE INDEX "bookings_client_id_idx" ON "bookings" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clients_phone_key" ON "clients" USING btree ("phone");--> statement-breakpoint
-- Hand-written (drizzle-kit cannot express EXCLUDE): a master can never have two blocking
-- bookings whose [starts_at, blocked_until) ranges overlap. Cancelled bookings free the slot.
-- Violations (SQLSTATE 23P01) become 409 SLOT_TAKEN in the API. Spec §5.1, §5.4.
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_no_overlap" EXCLUDE USING gist (
	"master_profile_id" WITH =,
	tstzrange("starts_at", "blocked_until", '[)') WITH &&
) WHERE ("status" <> 'CANCELLED');
