# Wave 12: Market data, search and client data reads

[All waves](README.md#roadmap) · [Merged PR #680](https://github.com/StorminRH/lgi-tools/pull/680) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-12-market-data-search-and-client-data-reads.md)

<a id="p181"></a>

## P181: Run independent reads concurrently in getLivePrices, getLiveHistory and getAvailableCorpStructuresForUser; keep the price write-behind

- **Status:** [x] done
- **Depends on:** —

<a id="p052"></a>

## P052: Replace the latest-value refs in both refresh-on-view hooks with useEffectEvent, and drop the history hook's unused return state

- **Status:** [x] done
- **Depends on:** —

<a id="p077"></a>

## P077: Use useEffectEvent in the on-view refresh hooks, drop the history hook's dead state, and share notifyWriteBehind through lib

- **Status:** [x] done
- **Depends on:** [P052](#p052)

<a id="p332"></a>

## P332: Share the market write-behind runner and the Forge region id, and overlap the independent on-view reads

- **Status:** [x] done
- **Depends on:** [P247](wave-06-config-env-ids-and-shared-domain-vocabularies.md#p247), [P077](#p077)

<a id="p295"></a>

## P295: Batch the Fuzzwork fallback in the on-view price refresh instead of one request per type

- **Status:** [x] done
- **Depends on:** [P335](wave-01-quick-wins-delete-dead-code-fix-small.md#p335), [P332](#p332)

<a id="p076"></a>

## P076: Name the plain price-figure type in data/market-prices and build RefreshedPrice, PriceLite and the planner rows from it

- **Status:** [x] done
- **Depends on:** [P304](wave-01-quick-wins-delete-dead-code-fix-small.md#p304)

<a id="p075"></a>

## P075: Put both name clients and both hooks in data/eve-data, with one normalize and an explicit label

- **Status:** [x] done
- **Depends on:** —

<a id="p063"></a>

## P063: Add a store-backed client resource (memoise until rejected, one shared retry, store-published value) and one apiFetch failure label; rebuild the five singleton index/asset loaders and their hooks on it

- **Status:** [x] done
- **Depends on:** [P010](wave-08-charts-images-and-board-workspace-adoption.md#p010), [P075](#p075)

<a id="p065"></a>

## P065: Rebuild useSlotsLive on useLiveDataset with skill-eligible coldness, promote readWithRetries and the latest-wins read to src/lib, and add useRememberedResource for the three remembered per-identity reads

- **Status:** [x] done
- **Depends on:** [P140](wave-03-src-lib-primitives-collections-math-async.md#p140), [P068](wave-09-auth-routes-and-the-mutation-transport-pipeline.md#p068), [P154](wave-01-quick-wins-delete-dead-code-fix-small.md#p154)

<a id="p328"></a>

## P328: Make lazy search sources load only their search function

- **Status:** [x] done
- **Depends on:** —

<a id="p069"></a>

## P069: Send every search source through rankFuzzyResults (with a tie-break), declare lazy-source metadata once, and share the all-words name match

- **Status:** [x] done
- **Depends on:** [P328](#p328)

<a id="p276"></a>

## P276: Replace the page-settings and search side-effect registries with static arrays passed explicitly

- **Status:** [x] done
- **Depends on:** [P123](wave-07-ui-kit-primitives-src-components-ui.md#p123), [P328](#p328), [P069](#p069)

<a id="p048"></a>

## P048: Route GlobalSearch and CharacterSearchControl through the platform/search debounced search hook

- **Status:** [x] done
- **Depends on:** [P039](wave-07-ui-kit-primitives-src-components-ui.md#p039)

<a id="p054"></a>

## P054: Share the server-seeded draft and map-access write steps between the map access editors, and drop the characterSearch slot

- **Status:** [x] done
- **Depends on:** [P056](wave-07-ui-kit-primitives-src-components-ui.md#p056), [P048](#p048)

<a id="p270"></a>

## P270: Extract useAuthorityScopedMapDialogs and an EditingMapAccessDialog host for MapSwitcher and MapCatalogue

- **Status:** [x] done
- **Depends on:** [P054](#p054)
