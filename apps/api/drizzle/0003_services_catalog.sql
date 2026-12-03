CREATE TYPE "public"."service_price_type" AS ENUM('FIXED', 'FROM', 'ON_REQUEST');--> statement-breakpoint
CREATE TABLE "service_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_categories_name_pl" CHECK (coalesce("service_categories"."name"->>'pl', '') <> '')
);
--> statement-breakpoint
CREATE TABLE "services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_id" uuid,
	"name" jsonb NOT NULL,
	"description" jsonb NOT NULL,
	"duration_min" integer NOT NULL,
	"buffer_after_min" integer DEFAULT 0 NOT NULL,
	"price_type" "service_price_type" NOT NULL,
	"price_minor" integer,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "services_name_pl" CHECK (coalesce("services"."name"->>'pl', '') <> ''),
	CONSTRAINT "services_duration_range" CHECK ("services"."duration_min" BETWEEN 5 AND 600),
	CONSTRAINT "services_buffer_range" CHECK ("services"."buffer_after_min" BETWEEN 0 AND 240),
	CONSTRAINT "services_price_matches_type" CHECK (("services"."price_type" = 'ON_REQUEST' AND "services"."price_minor" IS NULL) OR ("services"."price_type" <> 'ON_REQUEST' AND "services"."price_minor" IS NOT NULL AND "services"."price_minor" >= 0))
);
--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_category_id_service_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."service_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "services_category_id_idx" ON "services" USING btree ("category_id");