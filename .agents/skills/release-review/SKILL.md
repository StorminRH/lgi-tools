---
name: release-review
description: >-
  Run a read-only, scope-scaled, multi-subagent review of an LGI Tools release
  or promotion pull request (defaulting to staging into main, or any specified
  PR). Scales mapping depth and subagent partitioning to the size and risk of
  the diff, verifies every finding against source, and outputs an in-chat
  summary plus a copy-pastable handoff block for the implementing agent. Use
  only when the user asks to review a release or promotion PR.
---

# Release Review

Perform a thorough, read-only review of a release PR (`staging` → `main` by
default, or a user-specified PR / `development` → `staging` promotion PR).
Scale the mapping, structuring, and subagent fan-out to the actual size and
risk of the diff so large releases are decomposed deliberately instead of
skimmed.

## Ground rules

- **Strictly read-only.** Do not edit application code, commit, push, merge,
  post PR comments, request reviewers, invoke bots, or open issues. Never
  `git stash` and never run local production builds.
- **Pin the review.** Fetch `origin` and record the PR's base and head SHAs.
  Review `<base-sha>...<head-sha>` and inspect changes on the base since the
  merge base for conflicts or semantic drift.
- **Read the same revision throughout.** The coordinator and every subagent
  must use `git show <head-sha>:<path>` and `git grep -n -e <pattern> <head-sha> -- <paths>`
  for source, unchanged callers, tests, configuration and dependency versions.
  Use ordinary paths or a synced Codegraph index only in a clean checkout
  verified at that SHA. In any other checkout, give mappers the Git commands
  above in place of index sync and lookup. Report missing evidence as a gap.
- **Ground every finding in code.** Never report speculative risks, style
  preferences, or unverified guesses. Check compatibility and migrations
  against the target's source and history (`git show <base-sha>:<path>` and
  `git log <base-sha> -- <path>`). For promotions include staging-only data,
  schemas and APIs. Check `main` separately before claiming production impact.
  For releases the target is `main`. Distinguish repository history from
  confirmed deployment state.
- **Use project subagents for their fixed jobs.** Use `repo-mapper` for blast
  radius, callers, and execution paths; use `docs-researcher` for framework,
  library, or ESI contract verification (Next.js, React, Convex, Drizzle, Base
  UI, React Flow, Vitest). In harnesses without named agent presets (e.g.
  Codex), pass `.claude/agents/repo-mapper.md` or
  `.claude/agents/docs-researcher.md` as the subagent brief.
- **Verify before reporting.** Never blindly concatenate subagent output. The
  coordinator must deduplicate, check cross-slice seams, and confirm every
  Blocker, Should Fix, and Needs Decision finding directly against the diff
  and surrounding source.

## Step 1: Resolve target PR and collect scope telemetry

1. Fetch `origin`.
2. Resolve the PR:
   - If the user supplied a PR number, URL, or branch pair, use it.
   - Otherwise, locate the open PR from `staging` into `main`
     (`gh pr list --base main --head staging --state open`). If none exists,
     stop and ask the user which PR or branch range to review.
3. Capture metadata and telemetry in one pass:
   - PR number, URL, title, body, `baseRefName`, `baseRefOid`, `headRefName`, `headRefOid`,
     mergeability, and current CI / Verify / Coverage health status.
   - Confirm both commit objects are available. Fetch missing refs and
     recheck the SHAs before proceeding. Record `git rev-parse origin/main`
     for production comparisons.
   - Commit list (`git log --oneline <base-sha>..<head-sha>`), noting
     merge commits / grouped feature PRs included in the release.
   - Diff stats (`git diff --stat` and `--numstat` on
     `<base-sha>...<head-sha>`), separating **non-generated files** from
     generated/mechanical files (`convex/_generated/**`, lockfiles, snapshots,
     pure formatting).
   - Every `.fallowrc.json` zone touched by the diff (`app`, `api`,
     `composition`, `components-composition`, `features/*`, `mapper`,
     `platform/*`, `data/*`, `db`, `convex`, `esi-datasets`, `transport`,
     `ui`, `components`, `lib`, `config`, `runtime`, `scripts`, plus
     `drizzle/`, `content/changelog/`, `.github/`).

