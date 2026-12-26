CREATE TYPE "budgetbuddy_backend"."report_delivery_status" AS ENUM('pending', 'sent', 'failed');--> statement-breakpoint
CREATE TABLE "budgetbuddy_backend"."report_delivery" (
	"report_delivery_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" varchar NOT NULL,
	"period_key" varchar(7) NOT NULL,
	"content_hash" varchar(64) NOT NULL,
	"delivery_key" varchar NOT NULL,
	"forced" boolean DEFAULT false NOT NULL,
	"force_requested_at" timestamp with time zone,
	"status" "budgetbuddy_backend"."report_delivery_status" DEFAULT 'pending' NOT NULL,
	"attempt_count" integer DEFAULT 1 NOT NULL,
	"resend_message_id" varchar(128),
	"error_code" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN "report_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN "report_opted_in_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN "report_opted_out_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN "report_consent_version" varchar(32);--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN "report_force_redelivery_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN "report_last_delivery_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN "report_last_delivery_status" varchar(16);--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."report_delivery" ADD CONSTRAINT "report_delivery_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "budgetbuddy_auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "report_delivery_delivery_key_idx" ON "budgetbuddy_backend"."report_delivery" USING btree ("delivery_key");--> statement-breakpoint
CREATE INDEX "report_delivery_owner_period_sent_at_idx" ON "budgetbuddy_backend"."report_delivery" USING btree ("owner_id","period_key","sent_at");