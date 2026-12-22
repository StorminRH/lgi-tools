# ESI contract and freshness

`ESI_COMPATIBILITY_DATE` in [`src/config/esi.ts`](../src/config/esi.ts) pins the shape of every ESI answer. Nothing moves it automatically. It is 2026-11-19, reviewed on 2026-12-22 and moved from 2025-08-26 in PR 6 of #735.

## Moving the date

1. Fetch the available dates from `https://esi.evetech.net/meta/compatibility-dates` and both specs from `https://esi.evetech.net/meta/openapi.json?compatibility_date=<date>`.
2. For each route in [`entries.ts`](../src/lib/esi-datasets/entries.ts), compare the resolved response schema, parameters, scopes, rate limit and `x-client-cache-ttl` / `x-server-cache-ttl`. Specs drop the trailing slash on some paths.
3. For each changed schema, find the projection that reads it and add a test with the new body.
4. Call the public routes under both dates. Send an ETag held under the old date with the new one: a changed body must answer 200, not 304.
5. Change the constant and update this page.

### 2025-08-26 to 2026-11-19

All 34 registered operations exist in both specs with the same scopes, rate limits and cache times. Two bodies changed:

| Operation | Change | What we read |
| --- | --- | --- |
| `GET /characters/{character_id}/` | Adds `achievement_score`, `character_title_id`, `corporation_title` | `birthday`, `security_status`: unchanged |
| `GET /corporations/{corporation_id}/` | `tax_rate` becomes `tax_rates`, `faction_id` becomes `enlisted_faction_id`, `ceo_id` and `creator_id` become optional, adds `state`, `type`, `palette`, `friendly_fire` | `home_station_id`: unchanged |

Stored answers need no flush. Live, an ETag from the old date answered 200 on both changed routes and 304 on status, prices, system indices and history, whose bodies were identical. Region order pages kept the same body fields, page count, ETag and Expires. The names, IDs and affiliation POSTs answered the same.

The date is part of an asset snapshot's `request_hash` and `source_version`. Both are only recorded. Readers find a snapshot by its ID, corporation and endpoint, so older snapshots stay readable until their seven days are up.

## How long an answer stays fresh

[`freshness.ts`](../src/platform/esi/freshness.ts) is the only reader of CCP's freshness headers. The Neon response store and the Convex map tracker both use it, on 200, 304 and refusals:

1. `no-store` or an unqualified `no-cache`: due at once. The ETag is kept, so the next read can still be a 304.
2. `max-age`: counted from the answer's Date, less any Age. It outranks Expires.
3. Expires, except on the event-cached reads.
4. Otherwise the route's published cache time from `entries.ts`, or the tracker's own fallback. Market history publishes none, so it is due at once.

A refusal or 5xx that may not be cached uses the published time, so a settled 403 is not asked again on every view.

Skills, skill queue, location and online status are event-cached: CCP clears its copy when something changes in game, and [says not to rely on their Expires](https://developers.eveonline.com/blog/smarter-caching-when-events-drive-invalidation). Ship is still time-based. A new event-cached route needs an entry in `EVENT_CACHED_PATH`, and the store's expiry test checks its published time.

`must-revalidate` and `stale-if-error` change nothing here. A page shows its stored copy while it refreshes, as before.

## Rollout and rollback

There is no migration, new table, scope, environment variable or cache flush. Expiries already stored stand until they pass. Deploy the site and Convex together, since the tracker bundles the same code.

To roll back, revert the PR and deploy both again. The older code reads every row written since. To undo only the date, set the constant back: the two changed routes answer 200 once more and the rest are unaffected.

## Checks that need a hosted, signed-in account

An unauthenticated call to a personal route returns 401 with no freshness headers, so these are covered by synthetic tests only. On staging, with a linked account:

- Record Cache-Control, Date, Age and Expires on skills, skill queue, location, online and ship, for a 200 and a 304. If any event-cached read sends `no-cache`, each view asks CCP again and `/online` is asked on every tracking run instead of once a minute.
- Change the skill queue in game and confirm the next view after the stored time shows it.
- Track a pilot through a jump, a ship change, a logout and a login. Compare calls per minute with the previous release.
- Open the character sheet, corporation holdings, assets and jobs, with and without the Director role.
