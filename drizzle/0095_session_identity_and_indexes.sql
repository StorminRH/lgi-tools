CREATE INDEX "eve_groups_category_id_idx" ON "eve_groups" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "eve_types_group_id_idx" ON "eve_types" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "market_prices_updated_at_idx" ON "market_prices" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "corp_member_roles_corporation_id_idx" ON "corp_member_roles" USING btree ("corporation_id");--> statement-breakpoint
CREATE INDEX "session_user_id_expires_at_idx" ON "session" USING btree ("user_id","expires_at");--> statement-breakpoint
CREATE INDEX "session_expires_at_idx" ON "session" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "verification_expires_at_idx" ON "verification" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "owned_blueprints_owner_type_idx" ON "owned_blueprints" USING btree ("owner_type","owner_id","type_id");--> statement-breakpoint
CREATE INDEX "wh_statics_snapshots_status_created_at_idx" ON "wh_statics_snapshots" USING btree ("status","created_at");--> statement-breakpoint
DROP INDEX "blueprint_flat_materials_blueprint_idx";--> statement-breakpoint
DROP INDEX "session_user_id_idx";--> statement-breakpoint
DROP INDEX "owned_blueprints_owner_idx";--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "active_character_name" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "active_character_portrait" text;--> statement-breakpoint
CREATE INDEX "user_role_idx" ON "user" USING btree ("role");--> statement-breakpoint
-- Sessions now read the active character from the user row alone, so every row
-- is settled once here: the current choice while it is still linked, else the
-- oldest link, else none. settleActiveCharacter keeps rows right from now on.
UPDATE "user" SET
	"active_character_id" = settled.character_id,
	"active_character_name" = settled.name,
	"active_character_portrait" = settled.portrait_url
FROM (
	SELECT u."id" AS user_id, link.character_id, link.name, link.portrait_url
	FROM "user" u
	LEFT JOIN LATERAL (
		SELECT a."account_id"::bigint AS character_id, c."name", c."portrait_url"
		FROM "account" a
		LEFT JOIN "characters" c
			ON c."character_id" = CASE WHEN a."account_id" ~ '^[0-9]+$' THEN a."account_id"::bigint END
		WHERE a."user_id" = u."id" AND a."provider_id" = 'eve' AND a."account_id" ~ '^[0-9]{1,15}$'
		ORDER BY (a."account_id" = u."active_character_id"::text) DESC NULLS LAST, a."created_at", a."id"
		LIMIT 1
	) link ON true
) settled
WHERE "user"."id" = settled.user_id
	AND ("user"."active_character_id", "user"."active_character_name", "user"."active_character_portrait")
		IS DISTINCT FROM (settled.character_id, settled.name, settled.portrait_url);
