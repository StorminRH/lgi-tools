# Performance decisions and measurements

The four implementation waves landed in [#801](https://github.com/StorminRH/lgi-tools/pull/801),
[#803](https://github.com/StorminRH/lgi-tools/pull/803),
[#807](https://github.com/StorminRH/lgi-tools/pull/807) and
[#809](https://github.com/StorminRH/lgi-tools/pull/809).
The [original audit and estimates](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/performance-optimization-plan.md)
describe an earlier tree. The implementation diverged from some proposals.

## Constraints for follow-up work

- **Sessions.** Cached sessions read the stored active character name and portrait.
  Sign-in, switching, unlinking and the authorization check maintain them.
  The five-minute cooldown limits database work across requests. Keep the
  database role check on admin routes and revocation checks even when
  repairing the display identity fails.
- **Home.** The streamed board needs the same owner and fresh data before
  reuse. Session verification and overdue refreshes still run. Valuation
  reads assets separately. Keep the chart space reserved during loading.
- **Public pages.** Keep the public status cache short (30 seconds), bypass
  it for unknown responses and fetch details on demand. The browser handles
  announcement expiry. Check the [route contract](../scripts/route-classification.json)
  in CI, including unknown changelog slugs.
- **Catalogues.** Only matching content digests get a year of immutable caching.
  Keep fallback endpoints for stale hints and already-open tabs. Sites prices
  use their own tag. Sorting stays local and card order must match keyboard order.
- **Atlas.** Defer secondary reads, keep map permissions and required affiliation
  checks on the request, and keep the 24px card blur for readability. Leaving
  Atlas can clear authentication while retaining a reusable socket.
- **Tracking.** Separating ETags costs an extra metadata read per fully tracked
  pilot on cold sync. Keep observation writes ordered and finish them before
  returning. Moving them to background work could overwrite a pilot correction.
  Reconsider only with a revision guard that also handles deletion.
- **Industry.** Load private structures on demand. Preserve system labels and
  security precision, the planner's local display tree and per-key preferences.

## Local evidence

These measurements describe the implementation runs. Production costs, tail
latency and live collaborative frame rates still need separate measurement.

- Board reads fell from seven roster datasets to five. Database tests excluded
  both asset queries and allowed name resolution to overlap skill loading.
- Sorting Sites and going Back in Chromium made zero document or RSC requests.
  Embedded Flight scripts on a warm development load fell from 324,090 to
  321,289 bytes. Cold signed-in Sites visits opened no Convex socket and made
  no token requests. Atlas opened one socket.
- The skill catalogue moved out of repeated board responses (513 skills,
  30,269 bytes of JSON, 5,838 gzipped). Blueprint reads for the requested
  types across a viewer's characters became one query.
- The logo shrank from 3,947,696 to 1,808,356 bytes at the same dimensions.
  Font preloads stayed at six while JetBrains Mono Latin grew from 31,340
  to 40,480 bytes.
- In a 60-system React Flow fixture, removing blur exposed labels behind the
  card in Chromium. Two scripted drag passes per setting gave median frame
  intervals of 16.7 ms in Chromium and 14 ms in WebKit. The respective p95s
  were 16.7–16.8 ms and 25 ms.

For comparisons, record the environment, data size, cache state and journey.
Separate application time from upstream latency. Use Speed Insights for
TTFB, LCP, INP and CLS, admin health for capability p95, and board timings
for roster, datasets, names, history and freshness.
