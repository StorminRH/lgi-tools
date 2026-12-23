CREATE TABLE "net_worth_revalues" (
	"user_id" text PRIMARY KEY NOT NULL,
	"revalued_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "net_worth_revalues" ADD CONSTRAINT "net_worth_revalues_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;