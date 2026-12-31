-- PR #411 preview databases may already have the email-only delivery history.
DO $archive$
BEGIN
  IF to_regclass('budgetbuddy_backend.report_delivery') IS NULL THEN
    CREATE TYPE "budgetbuddy_backend"."report_delivery_status" AS ENUM('pending', 'sent', 'failed');
    CREATE TABLE "budgetbuddy_backend"."report_delivery" (
      "report_delivery_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "owner_id" varchar NOT NULL,
      "period_key" varchar(7) NOT NULL,
      "content_hash" varchar(64) NOT NULL,
      "report_id" uuid,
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
    ALTER TABLE "budgetbuddy_backend"."report_delivery" ADD CONSTRAINT "report_delivery_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "budgetbuddy_auth"."user"("id") ON DELETE cascade ON UPDATE no action;
  ELSE
    ALTER TABLE "budgetbuddy_backend"."report_delivery" ADD COLUMN "report_id" uuid;
  END IF;
END
$archive$;
--> statement-breakpoint
CREATE TABLE "budgetbuddy_backend"."report_job" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" varchar NOT NULL,
	"request_id" uuid NOT NULL,
	"period_key" varchar(7) NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"send_email" boolean NOT NULL,
	"address_hash" text,
	"mail_status" text,
	"message_id" text,
	"report_id" uuid,
	"reused" boolean DEFAULT false NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "budgetbuddy_backend"."report_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" varchar NOT NULL,
	"period_key" varchar(7) NOT NULL,
	"content_hash" varchar(64) NOT NULL,
	"version" integer,
	"source" text NOT NULL,
	"object_key" text NOT NULL,
	"bytes" integer,
	"data_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone,
	"lease_until" timestamp with time zone,
	"language" text NOT NULL,
	"currency" text NOT NULL,
	"time_zone" text NOT NULL,
	"transaction_count" integer NOT NULL,
	"income" double precision NOT NULL,
	"expenses" double precision NOT NULL,
	"balance" double precision NOT NULL,
	CONSTRAINT "report_version_owner_id_id_unique" UNIQUE("owner_id","id")
);
--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN "reports_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN IF NOT EXISTS "report_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN IF NOT EXISTS "report_opted_in_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN IF NOT EXISTS "report_opted_out_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN IF NOT EXISTS "report_consent_version" varchar(32);--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN IF NOT EXISTS "report_force_redelivery_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN IF NOT EXISTS "report_last_delivery_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."preference" ADD COLUMN IF NOT EXISTS "report_last_delivery_status" varchar(16);--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."report_delivery" ADD CONSTRAINT "report_delivery_owner_id_report_id_report_version_owner_id_id_fk" FOREIGN KEY ("owner_id","report_id") REFERENCES "budgetbuddy_backend"."report_version"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."report_job" ADD CONSTRAINT "report_job_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "budgetbuddy_auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."report_job" ADD CONSTRAINT "report_job_owner_id_report_id_report_version_owner_id_id_fk" FOREIGN KEY ("owner_id","report_id") REFERENCES "budgetbuddy_backend"."report_version"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."report_version" ADD CONSTRAINT "report_version_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "budgetbuddy_auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "report_delivery_delivery_key_idx" ON "budgetbuddy_backend"."report_delivery" USING btree ("delivery_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "report_delivery_owner_period_sent_at_idx" ON "budgetbuddy_backend"."report_delivery" USING btree ("owner_id","period_key","sent_at");--> statement-breakpoint
CREATE UNIQUE INDEX "report_request_idx" ON "budgetbuddy_backend"."report_job" USING btree ("owner_id","request_id");--> statement-breakpoint
CREATE INDEX "report_queue_idx" ON "budgetbuddy_backend"."report_job" USING btree ("status","available_at");--> statement-breakpoint
CREATE INDEX "report_job_owner_idx" ON "budgetbuddy_backend"."report_job" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "report_content_idx" ON "budgetbuddy_backend"."report_version" USING btree ("owner_id","period_key","content_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "report_version_idx" ON "budgetbuddy_backend"."report_version" USING btree ("owner_id","period_key","version");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "preference_report_enabled_owner_idx" ON "budgetbuddy_backend"."preference" USING btree ("owner_id") WHERE "budgetbuddy_backend"."preference"."report_enabled" = true;
--> statement-breakpoint
-- Retain existing opt-ins and delivery timestamps. All other accounts start disabled.
UPDATE "budgetbuddy_backend"."preference" SET "reports_enabled" = true WHERE "report_enabled" = true;
