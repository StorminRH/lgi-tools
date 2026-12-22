CREATE TABLE "sde_rollback_data" (
	"relation" text NOT NULL,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sde_universe_assets" (
	"name" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"payload" jsonb NOT NULL
);
