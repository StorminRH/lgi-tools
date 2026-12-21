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

Do not publish auth storage, traces, raw session responses or environment files. The [seven reference images](../e2e/migration-snapshots) exclude remote artwork, dev tools and grain. The planner crop excludes live market prices. The dashboard compares the wealth chart visually and verifies the industry figures as text. Compare without an update flag. Review actual and diff PNGs under `test-results/migration` before accepting any change. A skipped database test leaves the comparison incomplete.

## Where to review expectations

- [Browser scenarios](../e2e/migration.baseline.ts) cover guest and pilot sessions, dashboard, jobs, blueprint search, Atlas, Sites and status.
- [Skill and queue refresh timeline](../src/composition/sync/skills-esi-roundtrip.db.test.ts) and [location tracking](../convex/characterLocationSync.test.ts) exercise upstream requests and scheduling.
- [Sites calculations](../src/app/api/sites/%5Bid%5D/site-workflow.db.test.ts), [market ingestion](../src/data/market-prices/ingest.test.ts), [history](../src/data/market-history/refresh-on-view.test.ts) and [valuation](../src/features/net-worth/valuation.test.ts) define the expected figures.

## Browser sample

The local baseline passed 1,246 focused tests in 160 files and eight browser scenarios, including a fresh-seed comparison against all seven reference images. This is one measured pair from the comparison run.

| Browser cache | TTFB | First contentful paint | DOMContentLoaded | Ready | Entries | Transferred | Decoded | Script |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold | 286 ms | 1,244 ms | 1,498 ms | 2,958 ms | 59 | 1,939,088 B | 12,438,032 B | 777 ms |
| Warm | 195 ms | 640 ms | 593 ms | 2,864 ms | 59 | 39,027 B | 12,438,860 B | 1,144 ms |

The warm visit transferred about 98% fewer bytes. The decoded payload stayed roughly the same and the ready time improved by only 94 ms. Check browser work alongside transfer size on subsequent PRs.

`/sites/51` is compiled before timing. Each tab navigates once in a shared browser context, with request interception off. Ready includes load, a visible NPC row and the hydrated status button. Script time comes from Chromium's Performance domain. Entry counts include the document and completed same-origin resources, including cache hits. Browser timing entries can omit cached body sizes. These development measurements are sensitive to machine load and background requests. Recheck surprising deltas on both revisions before drawing conclusions.

Record the branch, build, pass counts, visual differences, timings and limitations on #735. Live CCP login, personal ESI data, hosted caches and deployed Convex still need staging verification. The baseline adds no runtime code, tables or monitoring. Reverting the test commit removes it. Reseeding clears the disposable pilot's map.
