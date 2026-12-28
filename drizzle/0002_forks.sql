CREATE TABLE "forks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"change" jsonb NOT NULL,
	"start" integer NOT NULL,
	"model" text NOT NULL,
	"effort" text NOT NULL,
	"new_calls" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"messages" json DEFAULT '[]'::json NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pending" json DEFAULT '[]'::json NOT NULL,
	"error" text,
	"cost_usd" double precision DEFAULT 0,
	"is_public" boolean DEFAULT false NOT NULL,
	"leased_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "forks" ADD CONSTRAINT "forks_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "forks_run" ON "forks" USING btree ("run_id","created_at");