ALTER TABLE "investigations" ADD COLUMN "step_count" integer;--> statement-breakpoint
UPDATE "investigations" SET "step_count" = "runs"."step_count" FROM "runs" WHERE "runs"."id" = "investigations"."run_id";--> statement-breakpoint
ALTER TABLE "investigations" ALTER COLUMN "step_count" SET NOT NULL;
