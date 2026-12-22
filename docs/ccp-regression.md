# CCP migration regression baseline

PR 1 of #735 uses the runtime from `development` at `1bc7d7d2`. The installed SDE build was 3857798. The ESI compatibility date was 2025-08-26.

## Repeat on each branch

Use an isolated [local stack](../.claude/cloud/GUIDE.md) with migrated PostgreSQL, seeded Sites, complete SDE and industry data, anonymous Convex with local auth configured, and Next dev on localhost port 3000. Keep the same database snapshot, machine, fonts and browser across both runs. If the SDE has changed, first run the PR 1 code on that same build and record the difference separately. Do not change the application's automatic SDE update policy to pin a test build.

```sh
pnpm test:ccp-baseline
BASELINE_CHROMIUM=/usr/bin/chromium pnpm test:e2e -c e2e/migration.config.ts
cat test-results/migration/*/navigation.json
```

The browser run uses Playwright 1.66, Debian 13 Chromium 156.0.8078.79, 1440 × 960, en-US, UTC and reduced motion. Use the same Chromium executable for pixel comparisons. The wrapper runs `pnpm e2e:seed` first, replacing **only the reserved E2E Pilot** and clearing its local sessions, maps and tracking. Leave remote URL, custom storage and skip-seed overrides unset. The suite checks the session before each test and creates a private map. Run it serially, outside other tests using that pilot.