## Step 2: Classify scope tier and apply risk escalation

Size the review from **non-generated** changes and zones touched:

| Tier | Non-generated scope | Mapping & structuring effort | Target subagent budget |
| --- | --- | --- | --- |
| **Small** | ≤ 15 files, ≤ ~400 LOC, 1–2 zones | Brief inline inventory (1 `repo-mapper` only if cross-zone) | 2–3 focused reviewers |
| **Medium** | 16–60 files, ~400–2,000 LOC, or 3–5 zones | Commit/theme clustering, 1–2 parallel `repo-mapper` passes, `docs-researcher` where APIs changed, explicit file partition | 4–6 focused reviewers |
| **Large** | 61–150 files, ~2,000–6,000 LOC, or 6+ zones | Full structural map before review: file classification, parallel `repo-mapper` per major area, parallel `docs-researcher` per changed tech surface, full file-coverage partition matrix + cross-seam list | 6–10 focused reviewers |
| **XL** | > 150 files or > ~6,000 LOC | Two-stage architecture map: cluster by feature/PR + zone, parallel `repo-mapper` & `docs-researcher` passes, shard every heavy domain to ~15–35 files / ~800–1,500 LOC per reviewer (run in waves if needed), plus dedicated cross-seam synthesis pass | 10+ sharded reviewers (in waves) |

**Risk escalators (bump up one tier, capped at XL):**

Escalate by one tier whenever the diff touches any of:
- Auth, sessions, or access control (`src/platform/auth/**`, Convex auth/claims, JWT/OAuth/ESI token handling)
- Destructive or irreversible flows (`src/platform/purge/**`, `src/platform/owner-sync/**`)
- Schema or persistence (`drizzle/**`, `src/db/**`, `convex/schema.ts`)
- Runtime edge/middleware or build config (`src/proxy*`, `src/instrumentation*`, `next.config.ts`, `.fallowrc.json`)
- Major dependency upgrades or security-sensitive workflow changes

## Step 3: Map and structure the review (before launching reviewers)

Do not jump straight into reading diffs on Medium, Large, or XL releases.
Invest upfront in a structural map proportional to the tier:

1. **Cluster the release into coherent themes.** Group commits and changed
   files by feature/domain (e.g., a specific `src/features/<name>` slice,
   `src/mapper`, `convex/`, `src/app/api/**`, shared UI/composition,
   migrations/data, release metadata).
2. **Run mapping and docs subagents in parallel (Medium+):**
   - Launch one `repo-mapper` per major area/cluster to map callers outside
     the diff, execution paths, shared registries/caches, and blast radius.
   - Launch one `docs-researcher` per external/framework technology whose API
     usage or version changed (Next.js, Convex, Drizzle, Base UI, React Flow,
     Vitest, EVE ESI) to check version-matched contracts and deprecations.
3. **Build the Partition Matrix (required for Medium+):**
   - Assign **every non-generated changed file** to exactly one primary Area
     Reviewer so nothing is skipped or reviewed superficially.
   - Keep each reviewer's slice coherent and bounded (target ≤ 35 files and
     ≤ ~1,500 non-generated LOC; split oversized features by layer—e.g.,
     server/data vs. client/UI—rather than asking one subagent to skim).
   - List **Cross-Seam Interfaces** explicitly (e.g., API route ↔ client
     fetcher, Postgres/Drizzle ↔ Convex projection, auth/claims ↔ UI guards,
     shared types/validators) so both sides and cross-cutting reviewers inspect
     them.
   - Note generated files (`convex/_generated/**`, lockfiles) and assign a
     quick consistency check (confirm they match their source changes).

## Step 4: Dispatch focused review subagents in parallel

Launch two complementary groups of read-only subagents once Step 3 completes
(for XL releases, launch in 2–3 logical waves so the coordinator can track
findings cleanly).

### A. Area / Domain Reviewers (one per slice in the Partition Matrix)

Each Area Reviewer owns a defined list of files and inspects:
- **Correctness & edge cases:** logic bugs, null/undefined handling, race
  conditions, stale closures/state, partial failure handling, idempotency,
  UTC vs. local timezone assumptions.
- **Contracts & callers:** changes to exported functions, API payloads, Convex
  validators/actions, DB queries, and unchanged callers surfaced by
  `repo-mapper`.
