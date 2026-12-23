# HTTP SDE ingestion

The HTTP importer and publication pipeline in #735 manage the 19 tables in [sde-tables.ts](../src/data/eve-data/sde-tables.ts). Features continue reading PostgreSQL. The [CCP announcement](https://developers.eveonline.com/blog/the-sde-over-http-static-data-dynamically) describes the release and table model.

## Daily refresh

The 11:30 UTC cron and manual refresh share one decision and one [write lock](#sde-lock-and-transaction-limits). They resolve the [latest Tranquility manifest](https://sde.evetech.net/tranquility/latest/) once and compare the installed fingerprint with the SHA-256 digest of the LGI importer format and sorted pairs of table names and opaque versions. A build number is a display value. A release can change without the build increasing.

| Observation | Action |
| --- | --- |
| Fingerprint held after rollback | Keep serving restored data until the required inputs change or an operator forces the held import |
| Verified, complete and already evaluated | Skip table downloads and publication. Record the check outcome |
| New release, same required versions | Record the evaluation. Preserve the installed build, import time, asset URLs and caches |
| Missing data, no verified fingerprint or changed required version | Download all 19 tables and run the full pipeline |
| CCP withdraws a release | Reconcile against the current manifest in either direction. Clear a superseded pending or failed status when the installed data matches |
| Release URL returns 404 or 410 | Cancel outstanding work, discard the directory, resolve a new manifest and reconsider the entire release once |
| Another writer changes the installation during the import | Discard the candidate and reconsider the entire release once against the new installation |
| Download or import fails | Preserve installed data. The next check compares with the installed fingerprint again |

Bump `IMPORT_FORMAT` in `http-manifest.ts` when normalization or import rules change the stored output for identical CCP input. The next scheduled check imports all tables once, including on installations with the old unversioned fingerprint. A format-only change affecting Atlas payloads also needs an Atlas layout version bump for immutable URLs.

Four workers share a 60-second transfer deadline (`SDE_HTTP_TABLES_TIMEOUT_MS`), independent of the ZIP budget. Measure the full 19-table transfer on staging before tuning it. Each streams a pinned URL through UTF-8 decoding, JSONL validation and normalization into a fresh directory. Node decodes compressed HTTP responses. Redirects may change path but must end on the original HTTPS origin with a matching version ETag. Table versions identify content for change detection. CCP does not document them as checksums of the JSONL bytes.

For a targeted inspection, use the manifest's `tables.<table>.record.urlTemplate` with a numeric key. For example, [Rifter type 587 for the baseline release](https://sde.evetech.net/tranquility/20261217T111834Z/types/587.json) expires when CCP retires that release. Use the current manifest to get a fresh URL. Rendering a feature never depends on this lookup.

## Scheduled recovery

The recovery route serves every daily job. This section covers the SDE, which keeps its own attempt record. [Daily jobs](daily-jobs.md) covers the rest.

Production keeps the SDE check at 11:30 UTC, GSC at 11:32 and the daily batch at 11:36. Four independent daily entries in [vercel.json](../vercel.json) call the same authenticated `GET /api/cron/recover` at **11:45, 12:15, 13:15 and 15:15 UTC**. Vercel [supports multiple schedules for one path](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs). Staging needs manual cron requests.

The connected project reports that rolling releases require an upgrade to Pro or Enterprise. That identifies Hobby by exclusion under [Vercel’s cron plan table](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing). Delivery precision is **one hour**. The 11:30 primary and 11:45 recovery may arrive in either order between 11:00 and 11:59 UTC. An early primary can publish, but CCP may not have released the day's data yet, so only a check from 11:30 UTC on settles the day. These entries provide up to four retries, with no guarantee of four deliveries after their target minutes.

Each recovery drains pending cache expiry before any release work. It looks up the latest window that is open on arrival. A window opens at its own time, except the last: nothing else can arrive in its hour, so it opens at 15:00. Before 11:45 UTC it skips release work. After that, a missing check since 11:30 UTC is due. Otherwise the latest check must predate that window and be neither complete nor blocked. A rollback never checks CCP, so it keeps the record of the last release check and uses up no window. The recovery state describes that check, and a rollback's own result appears under the latest attempt. For example, 12:05 can cover 11:45. A second delivery before 12:15 skips. Missed windows never stack and the last window remains open until midnight UTC. A run that finds another still going answers `busy` and leaves the opportunity available. The cache-only POST records its own `cron_sde_cache` action and leaves scheduled freshness unchanged.

The current attempt is stored under the `sde_refresh_attempt` key in `eve_data_meta`. A run claims it under the ingest lock by recording its start, and while that record says `running` and is under 300 seconds old, every other scheduled run, retry and admin rollback answers `busy`. It records each stage before risky work, outside the publication transaction. A missing result covers a primary that never started or could not write to PostgreSQL. A running record after the route’s 300-second `maxDuration` indicates possible interruption. That record keeps other runs out until those 300 seconds are up. The next eligible run rechecks CCP and the actual installation. If a commit succeeded before the process died, the fingerprint and completeness checks prevent duplicate publication.

- Temporary network and database errors, transfer interruptions, timeouts and `remote-unreachable` outcomes are eligible for the next window. A missed window does not create extra retries. After an attempt in the final window, the next automatic opportunity is tomorrow at 11:30 UTC.
- Only typed CCP manifest or row schema violations and invalid publication candidates stop same-day automatic checks. Unknown failures retry within the same four windows. Stored reasons exclude SQL, payloads and driver messages. Review the failed stage, validation checks or blueprint draw seed before retrying. The ordinary daily job still runs the following day.
- SDE recovery never replays the daily batch, reprices existing holdings or rewrites historical valuations. The same delivery may then rerun a price sweep or a net worth revalue that failed on its own account. The publication transaction seeds newly tracked types with immediately stale placeholders so they qualify for normal pricing. Net worth still depends on a successful price refresh.

## SDE lock and transaction limits

The ingest lock covers writing only. An import downloads, asks ESI for station names, builds the candidate in private temporary tables and validates it without the lock. It then takes `pg_advisory_xact_lock` in that same transaction, copies the candidate over the live tables and commits, which frees the lock. Every other write takes the lock for its own short transaction through `withSdeWrite`: the release decision and its status, a run's claim, station names, planner and Atlas preparation, tree rebuilds and rollback. Nothing that holds it calls the network, and a killed worker cannot leave it behind.

Because the installation can change while an import is being prepared, each run notes `sde_generation` before it reads the manifest. The decision compares it once it has the lock, and publication compares it again. If a rollback, another import or a repair got there first, the candidate is dropped and the release is reconsidered once from the new state, so a rollback made during a download wins and its hold is respected. Overtaken a second time, the import fails and the next run tries again. The command line keeps no attempt record and relies on this check alone.

Transactions that write set a 60-second lock timeout, a 60-second idle-in-transaction timeout, a 315-second statement timeout and PostgreSQL TCP keepalives (30 seconds idle, 10 seconds between probes, three probes). Transaction-local settings expire at commit or rollback. Other jobs keep their own settings. The statement limit applies per statement. The route still has 300 seconds in total.

A writer that finds the lock taken waits for it, up to the lock timeout. A run that never got the lock to claim its start answers `busy`. Check effective limits and disconnect behaviour on hosted Neon during staging verification.

The admin card identifies the current holder by PID, backend start, state and state change while the lock is held, which is now only during a write. A disappearing holder or restricted PostgreSQL visibility can leave fields unavailable. Query text and connection strings are excluded.

## Admin controls

Open **Admin → Health → SDE recovery** at `/admin/health#sde`. The card reads current release metadata independently of the selected historical range. It shows the latest cron or admin operation, last success, recovery state, next automatic opportunity (the current time while a window is open), any blocked fingerprint and cache acknowledgement. The command-line tools and deployment bootstrap continue to own their existing paths. They can change the displayed installation without creating a scheduled check.

1. **Retry SDE check** runs the ordinary manifest and completeness decision now. It respects rollback holds. An unchanged, complete release requires no download.
2. **Roll back SDE** requires confirmation and consumes the single retained copy. Both actions check the admin session, request origin and displayed generation. Rollback also verifies the retained identity under lock. If another writer changed the installation, review the refreshed card before trying again.
3. A failed restore is never automatically repeated. If a restore succeeded but expiry is pending, the next scheduled run will expire caches automatically. Retry is optional and respects the hold. Confirm the generation matches before testing fresh navigation.

Both admin actions and all scheduled checks use the same 300-second route budget. Never send the cron secret to a browser. For code rollback, revert the PR 4 schedule and handlers together. PR 3 ignores the attempt metadata and retains its existing daily job, hold and CLI recovery. No new migration is required.

## Operational checks

On a local stack, run `pnpm db:refresh-sde` twice. The second result should be `up-to-date` if CCP has published no changes. Use `pnpm db:refresh-sde --force` or `pnpm db:ingest:sde` to rebuild all data. Both commands take the lock when they write. `--keep-cache` prints and retains the attempt directory for inspection. Future runs never reuse it.

Vercel bootstrap fully imports only empty or incomplete installations. For complete data it acknowledges equivalent releases, or marks a required import pending for the daily job. This includes build-only and ZIP installations. A matching build alone never proves data identity. Bootstrap still checks the tree algorithm and prepared assets, even when the manifest is unreachable or malformed. CI seeds a private database without derived trees. It checks both the table fingerprint and input code identity for dump reuse, then verifies restored data. If the manifest is unreachable, CI can restore the newest dump matching the current importer source hash. It verifies that the embedded fingerprint matches the filename and checks all raw tables. This fallback cannot establish freshness. Missing or invalid dumps, forced ingestion and malformed manifests still fail offline. The local cloud startup also checks derived tables. It accepts any complete installation, so a local ZIP import or rollback survives a restart.

```sql
SELECT key, value, updated_at
FROM eve_data_meta
WHERE key LIKE 'sde_%'
ORDER BY key;
```

- `sde_version` and its timestamp describe the installed build and last successful import.
- `sde_installed_release` and `sde_table_fingerprint` describe the actual table set. Immutable universe URLs incorporate the installed release and format suffix. Legacy installations keep their build-only URLs until import. Each ZIP installation also gets a random `sde_asset_identity`, since two ZIPs can share a build with different content. Rollback restores it. HTTP releases leave it empty.
- `sde_published_release` identifies the last observed release. A `current` status means that release was imported or acknowledged. Pending and failed attempts leave the installed identity intact. ZIP recovery sets `unverified`. The accompanying `sde_latest_published` build is for display only.

## Publication and readers

Apply migration 0091 before deploying the new code. It adds two tables. The migration leaves the populated reference tables, their foreign keys and all application-owned data in place. The runtime role needs temporary table privileges and ordinary DML access. An older deployment can read the same tables. Avoid invoking an older writer during the rollout because it cannot enforce a rollback hold or queue cache recovery.

1. Download and normalize the candidate. Resolve names for industry stations from the parsed universe before opening a transaction. An installed name is carried over without a call while the station ID, owner, system and type still agree, so ESI is asked only about new and changed stations. It gets 20 seconds in total, after which the call is cancelled even if its answer is still arriving, and maintenance, a timeout, a dropped connection or a spent budget stops the remaining batches. ESI refuses a whole batch over one station it does not know, so a refused batch is split in halves, 24 extra calls at most, until that station stands alone. A new unresolved station can have a null name.
2. On one PostgreSQL connection, clone the release tables into transaction-local temporary tables and set the search path to `pg_temp` alone. All prepare queries must use unqualified names on the transaction connection so importer truncations only touch that private schema. An interruption drops the candidate. CI uses a separate raw-only database and skips publication.
3. Build manufacturing trees and flat materials. Check completeness, relationships, gate pairs, Dogma and missile charges, wormholes, and 100 distinct manufacturing blueprints sampled from the candidate recipes. Build and schema-check the three versioned Atlas payloads before switching.
4. Restore the live search path with the temporary schema explicitly last. Take the ingest lock and check that the installation is still the one the decision was made on. Retain the prior complete installation in `sde_rollback_data`, in batches of up to 500 rows. The backup always represents the immediately preceding complete installation, including ZIP recovery, a build-only predecessor or a forced reimport of the same fingerprint. Restore checks the saved identity and validates the data. A repair of incomplete or unidentified data clears any older backup.
5. Replace only the release tables in dependency order, register missing price placeholders and publish metadata, the prepared Atlas payloads and the next generation in one commit. The writer refuses foreign keys into these tables from outside the release. Existing prices and history are never replaced. Any error aborts the transaction, including replacement of the backup.

The live tables keep their identities. PostgreSQL row deletion preserves older snapshots for concurrent readers. Every publication, rollback and standalone tree rebuild increments `sde_generation` in the same transaction. Fallback reads for blueprint structures, search and Atlas, plus NPC missile calculations, check that generation before and after dependent HTTP database reads on a cache miss. They retry the whole read on a change and fail after three unstable attempts. Prepared reads fetch the payload and its identity in a single statement. When cached Atlas versions disagree, jump mapping reads all three from one uncached snapshot, so a mixed set cannot produce an attribution or block one.

### Prepared reads

Publication and rollback prepare the Atlas payloads and system search on the candidate connection after validation and before activation, so they go live with the release. Planner pages follow in their own locked transaction once the release is committed. A planner failure never discards a valid release or blocks a rollback: activation has already removed the old pages, readers build from the installed data, and every scheduled run, including a recovery run with no check due, tries again after it has drained pending expiry and recorded its release check. Next sends queued cache expiry only when the handler returns, so cron and admin runs stop building planner pages 240 seconds after they start (`SDE_PLANNER_CUTOFF_SECONDS`), checking before each batch and limiting each statement to 15 seconds. A rebuild that runs out of time rolls back and leaves the pages pending. Command-line runs and deployments have no cutoff, so use either if the pages never finish within a scheduled run. Compare `phaseMs.planner` with the cutoff on staging. `/admin/health#sde` shows `Preparation pending` until the set is complete, derived from the stored rows. The cause is in the function logs under `[sde] planner preparation failed`. Deployment bootstrap checks the stored formats after tree resolution, under the ingest lock. A missing or outdated format is rebuilt from the installed database, even when the CCP fingerprint is unchanged. Atlas and planner refreshes commit separately and each advances the generation if it changed anything. An Atlas failure stops the deployment, because scheduled runs never rebuild Atlas payloads for an installed release. The previous deployment keeps serving. Giving up on the lock after 60 seconds, because another run is still writing, does not stop it. Every other bootstrap failure is logged and the build continues. The next scheduled check drains pending expiry. This step leaves the installed release, ingestion timestamp and retained copy intact.

- Atlas uses the installed build, installed release and `+u6` format. Build-only restorations retain a build-based identity. Equivalent CCP releases keep the installed identity. Change `UNIVERSE_FORMAT` whenever immutable payload semantics change, including hub order. A golden test fails when the stored output changes under the same format. Adjacency carries five distances per row in Jita, Amarr, Dodixie, Rens and Hek order. Unreachable hubs stay null. The client still ranks ties locally and walks the gates itself for older layouts or a distance list that does not match the graph. A stale URL gets a 404 and the client reloads the no-store manifest once. A cached older URL never receives new bytes.
- The slim alphabetical system index stays separate from the Atlas download. The planner stores a sorted blueprint index and one display structure per published blueprint with a producing activity. Each includes names, tree heights, material categories, activity times, skill modifiers and industry target filters. Change `PLANNER_FORMAT` in `planner-assets.ts` when the projection changes, including the shared category, filter and tree code it calls. A golden test enforces this too. A tree hash mismatch rejects the stored structure until the next preparation.
- All of these rows share `sde_universe_assets`. Only the three named Atlas endpoints are publicly addressable by version. Planner rows use the `planner:` prefix and never include user state or prices. Partial prefetching, shared caches, local search ranking, edits and price refresh policies stay in their existing owners. A missing copy uses a generation-checked read during rollout.
- To revert PR 5, redeploy PR 4. Its readers rebuild the older Atlas format on cache misses and ignore planner rows. The next PR 4 publication replaces the table contents. No schema rollback or forced CCP import is required.

### Manufacturing sample

Each publication and restore draws a fresh sample of 100 published manufacturing blueprints with published products. Rank recipes randomly within product groups, then rotate across groups and product categories, separating direct raw inputs from multi-stage builds. The sample uses CCP activities before reading derived results, so missing materials cannot hide a recipe. Reaction-only recipes and retired self-recipes are excluded as roots. Nested reactions are checked.

For each blueprint, compare every tree edge and producer with the candidate recipes, multiply fractional runs through the chain and round each accumulated raw quantity once. Compare the full set with the flat materials. Fewer than 100 eligible recipes or any mismatch aborts publication. The error includes the failing blueprint ID and draw seed. To reproduce the draw on the same candidate, pass that seed as the second argument to `validateManufacturing` in a local database test.

### Station name repair

Every scheduled, retry and recovery run that did not import asks ESI for the industry stations still without a name, release change or not. Once a week (`sde_station_names_checked`) it also reads every held name back to catch renames, after the missing ones and in separate batches. That check stays due until ESI has answered for every held station, and a rollback makes it due again. The calls run before the lock is taken. Each name is written only while the installed release and the station's owner, system, type and old name are still what the call was asked about. A run that writes a name advances the generation, and one that writes none changes nothing. The retained copy is left alone, and a failure never fails the check. Results are logged under `sde:station-names`, and an import reports carried, resolved and unresolved counts with its batch outcomes in `summary.stationNames`.

### Staging timing

The CLI and cron telemetry expose `summary.phaseMs` in milliseconds. `download` includes normalization. `prepare` includes universe parsing, station resolution, temporary setup, import and trees. `names` is the station resolution on its own, already counted in `prepare`. `validate` checks completeness and data invariants. `assets` builds the Atlas payloads and system search. `retain` saves the preceding installation and `replace` activates the candidate. `planner` builds the blueprint search and planner pages after the commit, outside the publication transaction. Rollback reports `phaseMs` directly, with zero download and retention time. Its preparation reconstructs the retained rows.

Compare the phases with total cron time against the 300-second budget. Existing summary `durationMs` starts after download and includes tracked-type seeding and metadata work outside these phases. Measure on staging before considering any alternative to JSON retention.

## Rollback and cache recovery

Use the intended database environment and check `sde_previous_release` first. Each successful publication replaces the single rollback slot. To restore it, run the following command with the same access used for manual ingestion.

```sh
pnpm db:refresh-sde --rollback
```

The command holds the ingest lock from start to commit, since it needs no network. It reconstructs the retained rows locally, revalidates them, rebuilds the Atlas assets and restores the original installed identity, tree hash and import timestamp. Planner pages are rebuilt after the commit. A failed restore leaves both the active release and backup available. A successful restore consumes the backup and records the rejected HTTP fingerprint as `sde_blocked_fingerprint`. For a complete installation the scheduled job and deployment bootstrap respect that fingerprint even if CCP republishes it under another release. The public cron result stays `up-to-date` while telemetry records `releaseStatus: 'held'`. Incomplete data takes precedence over the hold and triggers repair. Different inputs resume normal processing. Rolling back a ZIP, which has no fingerprint, keeps an earlier hold. Only use `--force` to override a hold after verifying the upstream fix. A successful forced import or repair of that fingerprint clears the hold.

**Manual cache expiry.** Set `SDE_DEPLOYMENT_URL` to the origin that serves this database and configure its matching `CRON_SECRET`. Supported origins are `https://lgi.tools`, `https://staging.lgi.tools` and HTTP or HTTPS loopback origins. Protected staging can also use `VERCEL_AUTOMATION_BYPASS_SECRET`. The CLI sends an authenticated `POST /api/cron/refresh-sde` when it leaves an expiry pending: after a publication or rollback, or when the installation became current or stopped being so. Each such change advances `sde_status_revision` in the transaction that makes it, and `sde_invalidated_status_revision` records the last one expired. A change made and undone before its expiry was acknowledged therefore stays pending. The POST only handles cache expiry and needs no lock. It never checks CCP or replaces the selected data.

The CLI reports `Expired.` only after the publishing database confirms the same generation and status revision. If configuration is missing, the request fails or confirmation times out, the publication stands. The next scheduled GET handles pending expiry automatically. The authenticated POST is optional. GET also evaluates the latest release and can supersede ZIP recovery.

The scheduled route compares `sde_generation` with `sde_invalidated_generation`, and the two status revisions in the same way, before contacting CCP and again after publication. When the generations differ it expires the SDE tag, and when only the status revisions do, the version read. It acknowledges only what it observed, after the response. The step after the response expires the tag again, because Next drops expiry queued by a handler that later throws. Failure before acknowledgment leaves expiry retryable. An old response cannot acknowledge a newer publication or overwrite its acknowledgment. Check that both pairs match, then verify the status panel, Atlas manifest and a fresh Sites navigation. Next does not provide a durable acknowledgment from every serving instance. Already open tabs may need a fresh navigation.

## ZIP recovery and verification

Use `pnpm db:refresh-sde --zip` only for controlled recovery or comparison. This imports the latest legacy archive and reads its embedded build. The fingerprint is cleared and status becomes unverified. The next HTTP check imports all required tables. A ZIP download cannot select an arbitrary historical release.

For a code rollback leave migration 0091 in place. Reverting PR 3 restores the PR 2 writer and removes the hold and cache recovery behaviour. Resolve any pending invalidation and check the held release before reverting. Reverting PR 2 as well restores the legacy importer, whose build-only check misses same-build changes.

### Baseline comparison

On release `20261217T111834Z`, build 3857798, all 125,434 normalized records across 19 tables matched the legacy ZIP by key and value. A disposable PostgreSQL database received each full import with identical synthetic station-name responses. All 22 comparisons matched across the 16 reference tables, blueprint trees and flat materials, the three Atlas payloads and sorted tracked market type IDs. Comparisons excluded timestamps and asset version strings. The second run registered no duplicate market rows. Both paths produced 54,147 types, 27,386 Dogma records, 8,089 systems, 5,164 trees and 64,562 flat materials.

PR 3 repeated `pnpm test:ccp-hashes` against a local clone before and after rollback. All 22 outputs matched. The predecessor had simulated earlier metadata with the same build's inputs. Database tests also switch distinct fixture data while a reader holds its previous snapshot. On staging verify the runtime role, temporary storage, execution time within 300 seconds, reader latency, cache propagation and rollback against genuinely different releases.

Follow [the PR 1 replay guide](ccp-regression.md) on the same build. Hosted execution time and production lock behaviour require separate staging checks.
