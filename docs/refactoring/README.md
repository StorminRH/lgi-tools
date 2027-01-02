# Primitive extraction archive

All 16 waves landed on development. The 284 records below preserve item IDs,
dependencies and completion status for the [kit](HANDOFF.md). Their titles
describe proposals. See the linked PRs for the actual changes.

The [original audit, implementation sketches and rejected alternatives](https://github.com/StorminRH/lgi-tools/tree/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring)
are in Git. Use the current [repository instructions](../../AGENTS.md)
and [layer rules](../../.fallowrc.json) for new work.

## Roadmap

| Wave | Implementation | PR |
| --- | --- | --- |
| 1 | [Quick wins: delete dead code, fix small correctness and perf bugs](wave-01-quick-wins-delete-dead-code-fix-small.md) | [#652](https://github.com/StorminRH/lgi-tools/pull/652) |
| 2 | [Tooling and test-harness foundations](wave-02-tooling-and-test-harness-foundations.md) | [#654](https://github.com/StorminRH/lgi-tools/pull/654) |
| 3 | [src/lib primitives: collections, math, async, errors, browser](wave-03-src-lib-primitives-collections-math-async.md) | [#660](https://github.com/StorminRH/lgi-tools/pull/660) |
| 4 | [Formatting, dates and names have one home](wave-04-formatting-dates-and-names-have-one-home.md) | [#661](https://github.com/StorminRH/lgi-tools/pull/661) |
| 5 | [Persistence primitives and data-layer SQL](wave-05-persistence-primitives-and-data-layer-sql.md) | [#663](https://github.com/StorminRH/lgi-tools/pull/663) |
| 6 | [Config, env, ids and shared domain vocabularies](wave-06-config-env-ids-and-shared-domain-vocabularies.md) | [#666](https://github.com/StorminRH/lgi-tools/pull/666) |
| 7 | [UI kit primitives (src/components/ui)](wave-07-ui-kit-primitives-src-components-ui.md) | [#672](https://github.com/StorminRH/lgi-tools/pull/672) |
| 8 | [Charts, images and board/workspace adoption](wave-08-charts-images-and-board-workspace-adoption.md) | [#674](https://github.com/StorminRH/lgi-tools/pull/674) |
| 9 | [Auth, routes and the mutation/transport pipeline](wave-09-auth-routes-and-the-mutation-transport-pipeline.md) | [#676](https://github.com/StorminRH/lgi-tools/pull/676) |
| 10 | [Server pipelines, purge, telemetry and the admin console](wave-10-server-pipelines-purge-telemetry-and-the-admin.md) | [#677](https://github.com/StorminRH/lgi-tools/pull/677) |
| 11 | [ESI reads, owner-sync and owner-dataset persistence](wave-11-esi-reads-owner-sync-and-owner-dataset.md) | [#678](https://github.com/StorminRH/lgi-tools/pull/678) |
| 12 | [Market data, search and client data reads](wave-12-market-data-search-and-client-data-reads.md) | [#680](https://github.com/StorminRH/lgi-tools/pull/680) |
| 13 | [Industry planner and wormhole-sites verticals](wave-13-industry-planner-and-wormhole-sites-verticals.md) | [#681](https://github.com/StorminRH/lgi-tools/pull/681) |
| 14 | [Convex backend helpers](wave-14-convex-backend-helpers.md) | [#682](https://github.com/StorminRH/lgi-tools/pull/682) |
| 15 | [Mapper client: canvas, tracking, scanner and authoring](wave-15-mapper-client-canvas-tracking-scanner-and.md) | [#683](https://github.com/StorminRH/lgi-tools/pull/683) |
| 16 | [Large cross-cutting migrations (last)](wave-16-large-cross-cutting-migrations-last.md) | [#684](https://github.com/StorminRH/lgi-tools/pull/684) |

## Decisions worth keeping

These distinctions explain why similar-looking implementations survived
the audit. Recheck them against current callers before sharing code.

- **Atlas (P081, P083).** An idle paste can trigger elimination on its
  first appearance for a system. An idle type edit only retries a failure
  for that connection. A single digest would change both the first request
  and the retry scope. Scanner and intel already share group classification.
- **Freshness (P060, P078, P110, P133).** A visibility event can trigger
  different work on each screen. Adding a return refresh to every live
  dataset would change traffic. Keep cache tags with the reads and writes
  that invalidate them. Measure overlapping requests and motion before
  introducing another shared store.
- **Persistence (P156, P175, P245).** Market refresh deduplicates IDs at
  the route to shape the response and at the loader for other callers.
  Manual SDE recovery and a scheduled check have different failure policies.
  Pooled queries and session locks also have different URL precedence.
- **Failure handling (P127, P163).** Missing Redis configuration has
  different consequences for rate limiting, the ESI scoreboard and exhaustion
  markers. Admin refresh results and cron outcomes also serve different readers.
- **Presentation (P035, P099).** Similar social card frames have different
  headers and footers. Scheduled job durations and latency figures use
  different units and precision.
- **Ownership (P157, P179, P288).** Thin route handlers still own their
  payloads. A roster read before an affiliation refresh cannot stand in for
  the subsequent access check. Preserve active-character fallback semantics.