- **Framework & boundary discipline:** Next.js Server/Client boundaries,
  Convex rules, `.fallowrc.json` zone boundaries, and version-matched API
  constraints surfaced by `docs-researcher`.
- **UI/UX & client state (when UI is in scope):** broken routes, hydration
  mismatches, error/loading/empty states, accessibility regressions, and flows
  that need browser verification.
- **Local tests:** whether new/changed behavior and failure paths have
  meaningful tests rather than tautological mocks.

### B. Cross-Cutting Specialist Reviewers (include every lens touched by the diff)

Scale the specialist roster to what the PR actually changes:

1. **Security, Auth & Privacy** (whenever auth, API routes, Convex functions,
   ESI scopes/tokens, purge, or user-supplied input are touched):
   - Authn/authz enforcement on every entry point (API routes, Server Actions,
     Convex queries/mutations/HTTP endpoints).
   - Owner/tenant/share-access isolation and revocation behavior.
   - Secret/token handling, input validation, injection/XSS/SSRF, safe
     error messages.
2. **Data, Schema & Rollout Safety** (whenever `drizzle/`, `src/db/`,
   `convex/schema.ts`, projections, sync, or caching are touched):
   - Backward/forward compatibility during rollout (code vs. schema deploy
     order, nullable/default columns, Convex validator evolution).
   - Data migration safety, backfill idempotency, transaction boundaries,
     Postgres connection/locking impact, and rollback safety.
   - Cache invalidation and Neon ↔ Convex projection coherence.
3. **Release Readiness, Architecture & Gates** (always run for `staging` →
   `main`, and for Medium+ `development` → `staging`):
   - For `staging` → `main`: verify `content/changelog/vX.Y.md` follows
     `docs/changelog-entry.md` (format, voice, no bold/inline code, player
     speech, covers all user-visible changes without missing or misstating
     features) and matches `src/config/app-version.ts`.
   - Architectural hygiene against `.fallowrc.json`: zone boundary violations,
     dead/unused exports, mixed client/server barrels, high-complexity or
     duplicated logic likely to trip Fallow or CRAP gates.
   - CI / Verify / Coverage health status on the current head, merge-base
     drift, and risky untested paths or browser flows requiring manual check.

### Subagent brief contract

Give every subagent, including mappers and documentation researchers:
- The pinned base, head and production SHAs, the source lookup rules above,
  and the target environment for compatibility checks.
- PR metadata (`base`, `head`), its exact owned file list, and the
  relevant `repo-mapper` / `docs-researcher` excerpts.
- Instruction to read the diff **and** surrounding unmodified code needed to
  verify invariants (never review hunks in isolation).
- Explicit exclusions: no edits, no style nits, no speculative "what if"
  warnings without a concrete failure path. Label staging-only risks separately
  from production risks.
- Required return format:
  - **Findings** (each with: `Severity`, `Category`, `Location (path:line)`,
    `Symbol`, `Evidence & Failure Path`, `Suggested Fix Direction`,
    `Needs Product Decision (yes/no)`).
  - **Checked clean** (short bullet list of invariants verified with no defect).
  - **Gaps / Unverified** (anything requiring live DB, runtime browser check,
    or external state).

## Step 5: Coordinator verification, synthesis, and triage

Once all subagents report back:

1. **Deduplicate and merge** overlapping findings across area and specialist
   reviewers.
2. **Cross-check seams** where one reviewer's assumption depends on another
   slice's change (especially on Large/XL releases).
3. **Directly verify every surviving finding** (Blocker, Should Fix, and Needs
   Decision) by reading the exact `path:line` at `<head-sha>` and the pinned diff
   yourself. Drop false positives, fix inaccurate line numbers or symbols, and calibrate
   severity honestly.
4. **Classify every verified finding** (aligned with `promote` triage):
   - **Blocker (Must Fix):** concrete bug, crash, data loss/corruption,
     security/auth hole, broken migration/rollout, or broken release gate /
     version-changelog mismatch.
   - **Should Fix:** real edge-case defect, meaningful regression risk,
     missing tests for critical new behavior, or Fallow/boundary/complexity
     risk likely to fail `pnpm verify`.
   - **Needs Decision:** fixing requires a product or scope choice (changing
     intended behavior, removing a feature, choosing a migration strategy).
     Never hide these inside mandatory fixes.
   - **Minor / Advisory:** optional, low-risk polish. Keep concise and clearly
     labeled optional.

