# ESI contract and freshness

`ESI_COMPATIBILITY_DATE` in [`src/config/esi.ts`](../src/config/esi.ts) pins the shape of every ESI answer. Nothing moves it automatically. It is 2026-11-19, reviewed on 2026-12-22 and moved from 2025-08-26 in PR 6 of #735.

## Moving the date

1. Fetch the available dates from `https://esi.evetech.net/meta/compatibility-dates` and both specs from `https://esi.evetech.net/meta/openapi.json?compatibility_date=<date>`.
2. For each route in [`entries.ts`](../src/lib/esi-datasets/entries.ts), compare the resolved response schema, parameters, scopes, rate limit and `x-client-cache-ttl` / `x-server-cache-ttl`. Specs drop the trailing slash on some paths.
3. For each changed schema, find the projection that reads it and add a test with the new body.
4. Call the public routes under both dates. Send an ETag held under the old date with the new one: a changed body must answer 200, not 304.
5. Change the constant and update this page.

### 2025-08-26 to 2026-11-19

All 34 registered operations exist in both specs with the same scopes, rate limits, parameters and cache times. Two response bodies changed:

| Operation | Change | What we read |
| --- | --- | --- |
| `GET /characters/{character_id}/` | Removes `title`. Adds a required `achievement_score`, and optional `character_title_id` and `corporation_title` | `birthday` and `security_status`, both unchanged |
| `GET /corporations/{corporation_id}/` | `tax_rate` becomes `tax_rates`, `faction_id` becomes `enlisted_faction_id`. `ceo_id` and `creator_id` become optional. `description`, `home_station_id`, `shares` and `war_eligible` become required. Adds `state`, `type`, `friendly_fire` and `palette` | `home_station_id`: same field and type, now always present |

When comparing the specs, drop descriptions and titles as annotations only. `title` is also the name of a property.

Stored answers need no flush. Live, an ETag from the old date answered 200 on both changed routes and 304 on status, prices, system indices and history, whose bodies were identical. Sampled region order pages kept the same body fields, page count, ETag and Expires. The names, IDs and affiliation POSTs answered the same.

The date is part of an asset snapshot's `request_hash` and `source_version`. Both are only recorded. Readers find a snapshot by its ID, corporation and endpoint, so older snapshots stay readable. Retention is unchanged: a snapshot goes after seven days unless it is its owner's newest or an asset row still points at it.

## How long an answer stays fresh

[`freshness.ts`](../src/platform/esi/freshness.ts) is the only reader of CCP's freshness headers. The Neon response store and the Convex map tracker both use it:

1. `no-store` or an unqualified `no-cache`: already expired.
2. `max-age`: counted from when the answer was current. That is its Date, or now less its Age, whichever is earlier. It outranks Expires.
3. Expires, aged the same way, except on the event-cached reads.
4. Otherwise the headers settle nothing.

`expires_at` in `esi_responses` says when we ask CCP again. It is not permission to reuse an HTTP response: pages show their own stored data at any age.

| The answer | Neon asks again | The tracker asks again |
| --- | --- | --- |
| Names a lifetime | When it ends | When it ends |
| Names none | After the published time in `entries.ts`. Market history publishes none and is due at once | After its own pace: online 60 s, location and ship 5 s |
| Is already expired | After 60 s, or the published time if shorter | After the same pace |

Freshness counts from when the answer came back, however long the call waited. The time we asked is kept beside it and only orders the writes.

The 60 seconds apply only to answers CCP gave no life. Without them the page's own check-backs would start the refresh again each time. The cost is that a second view within the minute shows stored data without asking.

Affiliation and corporation roles are the exception (`grantsAccess` in `entries.ts`), because the same expiry says who may still be let in. An answer that arrives already expired counts for the request that fetched it and no other. It is stored with an expiry of zero, so an overlapping request that read its clock before the check cannot reuse it. The next request asks CCP again, and a failed check grants nothing.

When several answers are taken together, such as the pages of one read or the refusals of several members, the soonest due one decides.

