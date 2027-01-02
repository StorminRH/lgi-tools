# Wave 1: Quick wins: delete dead code, fix small correctness and perf bugs

[All waves](README.md#roadmap) · [Merged PR #652](https://github.com/StorminRH/lgi-tools/pull/652) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-01-quick-wins-delete-dead-code-fix-small.md)

<a id="p296"></a>

## P296: Retire the per-deploy auth backfill: it re-creates users and accounts for deleted characters

- **Status:** [x] done
- **Depends on:** —

<a id="p303"></a>

## P303: Delete the dead Convex character-enumeration client and its internal route

- **Status:** [x] done
- **Depends on:** —

<a id="p304"></a>

## P304: Delete the test-only price-confidence aggregation code

- **Status:** [x] done
- **Depends on:** —

<a id="p324"></a>

## P324: Retire the completed mapHallwayBackfill migration

- **Status:** [x] done
- **Depends on:** —

<a id="p335"></a>

## P335: Delete the dead refreshPricesOnDemand and drop the cache tags nothing invalidates

- **Status:** [x] done
- **Depends on:** —

<a id="p042"></a>

## P042: Move wormhole-site domain constants out of the Drizzle schema so client bundles stop pulling in pg-core

- **Status:** [x] done
- **Depends on:** —

<a id="p277"></a>

## P277: Delete the dead motion-variable write on the map shell; ChainSurface's scope is the only writer

- **Status:** [x] done
- **Depends on:** —

<a id="p312"></a>

## P312: Delete test-only signature-model exports and move signatureIdentityKey next to SignatureWindowRow

- **Status:** [x] done
- **Depends on:** —

<a id="p313"></a>

## P313: Use atlasMapHref in handoffCreatedMap

- **Status:** [x] done
- **Depends on:** —

<a id="p234"></a>

## P234: Fold getAdjustedPrices and getAveragePrices into one column-parameterized reader

- **Status:** [x] done
- **Depends on:** —

<a id="p278"></a>

## P278: Name the settle spring once in motion-contract (SETTLE_SPRING) instead of three springFamily(0) calls

- **Status:** [x] done
- **Depends on:** —

<a id="p113"></a>

## P113: Reuse tween-model's pruneBy for motion-host-model's pruneToLive

- **Status:** [x] done
- **Depends on:** —

<a id="p114"></a>

## P114: Share one djb2 string hash between wormhole seeding and fog brush rotation

- **Status:** [x] done
- **Depends on:** —

<a id="p290"></a>

## P290: Count active sessions with count() and read the two pending-deletion queues concurrently

- **Status:** [x] done
- **Depends on:** —

<a id="p135"></a>

## P135: Route isGscConfigured through readEnv instead of a process.env parameter

- **Status:** [x] done
- **Depends on:** —

<a id="p136"></a>

## P136: Derive problem-type URIs, the outbound UA contact and same-origin's fallback from PRODUCTION_SITE_URL

- **Status:** [x] done
- **Depends on:** —

<a id="p268"></a>

## P268: Resolve the Better Auth secret once with empty-string fallback (readAuthSecret in lib/env)

- **Status:** [x] done
- **Depends on:** —

<a id="p185"></a>

## P185: Tag the wormhole-site detail caches with the SDE tag and rename it SDE_CACHE_TAG (no sdeCache helper)

- **Status:** [x] done
- **Depends on:** —

<a id="p079"></a>

## P079: Rebuild useClientCommitted on createClientStore

- **Status:** [x] done
- **Depends on:** —

<a id="p061"></a>

## P061: Read the user in PreferencesProvider from ReadIdentity, not a second useSession

- **Status:** [x] done
- **Depends on:** —

<a id="p279"></a>

## P279: Make useChainFocusMenus depend on the stable menu callbacks so React Flow's memo chain holds

- **Status:** [x] done
- **Depends on:** —

<a id="p080"></a>

## P080: Read the board in the industry workspace only when a member sheet is open

- **Status:** [x] done
- **Depends on:** —

<a id="p155"></a>

## P155: Render LoadFailed with useLiveDataset's retry in LiveBoard and delete BOARD_LOAD_FAILED

- **Status:** [x] done
- **Depends on:** —

<a id="p097"></a>

## P097: Render slot pools with one poolFigure encoding in the industry workspace

- **Status:** [x] done
- **Depends on:** —

<a id="p171"></a>

## P171: Count board used slots with countUsedSlots instead of a local filter

- **Status:** [x] done
- **Depends on:** —

<a id="p330"></a>

## P330: Retire the stale tracking codemod, tokenize its three leftovers, and fix the IPv6 loopback checks in scripts/

- **Status:** [x] done
- **Depends on:** —

<a id="p197"></a>

## P197: Collapse the three purge drain loops in httpMapAccess into one private helper

- **Status:** [x] done
- **Depends on:** —

<a id="p323"></a>

## P323: Delete the always-true locationChanged guard and fold the repeated no-location, jump-evidence and scan-routing literals

- **Status:** [x] done
- **Depends on:** —

<a id="p154"></a>

## P154: Remove dead try/catch and .catch wrappers around apiFetch and convert the impossible-rejection test mocks to network outcomes

- **Status:** [x] done
- **Depends on:** —

<a id="p142"></a>

## P142: Use rateLimitPreflight in account/active-character and sync-leave instead of inline copies

- **Status:** [x] done
- **Depends on:** —

<a id="p287"></a>

## P287: Reuse Better Auth's get-session result for the background authorization check

- **Status:** [x] done
- **Depends on:** —

<a id="p059"></a>

## P059: Move AFK state into TrackingHeartbeat and narrow MapPresenceContext to the presence map

- **Status:** [x] done
- **Depends on:** —
