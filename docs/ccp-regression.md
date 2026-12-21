# CCP migration regression baseline

PR 1 of #735 uses the runtime from `development` at `1bc7d7d2`. The installed SDE build was 3857798, universe version 3857798+u5, with 54,147 types and 5,164 blueprint trees. The ESI compatibility date was 2025-08-26.

## Repeat on each branch

Use an isolated [local stack](../.claude/cloud/GUIDE.md) with migrated PostgreSQL, seeded Sites, complete SDE and industry data, anonymous Convex with local auth configured, and Next dev on localhost port 3000. Keep the same database snapshot, machine, fonts and browser across both runs. If the SDE has changed, first run the PR 1 code on that same build and record the difference separately. Do not change the application's automatic SDE update policy to pin a test build.

```sh
pnpm exec vitest run src/platform/esi/ src/data/esi-store/ src/data/eve-data/ src/data/eve-status/ src/data/location-tracking/ \
  src/data/market-prices/ src/data/market-history/ \
  src/composition/board/ src/composition/sync/ src/composition/corp-viewer.test.ts \
  src/features/net-worth/ src/features/owned-blueprints/ src/features/owned-assets/ src/features/owned-structures/ \
  src/features/skill-queue/ src/features/industry-jobs/ src/features/industry-planner/build-pricing.test.ts src/components/composition/server-status-presentation.test.ts \
  src/app/api/sites/ convex/characterLocationSync convex/engine.test.ts
BASELINE_CHROMIUM=/usr/bin/chromium pnpm test:e2e -c e2e/migration.config.ts
cat test-results/migration/*/navigation.json
```

The browser run uses Playwright 1.66, Debian 13 Chromium 156.0.8078.79, 1440 × 960, en-US, UTC and reduced motion. Use the same Chromium executable for pixel comparisons. The wrapper runs `pnpm e2e:seed` first, replacing **only the reserved E2E Pilot** and clearing its local sessions, maps and tracking. Leave remote URL, custom storage and skip-seed overrides unset. The suite checks the session before each test and creates a private map. Run it serially, outside other tests using that pilot.

Do not publish auth storage, traces, raw session responses or environment files. The [seven reference images](../e2e/migration-snapshots) exclude remote artwork, dev tools and grain. The planner crop excludes live market prices. The dashboard compares the wealth chart visually and verifies the industry figures as text (4 active, 2 ready, 6 of 20 slots). Compare without an update flag. Review actual and diff PNGs under `test-results/migration` before accepting any change. A skipped database test leaves the comparison incomplete.

## What to compare

| Area | Reference behaviour |
| --- | --- |
| Authentication and dashboard | A guest gets an empty board. The signed-in pilot has no CCP tokens and needs reconnect. The separate demo board at 2026-09-27 12:00 UTC shows 7.75B, Kessa's queued skill and Tama, and Ilyana's restricted wallet. A held response shows loading, a 503 offers retry and retry restores the overview. |
| Character skills | [Round trip](../src/composition/sync/skills-esi-roundtrip.db.test.ts) runs the ESI client with fixture responses, drains the scheduled refresh, then reads the Postgres row and the next view. See the timeline below. |
| Inventory, industry and search | Empty assets and blueprints return `refreshing: false`. Personal jobs offer reconnect and corporation jobs need access. Check the empty structures dialog and search Rifter → blueprint 691, manufacturing, one per run. The ownership, sync, role and pricing suites exercise populated rows, refusals and stale refreshes. |
| Markets and wealth | Market prices use the Jita book. The two-page fixture yields buy 50 and sell 200 across pages, ignoring an invalid untracked order. Missing or malformed X-Pages uses page one. Warm history makes zero upstream calls. Stale history refreshes and writes behind. The board reads recorded worth and the nightly job values stored prices. |
| Atlas, tracking and status | Create a private map and open the canvas on local Convex. Check a non-cacheable manifest, immutable assets with the same version, Jita → Perimeter, B274 target class 7 and the installed build in the status panel. Convex tests use one inputs query and one finish mutation per sync run. The 60-second offline fixture makes zero location or ship calls, resumes after expiry and retains the previous document on 304. |
| Sites | The [isolated API fixture](../src/app/api/sites/%5Bid%5D/site-workflow.db.test.ts) uses a synthetic reaction, C320 at 38,240 ISK × 24,000 units and stored Sleeper and missile attributes. Expect 917,760,000 ISK and four Sentinels totalling 1,859 DPS, 22,982 alpha and 590,857 EHP. Check those combat totals again against the installed data at `/sites/51`. |

### Skills and queue timeline

The clock starts at 2026-06-01 14:00 UTC. Six reads schedule three background callbacks, each with one synthetic token lookup. The single-flight tests separately verify that concurrent reads share work for the same user and remain independent across users.

| Elapsed | View | Upstream calls after the read |
| --- | --- | --- |
| 0 ms | Empty, refreshing | Skills and queue both return 200 |
| 14,999 ms | Level 3 | None |
| 15,000 ms | Level 3, refreshing | Queue only, If-None-Match `"queue"`, 304 extends expiry to 90 s |
| 44,999 ms | Level 3 | None |
| 45,000 ms | Level 3, refreshing | Skills only, If-None-Match `"skills-1"`, 200 with level 4 |
| 45,001 ms | Level 4, queue preserved | None |

## Browser sample

The local baseline passed 1,246 focused tests in 160 files and eight browser scenarios, including a fresh-seed comparison against all seven reference images. This is one measured pair from the comparison run.

| Browser cache | TTFB | First contentful paint | DOMContentLoaded | Ready | Entries | Transferred | Decoded | Script |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold | 286 ms | 1,244 ms | 1,498 ms | 2,958 ms | 59 | 1,939,088 B | 12,438,032 B | 777 ms |
| Warm | 195 ms | 640 ms | 593 ms | 2,864 ms | 59 | 39,027 B | 12,438,860 B | 1,144 ms |

The warm visit transferred about 98% fewer bytes. The decoded payload stayed roughly the same and the ready time improved by only 94 ms. Check browser work alongside transfer size on subsequent PRs.

`/sites/51` is compiled before timing. Each tab navigates once in a shared browser context, with request interception off. Ready includes load, a visible NPC row and the hydrated status button. Script time comes from Chromium's Performance domain. Entry counts include the document and completed same-origin resources, including cache hits. Browser timing entries can omit cached body sizes. These development measurements are sensitive to machine load and background requests. Recheck surprising deltas on both revisions before drawing conclusions.

Record the branch, build, pass counts, visual differences, timings and limitations on #735. Live CCP login, personal ESI data, hosted caches and deployed Convex still need staging verification. The baseline adds no runtime code, tables or monitoring. Reverting the test commit removes it. Reseeding clears the disposable pilot's map.