In the Neon store, a 304 that names no lifetime keeps the stored answer's own when that is shorter than the published time. That can run over by as long as the first call took. If the stored answer had no life left, it follows the last row of the table.

A `no-store` 200 leaves no ETag, so the ask after it is unconditional. A `no-store` 304 leaves the ETag already held, in Neon and in Convex: the next ask is conditional and still returns correct data. The data read is stored either way, as are the status record and the encrypted asset snapshot. They are LGI's records, not a response cache.

A 403 follows the same table, for the refusing user alone. So does a 503 or 504 from the status route, which means Tranquility is down. Any other failure records nothing and the next view retries. The tracker retries failures on its own schedule.

Skills, skill queue, location and online status are event-cached: CCP clears its copy when something changes in game, and [says not to rely on their Expires](https://developers.eveonline.com/blog/smarter-caching-when-events-drive-invalidation). Ship is still time-based. A new event-cached route needs an entry in `EVENT_CACHED_PATH`, and the store's expiry test checks its published time.

`must-revalidate` and `stale-if-error` change nothing here. A page shows its stored copy while it refreshes, as before.

## Maintenance pause

CCP's daily downtime halt covers 10:55 to 11:30 UTC and starts no pause. Outside it, an unscheduled outage pauses background calls on every instance through a key in the ESI scoreboard.

- Only the status route can confirm an outage: at once when its 503 says maintenance mode, or on two 503s or 504s between 25 seconds and five minutes apart. Other routes fail and recover one by one, so a 503 there pauses nothing. Neither does a timeout, a 420 or a 429.
- While it lasts, the gate refuses calls no user is waiting on with the reason `maintenance`, before they leave. Interactive calls and live access checks still go and fail closed on ESI's own answer. Nothing is recorded, so an expired answer or grant stays expired.
- One instance checks the status route each minute, or once ESI's own expiry has passed when that is later. Any success ends the pause. Overlapping checks are ordered by when each was made, in the stored status and in the pause alike, so one that answers late changes neither. Status is always asked for without an ETag: a 304 to an older check would renew whatever body a newer answer had stored. It also runs out five minutes after the last check that found ESI down, and never sooner than two minutes after the next check is due, so an open page always checks the status before its data. Outside a pause, overlapping views share one status check per 30 seconds.
- A view with something due answers `refreshing: 'paused'` and starts no refresh. An open page then asks again every 60 to 90 seconds, spread at random, until ESI is back, and shows what it holds meanwhile. On-view market prices are held back too: a stored price stays, and only a type with none is asked of Fuzzwork. The nightly price sweep follows the same rule. A pause before or during it ends the run as `paused` and failed, so net worth is not revalued that day.

In any batch, eight failures, timeouts or dropped connections in a row stop the keys not yet started. Answers already received are kept.

## Rollout and rollback

There is no migration, new table, scope, environment variable or cache flush. Expiries already stored stand until they pass. Deploy the site and Convex together, since the tracker bundles the same code.

To roll back, revert the PR and deploy both again. The older code reads every row written since. To undo only the date, set the constant back: the two changed routes answer 200 once more and the rest are unaffected.

## Checks that need a hosted, signed-in account

An unauthenticated call to a personal route returns 401 with no freshness headers, so these are covered by synthetic tests only. On staging, with a linked account:

- Record Cache-Control, Date, Age and Expires on skills, skill queue, location, online and ship, for a 200 and a 304.
- Change the skill queue in game and confirm the next view after the stored time shows it.
- Track a pilot through a jump, a ship change, a logout and a login. Compare calls per minute with the previous release.
- Record the same headers on affiliation and roles. If CCP marks them uncacheable, each request makes its own check, so compare call counts.
- Move a pilot out of a corporation, or remove a role, and confirm access ends once the stored answer runs out.
- Grant a pilot the Director role after a refusal and confirm corporation assets recover.
- Open the character sheet, corporation holdings, assets and jobs, with and without the Director role.
