CREATE TABLE "site_announcement" (
	"slot" integer PRIMARY KEY NOT NULL,
	"revision" integer NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"kind" text NOT NULL,
	"audience" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "last_announcement_revision" integer DEFAULT 0 NOT NULL;