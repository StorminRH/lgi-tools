# Wave 3: src/lib primitives: collections, math, async, errors, browser

[All waves](README.md#roadmap) · [Merged PR #660](https://github.com/StorminRH/lgi-tools/pull/660) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-03-src-lib-primitives-collections-math-async.md)

<a id="p105"></a>

## P105: Add src/lib/math.ts (clamp with min-wins, clamp01, clampPct, roundTo, roundIsk) and delete the private copies

- **Status:** [x] done
- **Depends on:** —

<a id="p096"></a>

## P096: Export roundIsk from lib/format/isk and drop the three private copies and the inline pair

- **Status:** [x] done by P105 (6871c6f9) under the P105/P096 conflict resolution
- **Depends on:** [P105](#p105)

<a id="p101"></a>

## P101: Add groupBy and getOrInsertComputed to src/lib/array.ts and replace the hand-rolled bucket and get-or-create loops

- **Status:** [x] done
- **Depends on:** —

<a id="p102"></a>

## P102: Promote eligibleIdsKey to sortedUniqueIds / idsKey / parseIdsKey in src/lib/array.ts and delete the local copies

- **Status:** [x] done
- **Depends on:** —

<a id="p112"></a>

## P112: Add sameItems and sameFields shallow-equality helpers to src/lib

- **Status:** [x] done
- **Depends on:** —

<a id="p100"></a>

## P100: Add mapConcurrent to src/lib/fan-out.ts and replace six hand-rolled worker pools

- **Status:** [x] done
- **Depends on:** —

<a id="p104"></a>

## P104: Use the existing mapByIdDroppingNulls at the five hand-rolled id fan-outs instead of adding mapById

- **Status:** [x] done
- **Depends on:** —

<a id="p137"></a>

## P137: Add src/lib/graph.ts (Neighbours, breadthFirst, pathTo) and route trade-hubs, pilot-path and chain-collapse through it; leave halo's budgeted per-exit expansion as is

- **Status:** [x] done
- **Depends on:** —

<a id="p151"></a>

## P151: Add errorMessage(unknown) to src/lib/failure.ts and route the four copies plus errorCode's fallback through it

- **Status:** [x] done
- **Depends on:** —

<a id="p249"></a>

## P249: Move FailureResult next to AppFailure in lib/failure and use it for the pass/fail guard unions

- **Status:** [x] done
- **Depends on:** —

<a id="p145"></a>

## P145: Promote hasTimeoutAbort to a chain-aware isTimeoutError in lib and use it in every timeout classifier

- **Status:** [x] done
- **Depends on:** —

<a id="p140"></a>

## P140: Move readWithRetries and a shared sleep into src/lib/retry.ts, let withColdStartRetry absorb warmNeon, and share the planner build-location read

- **Status:** [x] done
- **Depends on:** [P145](#p145)

<a id="p126"></a>

## P126: Time dependencies through one performance.now helper and stop ESI double-counting Redis

- **Status:** [x] done
- **Depends on:** —

<a id="p130"></a>

## P130: Retire transport/cron swallow and route log-and-continue side effects through lib bestEffort

- **Status:** [x] done
- **Depends on:** —

<a id="p173"></a>

## P173: Route every ops alert through one private sendOpsAlert in lib/alerts that rejects non-2xx webhooks

- **Status:** [x] done
- **Depends on:** [P130](#p130)

<a id="p128"></a>

## P128: Add one sentence-case identifier humaniser in lib/format and use it for label fallbacks

- **Status:** [x] done
- **Depends on:** —

<a id="p129"></a>

## P129: Patch search params through one lib helper, and build the post-create link with atlasMapHref

- **Status:** [x] done
- **Depends on:** —

<a id="p047"></a>

## P047: Add a shared useNow clock hook in src/lib for the four interval tickers

- **Status:** [x] done
- **Depends on:** —

<a id="p226"></a>

## P226: Extract safe web-storage helpers and a stored MRU list into src/lib/web-storage.ts (fixes the unguarded setItem in search recents)

- **Status:** [x] done
- **Depends on:** —

<a id="p115"></a>

## P115: Extract the BroadcastChannel peer-link lifecycle into src/lib/peer-channel.ts

- **Status:** [x] done
- **Depends on:** —

<a id="p066"></a>

## P066: Extract postBeacon (sendBeacon with keepalive-fetch fallback) into src/transport

- **Status:** [x] done
- **Depends on:** —
