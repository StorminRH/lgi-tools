# Lessons from waves 1 to 7

The [original troubleshooting notes](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/kit/lessons.md)
reflect the tools and environment used in October 2026. In particular, the
archived workflow accepted an advisory-lock skip and assumed exclusive use
of the machine. Follow [current instructions](../../../AGENTS.md) for checks
and [the kit reference](../HANDOFF.md) for safe inspection.

- Wait for the actual exit code of a long check. Concurrent database suites
  can reset each other's schemas. See [local test setup](../../principles/testing-principles.md).
- A type-aware Fallow timeout can cause a flood of apparent unused exports.
  Check the sidecar diagnostic and repeat the complete gate. Production
  analysis also catches exports used only in tests.
- Recheck after merging. A clean text merge can still break a module mock,
  a schema registry or an architectural test. Apply pending migrations to the
  local database before diagnosing a database failure.
- Check route presence and classification separately. A route can exist
  and still have lost its static shell. See [browser testing](../../principles/end-to-end-testing.md).
- Look for a real second caller. Compare null handling, precision, order,
  failure policy and cache lifetime before treating two implementations
  as interchangeable. The [archive](../README.md#decisions-worth-keeping)
  records cases where those differences matter.
