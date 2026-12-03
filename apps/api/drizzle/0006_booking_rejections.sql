CREATE TYPE "public"."booking_rejection_reason" AS ENUM('BLOCKED', 'PHONE_LIMIT');--> statement-breakpoint
CREATE TABLE "booking_rejections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"reason" "booking_rejection_reason" NOT NULL,
	"service_id" uuid,
	"requested_starts_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "booking_rejections" ADD CONSTRAINT "booking_rejections_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_rejections" ADD CONSTRAINT "booking_rejections_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_rejections_client_id_created_at_idx" ON "booking_rejections" USING btree ("client_id","created_at");