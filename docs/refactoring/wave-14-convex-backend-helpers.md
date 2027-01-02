# Wave 14: Convex backend helpers

[All waves](README.md#roadmap) · [Merged PR #682](https://github.com/StorminRH/lgi-tools/pull/682) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-14-convex-backend-helpers.md)

<a id="p195"></a>

## P195: Route every capped indexed read through takeIndexedOrThrow

- **Status:** [x] done
- **Depends on:** —

<a id="p196"></a>

## P196: Add deleteIndexedBatch to convex/lib/indexedQuery and rebuild Convex batch purges on it

- **Status:** [x] done
- **Depends on:** —

<a id="p198"></a>

## P198: Generalize uniqueByUserCharacter to all four single-row location tables and route the inline lookups and cache deletes through it

- **Status:** [x] done
- **Depends on:** —

<a id="p199"></a>

## P199: Move readTrackedPilotSystemIds into convex/lib and share one per-map tracked-pilot memo

- **Status:** [x] done
- **Depends on:** [P198](#p198)

<a id="p200"></a>

## P200: Move the per-(map, user) tracking cap into lib/mapTrackingCapacity and read caller tracking through one bounded helper

- **Status:** [x] done
- **Depends on:** —

<a id="p201"></a>

## P201: Pass the authorized MapPrincipal into eventActor and share gatedAuthoringEdit across the four authoring entry points

- **Status:** [x] done
- **Depends on:** [P200](#p200), [P199](#p199)

<a id="p202"></a>

## P202: Add findLiveSystem and move requireLiveSystem (with a caller-supplied error) into convex/lib/mapSystemLookup

- **Status:** [x] done
- **Depends on:** —

<a id="p203"></a>

## P203: Give the jump stamp and the projection watermark named finders, with a forward-only stamp upsert

- **Status:** [x] done
- **Depends on:** —

<a id="p204"></a>

## P204: Move clampPageSize and deniedPage into convex/lib with an explicit max, and drop mapScan's private copies

- **Status:** [x] done
- **Depends on:** —

<a id="p205"></a>

## P205: Fold the location-sync lifecycle steps into locationSchedule and subjects helpers

- **Status:** [x] done
- **Depends on:** —

<a id="p289"></a>

## P289: Route tombstone incident reads through readTouchingConnections, parallelize independent bounded reads, and let static claims take an id

- **Status:** [x] done
- **Depends on:** —

<a id="p206"></a>

## P206: Share the stamp-patch-claim tail of door-type writes and drop the redundant re-reads

- **Status:** [x] done
- **Depends on:** [P289](#p289)

<a id="p207"></a>

## P207: Route scan stub removal through retainRemovedConnection and share the removed-connection purgeAfter re-stamp

- **Status:** [x] done
- **Depends on:** —

<a id="p215"></a>

## P215: Prune map tracking with one by_map read per claim-set apply instead of one query per claimant

- **Status:** [x] done
- **Depends on:** [P196](#p196), [P200](#p200)

<a id="p311"></a>

## P311: Drop decideCollapse's pilotsPresent and decide pilot retention once in mapAuthoringCollapse

- **Status:** [x] done
- **Depends on:** —

<a id="p208"></a>

## P208: Share each Convex door's request shape with its Next caller, per data area

- **Status:** [x] done
- **Depends on:** —
