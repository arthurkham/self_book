CREATE TABLE "days_off" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"master_profile_id" uuid NOT NULL,
	"date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "schedule_intervals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"master_profile_id" uuid NOT NULL,
	"weekday" smallint NOT NULL,
	"start_time" time NOT NULL,
	"end_time" time NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_intervals_weekday_range" CHECK ("schedule_intervals"."weekday" BETWEEN 1 AND 7),
	CONSTRAINT "schedule_intervals_end_after_start" CHECK ("schedule_intervals"."end_time" > "schedule_intervals"."start_time")
);
--> statement-breakpoint
CREATE TABLE "time_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"master_profile_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "time_blocks_ends_after_starts" CHECK ("time_blocks"."ends_at" > "time_blocks"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "days_off" ADD CONSTRAINT "days_off_master_profile_id_master_profiles_id_fk" FOREIGN KEY ("master_profile_id") REFERENCES "public"."master_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_intervals" ADD CONSTRAINT "schedule_intervals_master_profile_id_master_profiles_id_fk" FOREIGN KEY ("master_profile_id") REFERENCES "public"."master_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_blocks" ADD CONSTRAINT "time_blocks_master_profile_id_master_profiles_id_fk" FOREIGN KEY ("master_profile_id") REFERENCES "public"."master_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_blocks" ADD CONSTRAINT "time_blocks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "days_off_master_profile_id_date_key" ON "days_off" USING btree ("master_profile_id","date");--> statement-breakpoint
CREATE INDEX "schedule_intervals_master_profile_id_idx" ON "schedule_intervals" USING btree ("master_profile_id");--> statement-breakpoint
CREATE INDEX "time_blocks_master_profile_id_starts_at_idx" ON "time_blocks" USING btree ("master_profile_id","starts_at");--> statement-breakpoint
-- Hand-written: existing master profiles start with Mon–Fri 09:00–18:00 (spec §3), like new ones.
INSERT INTO "schedule_intervals" ("master_profile_id", "weekday", "start_time", "end_time")
SELECT mp."id", d.weekday, TIME '09:00', TIME '18:00'
FROM "master_profiles" mp CROSS JOIN generate_series(1, 5) AS d(weekday);
