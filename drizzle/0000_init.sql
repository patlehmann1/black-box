CREATE TABLE "investigations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"status" text NOT NULL,
	"model" text NOT NULL,
	"report" jsonb,
	"trail" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"cost_usd" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	"title" text NOT NULL,
	"project" text,
	"models" jsonb NOT NULL,
	"end_state" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"step_count" integer NOT NULL,
	"tool_count" integer NOT NULL,
	"error_count" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"peak_context" integer NOT NULL,
	"cost_usd" double precision NOT NULL,
	"unpriced_messages" integer NOT NULL,
	"signals" jsonb NOT NULL,
	"needs_review" boolean NOT NULL,
	"tape" text NOT NULL,
	"is_public" boolean DEFAULT false NOT NULL,
	"is_sample" boolean DEFAULT false NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "steps" (
	"run_id" uuid NOT NULL,
	"index" integer NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"agent_id" text,
	"tool_name" text,
	"input" text,
	"text" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" double precision,
	"model" text,
	"context_tokens" integer,
	"output_tokens" integer,
	"cost_usd" double precision,
	CONSTRAINT "steps_run_id_index_pk" PRIMARY KEY("run_id","index")
);
--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "steps" ADD CONSTRAINT "steps_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "investigations_run" ON "investigations" USING btree ("run_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "investigations_one_running" ON "investigations" USING btree ("run_id") WHERE "investigations"."status" = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "runs_source_external_id" ON "runs" USING btree ("source","external_id");--> statement-breakpoint
CREATE INDEX "runs_started_at" ON "runs" USING btree ("started_at");