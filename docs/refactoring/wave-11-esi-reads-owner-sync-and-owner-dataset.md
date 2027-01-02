# Wave 11: ESI reads, owner-sync and owner-dataset persistence

[All waves](README.md#roadmap) · [Merged PR #678](https://github.com/StorminRH/lgi-tools/pull/678) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-11-esi-reads-owner-sync-and-owner-dataset.md)

<a id="p192"></a>

## P192: Share one nullable-int and HTTP-date header parser inside platform/esi

- **Status:** [x] done
- **Depends on:** —

<a id="p193"></a>

## P193: Share the scoped-linked-character ESI search loop and its id parse in composition/esi-character-search

- **Status:** [x] done
- **Depends on:** —

<a id="p150"></a>

## P150: Share the scoped-character ESI search loop between map character search and structure search, and align the two routes' same-origin and abort handling

- **Status:** [x] done
- **Depends on:** [P193](#p193)

<a id="p191"></a>

## P191: Add platform/esi request-init builders and use one X-Pages parser; keep each public reader's status handling local

- **Status:** [x] done
- **Depends on:** [P192](#p192), [P193](#p193)

<a id="p194"></a>

## P194: Build ESI paths shared across modules once, and tie the snapshot endpoint's writer and reader to one builder

- **Status:** [x] done
- **Depends on:** —

<a id="p190"></a>

## P190: Make platform/owner-sync the single home for owner-sync port bases and read-result types

- **Status:** [x] done
- **Depends on:** —

<a id="p345"></a>

## P345: Use EnumeratedOwner instead of three local copies, and share the owner fixture and owned-dataset port fake

- **Status:** [x] done
- **Depends on:** [P190](#p190)

<a id="p188"></a>

## P188: Define each deferred-queue dataset once with ownerSyncDataset(dataset, makePort, refresh) and one target-filtered priority picker

- **Status:** [x] done
- **Depends on:** [P190](#p190)

<a id="p189"></a>

## P189: Single-flight owner-sync token vending in vendTokenFor via a shared lib/single-flight primitive

- **Status:** [x] done
- **Depends on:** [P188](#p188)

<a id="p292"></a>

## P292: Read each character's sheet row once per direct-section phase by promoting memoizePerRun to src/lib

- **Status:** [x] done
- **Depends on:** [P188](#p188)

<a id="p297"></a>

## P297: Reuse fresh stored corp roles when the sync passes pick a corp credential

- **Status:** [x] done
- **Depends on:** [P186](wave-06-config-env-ids-and-shared-domain-vocabularies.md#p186), [P189](#p189)

<a id="p286"></a>

## P286: Read the character_skills row once per character for the board

- **Status:** [x] done
- **Depends on:** —

<a id="p178"></a>

## P178: Batch the per-character sync-state reads behind board and jobs views with inArray list readers

- **Status:** [x] done
- **Depends on:** [P327](wave-05-persistence-primitives-and-data-layer-sql.md#p327), [P286](#p286)

<a id="p336"></a>

## P336: Invalidate only in the commit owner: drop the rig-save revalidate and replace the `database === db` mode switch with tx-only writers

- **Status:** [x] done
- **Depends on:** [P220](wave-05-persistence-primitives-and-data-layer-sql.md#p220)

<a id="p239"></a>

## P239: Replace owner snapshots in one direct-client transaction that takes the sync-row lock first

- **Status:** [x] done
- **Depends on:** [P220](wave-05-persistence-primitives-and-data-layer-sql.md#p220), [P336](#p336)

<a id="p184"></a>

## P184: Expire owner-dataset cache tags immediately after sync writes (keep the snapshot's uncached reads)

- **Status:** [x] done
- **Depends on:** [P327](wave-05-persistence-primitives-and-data-layer-sql.md#p327)

<a id="p241"></a>

## P241: Expire a purged character's 'use cache' tags from runPurge through a PurgeContributor.cacheTags hook

- **Status:** [x] done
- **Depends on:** [P240](wave-10-server-pipelines-purge-telemetry-and-the-admin.md#p240), [P184](#p184)

<a id="p273"></a>

## P273: Put Upwell rig-slot helpers (UPWELL_RIG_SLOTS, rigSlotsFrom, fittedRigIds, fittingRigs) in data/eve-data/structures and return the stored row from upsertCorpStructureRigs

- **Status:** [x] done
- **Depends on:** [P336](#p336)
