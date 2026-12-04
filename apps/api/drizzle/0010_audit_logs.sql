CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_type" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid,
	"target_type" text,
	"target_id" uuid,
	"ip" "inet",
	"user_agent" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "audit_logs_event_type_format" CHECK ("audit_logs"."event_type" ~ '^[a-z_]+([.][a-z_]+)+$'),
	CONSTRAINT "audit_logs_target_complete" CHECK (("audit_logs"."target_type" IS NULL) = ("audit_logs"."target_id" IS NULL)),
	CONSTRAINT "audit_logs_user_agent_length" CHECK (char_length("audit_logs"."user_agent") <= 512),
	CONSTRAINT "audit_logs_details_is_object" CHECK (jsonb_typeof("audit_logs"."details") = 'object')
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_occurred_at_idx" ON "audit_logs" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "audit_logs_user_id_occurred_at_idx" ON "audit_logs" USING btree ("user_id","occurred_at");