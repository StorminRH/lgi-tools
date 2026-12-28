# [LGI.tools](http://LGI.tools)

An EVE Online multi-tool focused on simplifying complex tasks.

## Work Flow

Work targets `development`. Promote is `development` → `staging`;
release is `staging` → `main`. Merge with merge commits, never squash. Fixes
made on `staging` or `main` come back to `development` by merging. There
are no per-PR preview deployments: test with local dev servers, and
`staging` is the long-lived test environment.

Production builds run in CI and on Vercel; do not run them locally.
Cloud sessions read [the cloud guide](.claude/cloud/GUIDE.md).

## Agents

Use sub-agents freely, especially to keep noisy work (tests, documentation
lookups, repository exploration) out of the main context. These three have
fixed jobs; call them for those jobs instead of doing the work inline:

- `docs-researcher` before writing or editing production or test code that
  touches React, Next.js, Convex, Base UI, React Flow, Vitest, or peers.
  Code waits on its Documentation brief.
- `repo-mapper` for relationship, caller, dependency, or blast-radius
  questions. It uses Codegraph and returns a Repository map.
- `test-runner` for every local check. Run `pnpm check` before pushing
  or `pnpm verify` when full verification is needed.

Split independent questions across parallel agents of the same type: one
`docs-researcher` per technology, one `repo-mapper` per area. Keep questions
in one agent when the answer depends on how they interact.

## Verification

Commit as work progresses. Fetch first so the comparison base is current.
Before pushing, have the test-runner run `pnpm check` for type checking,
lint, tests affected by changes from `origin/development`, and static Fallow.
For promotion, release, or a Coverage health failure, run `pnpm verify`
instead. It covers the same checks with the full suite under coverage
and adds the CRAP gate. One successful full run satisfies the pre-push
requirement for that same tree. Recheck after edits.

Fix every Fallow finding when it appears, whoever introduced it. Do not
land past a red check by calling findings pre-existing or out of scope.
Do not raise thresholds or add overrides, baselines, or suppressions.
If a fix is too large for the current change, stop and report it as a
blocker.

## Architecture

[.fallowrc.json](.fallowrc.json) defines the production-layer
boundaries. Preserve them. Use existing primitives; extract shared
code for a real second consumer.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN:convex-agent-rules -->

## This is NOT the Convex you know

<!-- prettier-ignore -->
This version of Convex may differ from your training data: APIs, conventions and
recommended components may all have changed. Before writing any Convex code,
read `node_modules/convex/docs/what-to-use-when.md` first, then the relevant
guide in `node_modules/convex/docs/`. They match the installed version.

<!-- prettier-ignore -->
If your user has no Convex account, `npx convex dev` runs a backend on this
machine only. To put the app online without an account, follow
`node_modules/convex/docs/auth.md`.

`npx convex dev` adds this block back if it's removed, so commit it with your
work.

<!-- To turn this off, run npx convex ai-files disable. -->
<!-- END:convex-agent-rules -->
