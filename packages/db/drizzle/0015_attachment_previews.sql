CREATE TABLE "budgetbuddy_backend"."attachment_preview_backfill" (
	"attachment_id" uuid PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."attachment" ADD COLUMN "preview_location" text;--> statement-breakpoint
ALTER TABLE "budgetbuddy_backend"."attachment_preview_backfill" ADD CONSTRAINT "attachment_preview_backfill_attachment_id_attachment_attachment_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "budgetbuddy_backend"."attachment"("attachment_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
INSERT INTO "budgetbuddy_backend"."attachment_preview_backfill" ("attachment_id")
SELECT "attachment_id" FROM "budgetbuddy_backend"."attachment";