Capture the Next dev server log during repeat pilot navigation. A passing Industry scenario can still log a request API error during rendering. See [#743](https://github.com/StorminRH/lgi-tools/issues/743) for the observed `connection()` call inside `after()` and reproduction steps.

Do not publish auth storage, traces, raw session responses or environment files. The [seven reference images](../e2e/migration-snapshots) exclude remote artwork, dev tools and grain. The planner crop excludes live market prices. The dashboard compares the wealth chart visually and verifies the industry figures as text. Compare without an update flag. Review actual and diff PNGs under `test-results/migration` before accepting any change. A skipped database test leaves the comparison incomplete.

## Where to review expectations

- [Browser scenarios](../e2e/migration.baseline.ts) cover guest and pilot sessions, dashboard, jobs, blueprint search, Atlas, Sites and status.
- [Skill and queue refresh timeline](../src/composition/sync/skills-esi-roundtrip.db.test.ts) and [location tracking](../convex/characterLocationSync.test.ts) exercise upstream requests and scheduling.
- [Sites calculations](../src/app/api/sites/%5Bid%5D/site-workflow.db.test.ts), [market ingestion](../src/data/market-prices/ingest.test.ts), [history](../src/data/market-history/refresh-on-view.test.ts) and [valuation](../src/features/net-worth/valuation.test.ts) define the expected figures.

## Recording a comparison

`/sites/51` is compiled before timing. Each tab navigates once in a shared browser context, with request interception off. Ready includes load, a visible NPC row and the hydrated status button. Script time comes from Chromium's Performance domain. Entry counts include the document and completed same-origin resources, including cache hits. Browser timing entries can omit cached body sizes. These development measurements are sensitive to machine load and background requests. Recheck surprising deltas on both revisions before drawing conclusions.

Record the branch, build, pass counts, visual differences, timings and limitations on #735. Live CCP login, personal ESI data, hosted caches and deployed Convex still need staging verification. The baseline adds no runtime code, tables or monitoring. Reverting the test commit removes it. Reseeding clears the disposable pilot's map.

## Publication replay

Use a separate disposable database for the [publication and rollback drill](sde-http.md#rollback-and-cache-recovery). Compare the stored build, installed release, original import timestamp, price rows, Atlas versions and hashes before and after rollback. Run `pnpm exec vitest run sde-publication.db sde-refresh.db sde-invalidation.db sde-validation.db` to exercise interruption, reader isolation, held updates and cache recovery. The database comparison below expects the same inputs on both branches.

For PR 4 run `pnpm exec vitest run sde-operations sde-admin sde-failure sde-refresh.db src/app/api/cron/refresh-sde src/app/api/admin/sde src/app/api/cron/registry.test.ts src/app/api/cron/daily-batch src/data/market-prices/queries.db.test.ts`. These tests control the UTC clock and exercise missing runs, delayed recovery, lock contention and the daily pricing dependency. On a disposable clone, verify an ordinary pilot cannot submit the form. With an authorized test admin, confirm a rollback at `/admin/health#sde`, retry under hold, then compare cache generations and rerun the hashes. See [scheduled recovery](sde-http.md#scheduled-recovery) for hosted timing checks.

## Prepared asset comparison

On a local build with PR 5 bootstrap or publication complete, run `pnpm check:universe-assets` to compare every hub distance with the original five graph walks. Then run `pnpm test:ccp-prepared` to compare the persisted Atlas assets, full system and blueprint search indexes, and 100 manufacturing structures with fresh calculations in one read-only snapshot. The command prints the draw seed. To repeat that selection pass the seed as the first argument. A missing or stale prepared copy fails the check. No network download or test account is needed.

Keep `pnpm test:ccp-hashes` as the cross-branch comparison. Its adjacency hash covers the original gate pairs. The separate checks cover new fields without rewriting the PR 1 baseline. In the pilot logs, check Industry planner, jobs and workspace navigation for any repeat of #743.

## ESI comparison

PR 6 moves the compatibility date and the freshness rule. See [ESI contract and freshness](esi-contract.md) for the operation comparison. The skill refresh timeline now sends `Cache-Control` with a deliberately wrong Expires, and must keep the same call times, call counts and results as PR 1. The tracking tests do the same for online and location.

## Database comparison

Run `pnpm test:ccp-hashes` on an idle, fully imported local PostgreSQL 16 database. It prints each output's row count and SHA-256 digest and exits unsuccessfully if the report differs from the reference below. For later builds, compare the printed reports from both branches on the same release. A raw CI seed lacks the blueprint outputs.

The script reads one read-only snapshot. Table digests cover sorted, fixed-size SHA-256 hashes of PostgreSQL JSONB rows, preserving duplicates and large integers. They omit tree computation times and ESI-supplied NPC station names. Atlas hashes cover the ordered payloads without asset versions. The wormhole count includes types and effects. Market IDs come from blueprints and are sorted numerically. These are stored and derived outputs. The original JSONL input count is a separate import comparison.

```text
SDE 3857798
eve_categories 48 1020bfb77fc345943329788646b86b36638c7095364465960fd697e54f07c18b
eve_groups 1634 f52c3367077a239676da77d9ce481c3b53dbce84d14b838970171253039e5515
eve_types 54147 e6448181b80e320a9d52b860598b9cd5cc611a5d58b5fe1f189f2a2fe3596793
dgm_attribute_types 2938 f3f04d4fe9c72d02a54f2782e87cc8e72f09ccf4ac96c67285c86549c4d7b2ca
type_dogma 27386 584ba5b4eec0aa115baebfed4f1963962d556810129c8f9fbff632092659a088
industry_blueprints 5164 a3a019705921c7b2edeb3bbeb224bdcfcdaded8454091a5ba0e00f5d441ef36e
industry_target_filters 18 c98ac9d00df458d097e4c4edf7fd472ae678fcee6a68598f1ecdfab104533f76
industry_modifiers 744 9a9dd6e5b761ff3fe5ed5fb3103d10fe5f818bc308bb2ee43bdec33c5ad8ae8f
industry_assembly_lines 146 ff9531f7873b55eb7de5e934a8b50be3bc9025f0ddd06ce8bf66127aadfe0ca1
industry_installation_types 102 bbebbe17f6829edca0a25dbdb8ac81ecb08710ab505e404ef3e04863290989b8
eve_regions 103 19c5d731053187351c46ec109d342c50c259908798bf10c57dfba97d2949bb16
eve_constellations 1133 a8127589325c4e375ff3f33a433585557ab54aff2df31f33c454bc855f3da15f
eve_solar_systems 8089 ef26853f85cd625c401c8d95d04fd805b372314face9dcf4c5cfb91d9a937f90
eve_station_operations 70 04b52dd75f97b7c435881e611a633f7944b5eaebdcb534bb242f43c0609a15c7
eve_npc_stations 5211 71fbc3613bd86275ee2c05adbbd752481ad981956e0f792481d5db8e9502324c
eve_system_jumps 13982 9592f2d8628127f6d31921960abcb5cbe25eb18514907cc98d57bc1291b86bb4
blueprint_trees 5164 e69020309b8b8241bd81b720ffe55265a26e6f0485555563f5148e24014e39fc
blueprint_flat_materials 64562 0ed0b7e3ff991a5208eea78a0d8fba8cc24b18459134589034b1e42e4f70ea1a
systems 8089 d517652365a257dc296edfe4423de95e927a0121a9daa83f212f354df22104d7
adjacency 5268 f9c3cb6aa9fb66b5cab8170fd1dd985e379dc811b5e192f7e5b4fe1955229536
wormholes 166 cc22330fd4f68a570e3e5847a5ed264572b377b7a1378e5eeb56581082781abf
tracked_types 5703 76ba48791f53b6fe63db6857fd00cdea6f8be7b6751c5594a86005b9a3301b27
```
