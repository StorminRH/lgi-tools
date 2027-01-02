# Wave kit reference

[All 16 waves](README.md#roadmap) are complete. The owner retained the
[kit](kit/) in [8195b73e](https://github.com/StorminRH/lgi-tools/commit/8195b73e94ba095fc575896849ffe80c08307336).
The [original runbook](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/HANDOFF.md)
and [early lessons](kit/lessons.md) describe the tools and versions in use
at the time.

To inspect an item, run `python3 docs/refactoring/kit/tools/wave_items.py 8`
from the repository root, substituting any wave number. The parser reads
the filename, first heading, item headings, statuses and dependencies.
`mark.py` locates each record by its HTML anchor. Waves 8–16 also have
workflow inputs in [kit/waves](kit/waves/).

The workflow assumes an exclusive checkout and the original proposal text.
It can commit changes. Its cleanup script can stop matching processes and
remove clean worktrees created since the snapshot, including other sessions'
work. Use the read-only parser for historical lookups.

## Follow-ups recorded during the project

The early handoff flagged manual purges of the retired `eve-status` tag
(P335), an operator audit of accounts recreated by the old backfill (P296),
optional linting of public environment reads (P134), map purge retries when
Convex is unavailable (P209), and visual review of Atlas load failures
(P015). Check current operations and tests before acting on those notes.
