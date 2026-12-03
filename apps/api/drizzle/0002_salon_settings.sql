CREATE TABLE "salon_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"data" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_user_id" uuid,
	CONSTRAINT "salon_settings_singleton" CHECK ("salon_settings"."id" = 1),
	CONSTRAINT "salon_settings_data_is_object" CHECK (jsonb_typeof("salon_settings"."data") = 'object')
);
--> statement-breakpoint
ALTER TABLE "salon_settings" ADD CONSTRAINT "salon_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;