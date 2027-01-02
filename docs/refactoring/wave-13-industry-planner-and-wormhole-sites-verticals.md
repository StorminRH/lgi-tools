# Wave 13: Industry planner and wormhole-sites verticals

[All waves](README.md#roadmap) · [Merged PR #681](https://github.com/StorminRH/lgi-tools/pull/681) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-13-industry-planner-and-wormhole-sites-verticals.md)

<a id="p301"></a>

## P301: Fold te-overrides, node-frame-state and override-map into one efficiency module and share the ME/TE factor

- **Status:** [x] done
- **Depends on:** —

<a id="p025"></a>

## P025: Have MeField/TeField read useBuildPlan themselves, own their boxed icon row, and share one blueprint meta line

- **Status:** [x] done
- **Depends on:** [P301](#p301)

<a id="p026"></a>

## P026: Share the cockpit's ledger column head and item name stack inside industry-planner

- **Status:** [x] done
- **Depends on:** —

<a id="p168"></a>

## P168: Build StructureFactors in one place from a per-job bonus function, with bestOf in structure-bonus

- **Status:** [x] done
- **Depends on:** [P098](wave-04-formatting-dates-and-names-have-one-home.md#p098)

<a id="p070"></a>

## P070: Seed blueprint adjusted prices once per planner, read system cost indices through costIndicesEndpoint, and retire the build-location endpoint

- **Status:** [x] done
- **Depends on:** [P168](#p168), [P185](wave-01-quick-wins-delete-dead-code-fix-small.md#p185), [P098](wave-04-formatting-dates-and-names-have-one-home.md#p098)

<a id="p291"></a>

## P291: Resolve the batch ledger and marginal demand once per assemblePricing call

- **Status:** [x] done
- **Depends on:** [P304](wave-01-quick-wins-delete-dead-code-fix-small.md#p304), [P076](wave-12-market-data-search-and-client-data-reads.md#p076)

<a id="p325"></a>

## P325: Share one pricedTypeIds(structure) between server pricing and the client refresh set

- **Status:** [x] done
- **Depends on:** [P304](wave-01-quick-wins-delete-dead-code-fix-small.md#p304)

<a id="p326"></a>

## P326: Trim planner-shell glue: one PromiseSeeder, inline TierRow, CockpitKpis owns its margin mode, ownedTe from mapOwnedBlueprints, shared CostBasis and SystemRef

- **Status:** [x] done
- **Depends on:** [P260](wave-06-config-env-ids-and-shared-domain-vocabularies.md#p260), [P025](#p025), [P301](#p301)

<a id="p120"></a>

## P120: Give wormhole-sites one site-class range, class rank, class pill and site-type order

- **Status:** [x] done
- **Depends on:** [P042](wave-01-quick-wins-delete-dead-code-fix-small.md#p042)

<a id="p121"></a>

## P121: Centralise wormhole site-type predicates and display order; route class-range logic through siteClassSet

- **Status:** [x] done
- **Depends on:** [P120](#p120)

<a id="p227"></a>

## P227: Share one site-detail assembly in wormhole-sites/queries.ts, route class matching through siteClassSet, and drop listSiteDetails' unused filters

- **Status:** [x] done
- **Depends on:** [P121](#p121)

<a id="p169"></a>

## P169: Give wormhole-sites one EWAR module (waveEwar, siteEwarTotals, activeEwarKeys) and drop summariseWave's dead ew* totals

- **Status:** [x] done
- **Depends on:** —

<a id="p071"></a>

## P071: Make resourceValueEligible a type guard in live-isk.ts and share the live-price lookup type between the site and scanner contexts

- **Status:** [x] done
- **Depends on:** [P084](wave-04-formatting-dates-and-names-have-one-home.md#p084)

<a id="p072"></a>

## P072: Delete the module-global site-name index and make GlobalSearch the only writer of the site search index

- **Status:** [x] done
- **Depends on:** [P071](#p071)