Before reporting, recheck both PR SHAs. If either moved, refresh the diff
and recheck affected findings and coverage before giving a current verdict.

## Step 6: Output format

Always deliver **both** parts below in your final response.

### Part 1: In-Chat Review Summary

Present a concise, scannable report for the user:

1. **Release Overview:** PR link/number, `head → base`, `head-sha`, Review
   Tier (`Small` / `Medium` / `Large` / `XL` + any risk escalator triggered),
   diff stats (non-generated vs. total), and CI/Verify/Coverage status.
2. **Verdict:** `Ready to ship`, `Fix before release`, or `Needs decisions +
   fixes`, followed by a 2–3 sentence executive assessment of release risk.
3. **Review Coverage Map:** compact table of subagents run (mapping, docs,
   area slices, specialists), their scope, and count of verified findings.
4. **Findings by Priority:** grouped under `Blockers`, `Should Fix`,
   `Needs Decision`, and `Minor / Advisory`. Give each finding an ID
   (`F-01`, `F-02`, ...), short title, `path:line`, and 1–2 line impact summary
   (omit empty sections or mark `None`).
5. **Release Readiness & Gaps:** changelog/version check (for `staging → main`),
   rollout/migration notes, UI/browser flows recommended to verify, and any
   `Unverified / Gaps`.

### Part 2: Copy-Pastable Handoff Block for the Implementing Agent

End with a single self-contained fenced block (wrapped in four backticks so
inner code blocks do not break copying) that the user can paste verbatim to
the implementing agent. Omit this block only if there are zero findings and
zero open questions (in which case state explicitly that no handoff is needed).

Use this exact structure inside the four-backtick block:

````markdown
# Release Review Handoff — PR #<number> (`<head>` → `<base>`)

- **PR:** <full PR URL>
- **Head SHA reviewed:** `<head-sha>`
- **Base branch:** `<base>`
- **Review tier:** <Small | Medium | Large | XL>

## Instructions for the implementing agent

1. Confirm you are on `<head>` (or a clean worktree on it) and verify each
   finding below against the current code before editing.
2. Fix all **Blockers** and **Should Fix** items. Do not make unrelated
   refactors.
3. Do **not** guess on items under **Open Questions (Confirm Before
   Implementing)** — ask the user first before changing intended product
   behavior.
4. **Minor / Advisory** items are optional; apply only if low-risk and clean.
5. Before pushing:
   - Check any changed UI, layout, routing, client state, or rendered data in
     a browser (or scripted Playwright check against the local dev server).
   - Run `pnpm verify` through the `test-runner` subagent (stop `pnpm dev`
     first; never run `pnpm build`, `pnpm build:vercel`, or
     `pnpm vercel-build` locally).
   - Fix all Fallow findings with no threshold overrides or suppressions.

## Blockers (Must Fix)

### F-01: <Short imperative title>
- **Location:** `<path>:<line>` (`<symbol>`)
- **Problem:** <Verified defect and concrete failure path.>
- **Fix direction:** <Specific, minimal fix guidance.>

## Should Fix

### F-02: <Short imperative title>
- **Location:** `<path>:<line>` (`<symbol>`)
- **Problem:** <Verified issue and risk.>
- **Fix direction:** <Specific guidance.>

## Open Questions (Confirm Before Implementing)

### Q-01: <Short question title>
- **Location:** `<path>:<line>` (`<symbol>`)
- **Ambiguity:** <What is unclear and what options exist.>
- **Why it matters:** <Impact of each choice.>

## Minor / Advisory (Optional)

- **M-01** (`<path>:<line>`): <Brief optional improvement.>

## Suggested Verification

- [ ] Targeted tests: <specific Vitest suites or new test cases to add>
- [ ] Browser / Playwright checks: <specific routes or user flows, or None>
- [ ] Release checks: <changelog/version or migration checks if applicable>
- [ ] Full local gate: `pnpm verify` via `test-runner`
````
