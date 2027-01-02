# Wave 5: Persistence primitives and data-layer SQL

[All waves](README.md#roadmap) · [Merged PR #663](https://github.com/StorminRH/lgi-tools/pull/663) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-05-persistence-primitives-and-data-layer-sql.md)

<a id="p230"></a>

## P230: Share one typed excluded(column) helper for Drizzle upserts and delete the five private copies

- **Status:** [x] done
- **Depends on:** —

<a id="p223"></a>

## P223: Move mapAuthorizationRows to src/lib as executeRows and use it at every inline Array.isArray(result) normalization

- **Status:** [x] done
- **Depends on:** —

<a id="p220"></a>

## P220: Add a memoized directDatabase() to src/db and route every interactive-transaction site and cron context through it

- **Status:** [x] done
- **Depends on:** —

<a id="p237"></a>

## P237: Register every session advisory-lock key as a plain number in src/db/advisory-lock.ts

- **Status:** [x] done
- **Depends on:** [P220](#p220), [P296](wave-01-quick-wins-delete-dead-code-fix-small.md#p296)

<a id="p242"></a>

## P242: Export lockUserRows(tx, ids) from src/db/locked-user.ts and build every user-row lock on it

- **Status:** [x] done
- **Depends on:** [P220](#p220)

<a id="p228"></a>

## P228: Add ownerKeyWhere beside ownerSyncStateColumns and return sync-state rows directly

- **Status:** [x] done
- **Depends on:** —

<a id="p327"></a>

## P327: Return selected rows directly from feature sync-state readers and sort corp job syncs in SQL

- **Status:** [x] done
- **Depends on:** [P228](#p228)

<a id="p103"></a>

## P103: Seed placeholder prices through one chunked function, route the hand-rolled batch loops through lib chunk, and build eve-data streamInsert on sde-io primitives

- **Status:** [x] done
- **Depends on:** —

<a id="p172"></a>

## P172: Make data/eve-data stream JSONL and batch inserts through sde-io, and route chunk loops and the upsert excluded() helper through src/lib

- **Status:** [x] done
- **Depends on:** [P103](#p103), [P230](#p230)

<a id="p264"></a>

## P264: Give data/eve-data/coerce.ts asRecord, mapRecords and dogmaAttributePairs, and route every SDE parser through them

- **Status:** [x] done
- **Depends on:** [P172](#p172)

<a id="p233"></a>

## P233: Type the eve-data jsonb columns with $type<T>() and validate blueprint activities once at ingest

- **Status:** [x] done
- **Depends on:** [P264](#p264)

<a id="p293"></a>

## P293: Read tree-resolver inputs once per resolveAllTrees and derive the hash, indexes and blueprint ids from them

- **Status:** [x] done
- **Depends on:** [P233](#p233), [P172](#p172)

<a id="p235"></a>

## P235: Move the repeated usage_logs fragments (day, outcome, summedInt, referrer predicates, refreshed-price-cron filter) into telemetry/sql.ts and drop getFallbackRate's redundant totals query

- **Status:** [x] done
- **Depends on:** —

<a id="p236"></a>

## P236: Derive ESI refresh status sets from one constant module and claim due jobs in one UPDATE

- **Status:** [x] done
- **Depends on:** —

<a id="p232"></a>

## P232: Give map lifecycle predicates and the active-admin selection one home, and write archive/restore SETs from the lifecycle contract

- **Status:** [x] done
- **Depends on:** [P223](#p223)

<a id="p225"></a>

## P225: Derive the authorization-failure cutoff and the delayed check from authorization-policy instead of recomputing them at each site

- **Status:** [x] done
- **Depends on:** [P223](#p223)
