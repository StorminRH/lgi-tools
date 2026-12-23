CREATE TABLE "job_runs" (
	"job" text PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"trigger" text NOT NULL,
	"result" text NOT NULL,
	"attempts" integer NOT NULL,
	"reason" text,
	"last_success_at" timestamp with time zone
);
