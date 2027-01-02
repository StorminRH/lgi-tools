# Wave 10: Server pipelines, purge, telemetry and the admin console

[All waves](README.md#roadmap) · [Merged PR #677](https://github.com/StorminRH/lgi-tools/pull/677) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-10-server-pipelines-purge-telemetry-and-the-admin.md)

<a id="p162"></a>

## P162: Share the price-source degradation predicate, payload projection and type

- **Status:** [x] done
- **Depends on:** [P173](wave-03-src-lib-primitives-collections-math-async.md#p173)

<a id="p164"></a>

## P164: Make map-access projections reject stale outcomes by default and share the delivery budget constants

- **Status:** [x] done
- **Depends on:** —

<a id="p322"></a>

## P322: Drop the constant projectionPending, the outer teardown currency checks, and the affiliation/transfer pass-through wrappers

- **Status:** [x] done
- **Depends on:** [P164](#p164)

<a id="p165"></a>

## P165: Share one sequential deadline runner for the housekeeping retry loops

- **Status:** [x] done
- **Depends on:** [P164](#p164)

<a id="p166"></a>

## P166: Route every owned-map chain purge through one composition helper

- **Status:** [x] done
- **Depends on:** —

<a id="p240"></a>

## P240: Generate the single-table purge contributors from one table list in src/platform/purge

- **Status:** [x] done
- **Depends on:** —

<a id="p321"></a>

## P321: Remove valuation from the board NameBook: netWorthSnapshot takes the ValuationBook and NameIdRequest drops valuationTypeIds

- **Status:** [x] done
- **Depends on:** —

<a id="p174"></a>

## P174: Give src/scripts one bootstrap: a load-env side-effect import, createScriptClient, client-optional runScript and publicTableExists

- **Status:** [x] done
- **Depends on:** —

<a id="p316"></a>

## P316: Move admin period math into app/(site)/admin, absorb lastNDaysRange, and align parseRange with its client twin

- **Status:** [x] done
- **Depends on:** [P107](wave-04-formatting-dates-and-names-have-one-home.md#p107)

<a id="p282"></a>

## P282: Share the range-key day count and keep admin reads from waiting on the GSC report date

- **Status:** [x] done
- **Depends on:** [P316](#p316)

<a id="p281"></a>

## P281: Cache degradation and search-total reads per request with one range-keyed helper, and drop dead ESI cost reads

- **Status:** [x] already done (see commit)
- **Depends on:** —

<a id="p158"></a>

## P158: Share the admin cron, SLI and activity loaders between the overview, health and traffic cards

- **Status:** [x] done
- **Depends on:** —

<a id="p299"></a>

## P299: Build the ESI budget card on deriveBudgetStatus, drop the dead cost-lens inputs, and share admin job-count and age helpers

- **Status:** [x] done
- **Depends on:** [P281](#p281), [P091](wave-04-formatting-dates-and-names-have-one-home.md#p091), [P085](wave-04-formatting-dates-and-names-have-one-home.md#p085), [P088](wave-04-formatting-dates-and-names-have-one-home.md#p088)

<a id="p314"></a>

## P314: Trim admin and corporations view models to rendered fields and show search truncation in the results body

- **Status:** [x] done
- **Depends on:** —

<a id="p315"></a>

## P315: Derive admin hrefs, titles and range controls from admin-sections instead of literals

- **Status:** [x] done
- **Depends on:** [P316](#p316)

<a id="p159"></a>

## P159: Route every usage-telemetry write through one after()-scheduled emitter, sharing the scheduler with domain events

- **Status:** [x] done
- **Depends on:** [P130](wave-03-src-lib-primitives-collections-math-async.md#p130), [P141](wave-09-auth-routes-and-the-mutation-transport-pipeline.md#p141)
