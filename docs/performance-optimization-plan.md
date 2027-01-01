# LGI Tools — Full-Stack Performance Audit & Optimization Plan

> [!NOTE]
> Audit performed across the full application stack: Next.js `16.5.1` (`cacheComponents: true`, `partialPrefetching: true`), React `19.3.1`, Convex `1.51.2`, Drizzle + Neon Postgres, Better Auth `1.7.30`, Upstash Redis, Base UI `1.9.0`, React Flow `12.12.1`, and Visx `4.0.0`.

> Sections 1–3 capture the original audit. Treat projected gains as estimates. [Wave 1](#wave-1--surgical-quick-wins) records the implementation and local measurements from [PR #801](https://github.com/StorminRH/lgi-tools/pull/801).

## Confirmed Decisions

- **Header Tranquility (TQ) chip & static CDN caching (Wave 3 — Area A2):** Approved. Move TQ status to a short-TTL edge-cached endpoint, load SDE/ESI popover details lazily on popover open, and remove `requestNow()` from `AnnouncementSlot` so `/contact`, `/legal`, `/changelog`, `/changelog/[slug]`, and `/preview/cards` promote to true CDN-cached `static (○)` in [route-classification.json](../scripts/route-classification.json).
- **Animated backdrop & Atlas frosted glass (Waves 1 & 4 — Areas A4 & F2):**
  - **Approved:** Stop `.page-backdrop`'s infinite drift animation behind `backdrop-filter` glass surfaces, hide `.page-grain` over the Atlas canvas, and replace SVG `feTurbulence` with a static noise tile.
  - **Visual check required first:** Before changing or suspending `backdrop-filter: blur(24px)` on panning Atlas node summary cards, preview blur **on vs. off** while panning in Atlas and decide based on visual look and feel.
- **Session checks / `cookieCache` fix (Wave 2 — Area B1):** **Option A approved.** Denormalize `activeCharacterName` and `activeCharacterPortrait` onto the `user` table (small Drizzle migration, updated atomically on login, active-character switch, and unlink repoint) and expose them via `user.additionalFields` so Better Auth's `cookieCache` serves signed-in sessions with **0 DB queries and 0 Redis hops**.
- **Execution order:** **Option A approved.** Start with **Wave 1 (Surgical Quick Wins)** as the first PR, then proceed sequentially through Waves 2 → 4.

---

## 1. Executive Summary

LGI Tools already has strong architectural fundamentals: Next.js 16 Cache Components + Partial Prefetching guarded by [assert-route-classification.mjs](../scripts/assert-route-classification.mjs), a Web Worker (`layout.worker.ts`) for Atlas graph layout, `<LazySiteDetails>` + React `<Activity>` for zero-network in-place site guide transitions, precomputed SDE blueprint structures, `useLiveDataset` SWR + `after()` refreshes, and granular `@base-ui/react/*` subpath imports.

However, tracing every user-facing route from initial HTTP request through Neon/Convex/ESI to browser paint and ongoing interaction reveals **five systemic bottlenecks** that add hundreds of milliseconds to seconds of latency, waste server/database work, and cause client CPU/GPU jank:

1. **Global App Shell Weight & Layout-Wide PPR Holes**: `ConvexClientProvider` (~1.3 MB unpacked JS + live `wss://` WebSocket + `GET /api/auth/token`) is mounted globally in Root Layout despite only `/atlas` using Convex; `JetBrains_Mono` specifies five explicit weights; two layout-wide dynamic holes (`NavServerStatus` running SDE/ESI checks for a **closed popover** + `AnnouncementSlot` calling `io()`) keep static pages (`/contact`, `/legal`, `/changelog`) from ever serving full CDN-cached static HTML; an infinite `.page-backdrop` animation forces 60–120Hz GPU re-blurring across every `backdrop-filter` card; and `src/proxy.ts` runs on every `public/` image request.
2. **Auth & Client-Side Request Waterfalls**: Better Auth's `customSession` executes an uncached Neon query (`resolveActiveCharacter`) on **every signed-in request**, completely defeating `session.cookieCache`; unseeded client `AuthProvider` gates almost every page's data fetches behind a serial `GET /api/auth/get-session` round-trip; `getFullSession` triggers background Neon chatter via `after()` on every request; and `live-dataset-view.ts` schedules `after()` refreshes even when `refreshing === false`.
3. **Server Over-Fetching, Table Sorting & Cache Thrashing**: `getBoardForUserOnView` scans **all `owned_assets` rows for every linked character** and then discards them; `/sites` requests a server navigation to sort an already loaded catalogue; a single global `MARKET_PRICES_TAG` `{ expire: 0 }` invalidates all 69 wormhole sites whenever *any* industry item refreshes; `IndustryLayout` eagerly executes the closed `StructuresDrawer` (4 DB queries + live ESI) on every `/industry*` cold load; `/api/account/structures` repeats `targetFilterSets` N×; and `/api/industry/owned-{assets,blueprints}` pull 100% of character/corp inventories into memory before filtering.
4. **Avoidable Client Main-Thread Compute & Re-Render Cascades**: Zod deep-validates & clones 8,437 systems, 5K blueprints, and 4K stations on the main thread; Atlas downloads `/api/industry/systems` a second time; `fuzzysort.single` scans unprepared raw strings on every keystroke; Atlas's root `useTrackedCharacterTargets` + 3 whole-map contexts re-render every node/edge on any pilot move, while node mount triggers 2×N forced synchronous reflows; Industry's `PricingProvider` double-renders through `setTimeout(0)` hops and mounts 200–400 eager `<Popover>` trees.
5. **Multi-Hop Backend / DB / Convex Latency**: `/api/maps/jump` takes 12–15 sequential Client → Vercel → Neon → Convex hops (including O(8,437) `.find()` scans and sequential post-commit elimination); `esi_responses` queries build unchunked 5-column `OR` chains; `market-history` write-behind runs `3 × N` serial Neon HTTP round-trips; `market_prices(updated_at)` and `session(expires_at)` lack indexes; Convex `characterLocationApply` invalidates all map viewers on ETag-only churn and polls alts sequentially; and Admin JSONB telemetry queries run completely uncached.

### Top 10 Highest-ROI Opportunities at a Glance

| # | Area | Finding | Expected Impact |
|---|---|---|---|
| 1 | **Auth / All Signed-In Routes** | `customSession` runs uncached Neon `resolveActiveCharacter` on every request, defeating `cookieCache` ([auth.ts:224-227](../src/platform/auth/auth.ts#L224-L227)) | Eliminates 1 Neon DB round-trip on **every** signed-in page & API call (denormalized onto `user` row) |
| 2 | **Home (`/`) / Board API** | `getBoardForUserOnView` runs full uncached `listCharacterAssetRows(ids)` + blocks `resolveNameBook`, then **discards `raw.assets`** ([board-view.ts:47-48,208](../src/composition/board/board-view.ts#L47-L48)) | Cuts `/` board latency & Neon transfer dramatically (especially multi-char accounts) |
| 3 | **Global App Shell** | Move `ConvexClientProvider` out of root layout into `/atlas` ([layout.tsx:104](../src/app/layout.tsx#L104)) | Removes ~1.3 MB unpacked JS, `GET /api/auth/token`, idle `wss://` socket, and `beforeunload` from every non-Atlas route |
| 4 | **Atlas Canvas FPS & Load** | Root `useTrackedCharacterTargets` + 3 whole-map contexts + 2×N forced mount reflows + visual review of `blur(24px)` on panning node cards ([ChainLive.tsx:95](../src/mapper/chain/ChainLive.tsx#L95), [SystemNode.tsx:107](../src/mapper/canvas/SystemNode.tsx#L107)) | Eliminates O(N) re-render storms & mount jank on 50–100+ node chains; restores smooth 60fps pan/zoom |
| 5 | **Wormhole Sites (`/sites`)** | Remove `SitesTableFromUrl` server hole + decouple `MARKET_PRICES_TAG` `{ expire: 0 }` thrashing ([sites/page.tsx:55-68](../src/app/%28site%29/sites/page.tsx#L55-L68), [refresh-on-view.ts:87](../src/data/market-prices/refresh-on-view.ts#L87)) | Avoids server navigation for table sorting and stops `/industry` from evicting all 69 sites |
| 6 | **Industry Workspace** | Defer closed `CustomStructuresContent` SSR + stop eager 8,437-system download + cache SDE indexes immutably ([industry/layout.tsx:24-28](../src/app/%28site%29/industry/layout.tsx#L24-L28)) | Removes 4 DB queries + optional ESI call from every `/industry*` cold load and ~500 KB eager JSON download |
| 7 | **Global Shell / TTFB / Fonts** | Fix `JetBrains_Mono` variable font, remove both layout-wide PPR holes (`NavServerStatus` popover + `AnnouncementSlot` `io()`), decouple `.page-backdrop` animation from `backdrop-filter` ([layout.tsx:28-32,76-81](../src/app/layout.tsx#L28-L32), [AppHeader.tsx:20-37](../src/components/composition/AppHeader.tsx#L20-L37)) | Restores full static CDN HTML for content routes, eliminates constant GPU re-blurring |
| 8 | **Atlas Jump & Tracking** | Move jump post-commit work to `after()`, parallelize `resolveSignatureElimination`, cache O(1) lookup maps, stop Convex `etagLocation` invalidations, parallelize per-alt ESI polling ([resolver.ts:329-394](../src/composition/jump-resolver/resolver.ts#L329-L394), [characterLocationSync.ts:103](../convex/characterLocationSync.ts#L103)) | Cuts jump doorbell & multi-alt tracking latency by 2–4× |
| 9 | **DB & Background Hygiene** | Gate `checkUserCharacterAuthorizations` in Redis, fix `refreshing !== 'paused'` → `=== true`, add `market_prices(updated_at)` & `session(expires_at)` indexes, `unnest(...)` for `esi_responses`, batch `market-history` writes | Cuts background Neon query volume & serverless CPU substantially |
| 10 | **Next.js 16.5.1 Features** | Enable `reactCompiler: true` + `experimental.turbopackRustReactCompiler: true`, fix `router.prefetch(href, { kind: 'full' })` in searches, replace raw `<a>` nav links with `<Link>`, narrow `src/proxy.ts` matcher | Automatic React memoization, truly instant search-to-route navigations, zero proxy runs on static images |

---

## 2. Critical Request Waterfalls (Current vs. Optimized)

### Signed-In Home (`/`) & Atlas (`/atlas?map=...`) Serial Waterfalls

```mermaid
sequenceDiagram
    participant B as Browser
    participant V as Vercel / Next.js
    participant N as Neon Postgres
    participant C as Convex

    Note over B,C: CURRENT SIGNED-IN /atlas?map=... CRITICAL PATH (7–9 serial hops)
    B->>V: 1. GET /atlas?map=X (dynamic SSR)
    V->>N: 2. checkSession -> resolveActiveCharacter + 4-stage listMapChromeData + scanner catalogue
    V-->>B: HTML + full siteIndex + scannerCatalogue + globals.css (88KB)
    B->>V: 3. GET /api/auth/get-session (AuthProvider unseeded)
    V->>N: resolveActiveCharacter (DB hit despite cookieCache)
    B->>V: 4. GET /api/auth/token (ConvexClientProvider waits on AuthProvider)
    B->>C: 5. WSS connect + JWT auth (ChainHost destroys empty ReactFlow & remounts ChainLive)
    B->>C: 6. forMap -> THEN coverage (2-step waterfall) + paginated drains
    B->>V: 7. GET /api/universe/assets (no-store) -> THEN /systems + /adjacency + /wormholes (Zod-cloned)
    Note over B: 8. layout.worker.ts -> 2xN forced mount reflows -> Interactive Canvas

    Note over B,C: TARGET OPTIMIZED PATH (2–3 parallel hops)
    B->>V: 1. GET /atlas?map=X (cookieCache 0-DB session, slim chrome, SSR asset version + optional Convex preload)
    par Immediate parallel hydration
        B->>C: 2a. Direct WSS connect + parallel forMap & coverage (no throwaway ReactFlow)
        B->>B: 2b. Immutable disk-cached /api/universe/assets/[version]/* (zero-alloc validation)
    end
    Note over B: 3. layout.worker.ts -> batched paint -> 60fps Canvas
```

---

## 3. Detailed Area-by-Area Audit

### Area A: App Shell, Root Layout, Next.js 16.5.1 Config & Navigation

#### A1. Scope `ConvexClientProvider` to `/atlas` Only (P0)
- **Where**: [src/app/layout.tsx:10,104](../src/app/layout.tsx#L10-L104), [src/platform/auth/components/ConvexClientProvider.tsx:13-44](../src/platform/auth/components/ConvexClientProvider.tsx#L13-L44), [src/data/convex/client.ts:33-35](../src/data/convex/client.ts#L33-L35).
- **Evidence**: 100% of client Convex consumers live under `/atlas` (`src/app/(site)/atlas/MapTrackingMenu.tsx` and `src/mapper/**`). Mounting `ConvexClientProvider` in root layout bundles ~1.3 MB unpacked Convex JS (`convex/dist/esm/{react,browser,values}`) on every route. Even worse, for every signed-in visitor on `/`, `/sites`, `/industry`, `/settings/*`, `/changelog`, `/contact`, `/legal`, `ConvexProviderWithAuth` calls `client.setAuth(fetchConvexAccessToken)` immediately, firing `GET /api/auth/token`, opening a live `wss://` WebSocket, and attaching a `beforeunload` handler (which can impair bfcache).
- **Fix**: Move `<ConvexClientProvider>` into a dedicated `src/app/(site)/atlas/layout.tsx` (keeping the module-level `convexClient` singleton so switching maps on `/atlas` reuses the socket, per Convex's own Next.js doc `client/nextjs/app-router/index.mdx:96-100`).

#### A2. Remove Both Layout-Wide PPR Holes to Restore Full Static CDN Caching (P1 — Approved)
- **Where**: [src/components/composition/AppHeader.tsx:20-37](../src/components/composition/AppHeader.tsx#L20-L37), [src/components/composition/ServerStatus.tsx:33-55](../src/components/composition/ServerStatus.tsx#L33-L55), [src/app/layout.tsx:76-81](../src/app/layout.tsx#L76-L81), [src/components/composition/AnnouncementVisit.tsx:53,76](../src/components/composition/AnnouncementVisit.tsx#L53).
- **Evidence**:
  1. `NavServerStatus` calls `await connection()` on every `(site)` page load AND eagerly renders `<NavEveStatusPanel>` (`Promise.all([getIngestedSdeBuild(), getEsiHealth()])`) inside a **closed `<Popover>`** that most users never open — while `<HeldServerStatus>` intentionally hides the streamed chip behind `TQ …` until client commit anyway!
  2. `AnnouncementSlot` in `RootLayout` calls `await requestNow()` (`io()`) on every page load solely to compare `post.expiresAt <= now`, even though `<AnnouncementVisit>` **already checks `now >= expiresAt` on the client**!
- **Fix**:
  1. Move TQ status + popover SDE/ESI details to a cached edge/CDN API endpoint (`GET /api/eve/status`, `Cache-Control: public, s-maxage=30, stale-while-revalidate=60`) fetched client-side (only fetching SDE/ESI panel details on popover hover/open).
  2. Remove `await requestNow()` from `AnnouncementSlot` so it only awaits `'use cache: remote'` `cachedAnnouncement()` and passes `{ revision, audience, expiresAt }` to `<AnnouncementVisit>`.
  3. Update [scripts/route-classification.json](../scripts/route-classification.json) as `/contact`, `/legal`, `/changelog`, `/changelog/[slug]`, `/preview/cards` promote from `partial (◐)` to full CDN-cacheable `static (○)`.

#### A3. Use variable weights for JetBrains Mono (P1)
- [Root layout](../src/app/layout.tsx) now uses the default variable weight range of 100–800. The original five explicit weights already shared one preloaded Latin file locally.

#### A4. Eliminate Continuous GPU Re-Blurring & Monolithic Global CSS (P0–P1 — Approved)
- **Where**: [src/app/globals.css:12-74,357-409](../src/app/globals.css#L12-L74), [src/components/ui/card.tsx:5](../src/components/ui/card.tsx#L5).
- **Evidence**:
  - `.page-backdrop` runs an infinite 80s `backdrop-drift` animation (`scale`/`translate`) *behind* every `backdrop-filter: blur(16px–24px) saturate(1.3)` surface (`AppHeader`, every `Card`, menus, popovers), forcing continuous 60–120Hz compositor re-blurring on idle pages.
  - `.page-grain` (`z-index: 60`, `fixed inset-0`) tiles a 4-octave SVG `<feTurbulence>` data URI over the entire viewport (including over the Atlas canvas).
  - `globals.css` statically `@import`s 29 route/feature stylesheets totaling **87.9 KB raw CSS** on every route (including ~17 KB of `/atlas` mapper CSS such as `motion-contract.css` at 13.9 KB).
- **Fix**: Make `.page-backdrop` static (remove/pause drift behind glass surfaces); replace SVG `feTurbulence` in `.page-grain` with a tiny pre-baked static AVIF/WebP noise tile (and hide it on Atlas canvas); move route-scoped CSS imports out of `globals.css` into their owning route layouts/components.

#### A5. Trim App Shell Client Bundle & RSC Payload (P1)
- **Lazy-load `FeedbackModal`** ([src/components/composition/FeedbackButton.tsx:5,35-41](../src/components/composition/FeedbackButton.tsx#L35-L41)): Dynamically import `FeedbackModal` (310 lines + Base UI Dialog/Select/Field + Zod schema) only when `open === true`.
- **Lazy-load `siteIndex` in `GlobalSearch`** ([src/components/composition/AppHeader.tsx:41](../src/components/composition/AppHeader.tsx#L41)): Stop serializing all 69 wormhole sites (~10–12 KB JSON) into every `(site)` page's RSC payload; fetch it lazily on first search focus/`⌘K` (matching `blueprintsSearchSource`).
- **Fix `usePreference` per-render Zod validation & over-subscription** ([src/components/PreferencesProvider.tsx:108-114](../src/components/PreferencesProvider.tsx#L108-L114)): Currently every `usePreference` consumer subscribes to the entire store and executes `def.schema.safeParse(raw)` on **every render** (returning fresh array references for array prefs). Validate once on store write and subscribe per-key. Also remove the unnecessary `setTimeout(..., 0)` delay at line 58.
- **Compress `public/logo.png`** (currently **3.8 MB** for JSON-LD `Organization.logo`) and delete unused Next.js starter SVGs (`next.svg`, `vercel.svg`, `globe.svg`, `file.svg`, `window.svg`).

#### A6. Lean Into Next.js `16.5.1` Config, Prefetching & `proxy.ts` (P1–P2)
- **Enable Rust React Compiler in `next.config.ts`**: Next.js `16.5.1` supports `reactCompiler: true` with `experimental: { turbopackRustReactCompiler: true }` (zero Babel dependency, native Rust pass in Turbopack). High payoff across `/sites`, `/industry/[id]`, and `/atlas`.
- **Add `experimental.optimizePackageImports`**: Include `['@visx/scale', '@visx/shape', '@visx/event', '@visx/tooltip', '@xyflow/react']` (not in Next.js's built-in default list).
- **Replace raw `<a>` tags causing full hard reloads**:
  - [LoginButton.tsx:20](../src/components/composition/account/LoginButton.tsx#L20) (`<a href="/admin">`) → `<Link href="/admin">`
  - [LoginButton.tsx:67](../src/components/composition/account/LoginButton.tsx#L67) (`<a href="/settings/characters">`) → `<Link href="/settings/characters">`
  - [IndustryJobsPanel.tsx:72](../src/features/industry-jobs/components/IndustryJobsPanel.tsx#L72) (`<a href="/settings/characters">`) → `<Link href="/settings/characters">`
- **Upgrade search prefetching for `partialPrefetching: true`**:
  - [BlueprintSearch.tsx:34](../src/features/industry-planner/components/BlueprintSearch.tsx#L34): Change `router.prefetch(hit.href)` to `router.prefetch(hit.href, { kind: 'full' })` (without `kind: 'full'`, `partialPrefetching` only fetches the App Shell, NOT the blueprint data!).
  - [GlobalSearch.tsx:72](../src/components/composition/GlobalSearch.tsx#L72): Add `router.prefetch(result.href, { kind: 'full' })` on highlighted item change.
- **Stop `src/proxy.ts` from executing on `public/` static files**: [src/proxy.ts:66](../src/proxy.ts#L66) matches `/backdrops/dark.avif`, `/icons/ccp/*.png`, `/robots.txt`, `/sitemap.xml`. Exclude static asset extensions in `matcher`, add long-lived `Cache-Control` headers for `/backdrops/*` and `/icons/ccp/*` in `next.config.ts`, and consider moving the static production CSP into `next.config.ts` `headers()` so `proxy.ts` only runs on `/sites/:id` (404 rewrite) + non-canonical hosts.

---

### Area B: Auth, Database (Neon + Drizzle), Caching, Redis & API Transport

#### B1. Fix Better Auth `customSession` Defeating `session.cookieCache` (P0 — Option A Approved)
- **Where**: [src/platform/auth/auth.ts:130-134,224-227](../src/platform/auth/auth.ts#L224-L227), [src/platform/auth/linked-characters.ts:146-172](../src/platform/auth/linked-characters.ts#L146-L172).
- **Evidence**: Production enables `cookieCache: { enabled: true, maxAge: 300 }`, but `better-auth`'s `customSession` plugin (`node_modules/better-auth/dist/plugins/custom-session/index.mjs:39-47`) **always** runs its callback even on a `cookieCache` hit. That fires an uncached Neon HTTP query (`account LEFT JOIN characters`) on **every single signed-in RSC render and API call**.
- **Chosen Fix (Option A)**: Denormalize `activeCharacterName` + `activeCharacterPortrait` directly onto the `user` row via a Drizzle migration (updated atomically in `setActiveCharacter`, `repointActiveToOldest`, and `upsertCharacterLoginIdentity`, with a backfill for existing users) and expose them via `user.additionalFields`. Remove the per-request DB query from `customSession` so `cookieCache` serves signed-in sessions with **0 DB queries and 0 Redis hops**.

#### B2. Stop Redundant Per-Request `after()` DB Chatter (P1)
- **Per-request `checkUserCharacterAuthorizations`** ([src/composition/session.ts:15](../src/composition/session.ts#L15), [character-authorization.ts:36-39](../src/composition/character-authorization.ts#L36-L39)): Fires `hasAuthorizationWork(userId)` against Neon on every signed-in request (including background polls) even though checks are 24-hourly. Gate behind an Upstash Redis key (`SET lgi:authz-checked:${userId} 1 EX 300 NX`) to cut >95% of those queries.
- **`refreshing !== 'paused'` bug** ([live-dataset-view.ts:67](../src/composition/sync/live-dataset-view.ts#L67), [owned-assets-sync.ts:67](../src/composition/sync/owned-assets-sync.ts#L67), [owned-blueprints-sync.ts:61](../src/composition/sync/owned-blueprints-sync.ts#L61)): Schedules `after()` refreshes even when `refreshing === false` (fresh!), re-querying `listLinkedCharacters` and `isDue` in Neon on every warm view. Change to `if (refreshing === true)` (matching `skills-sync.ts:64`).

#### B3. Hot Database Query, Schema & Connection Pool Fixes (P1)
- **Deduplicate `listLinkedCharacters`** ([live-dataset-view.ts:61-65](../src/composition/sync/live-dataset-view.ts#L61-L65), `skills-sync.ts`, `owned-assets-sync.ts`, `owned-blueprints-sync.ts`): Wrap in `React.cache()` or pass `linked` from the caller into `refreshDue`, cutting 2×–3× duplicate `account LEFT JOIN characters` queries per authenticated API call.
- **Unchunked 5-column `OR` chains on `esi_responses`** ([src/data/esi-store/rows.ts:55-89](../src/data/esi-store/rows.ts#L55-L89)): Replace `or(...identities.map(identityWhere))` with `WHERE (route, holder_type, holder_id, user_id, params) IN (SELECT * FROM unnest($1::text[], ...))` (constant 5 bind params + clean PK index probing).
- **Serial `3 × N` Neon HTTP loop in market-history write-behind** ([src/data/market-history/refresh-on-view.ts:104-119](../src/data/market-history/refresh-on-view.ts#L104-L119), [ingest.ts:39-89](../src/data/market-history/ingest.ts#L39-L89)): Batch upserts/deletes across all refreshed types (reducing 90 serial HTTP queries for 30 types down to 3).
- **Slim projections & history window filtering**:
  - Add a scalar-only `getScalarPrices` without the 3 JSONB depth/discount columns for valuation callers ([price-book.ts:28-32](../src/composition/board/price-book.ts#L28-L32)).
  - Filter `getStoredHistory` ([market-history/queries.ts:13-31](../src/data/market-history/queries.ts#L13-L31)) by `date >= cutoff` and normalize `sortedUniqueIds(typeIds)` before `'use cache: remote'` in `getMarketHistoryInputs` ([queries.ts:38-53](../src/data/market-history/queries.ts#L38-L53)).
- **Missing Drizzle indexes**:
  - `market_prices(updated_at)` ([market-prices/schema.ts:31-33](../src/data/market-prices/schema.ts#L31-L33)) — fixes full table scans in `getPricesFreshness` and `listStaleTypeIds`.
  - `session(expires_at)`, `session(user_id, expires_at)`, `verification(expires_at)` ([auth-schema.ts:44-59,98-110](../src/db/auth-schema.ts#L44-L59)).
  - `user(role)` ([auth-schema.ts:29-42](../src/db/auth-schema.ts#L29-L42)), `wh_statics_snapshots(status, created_at)`, `eve_types(group_id)`, `eve_groups(category_id)`, `corp_member_roles(corporation_id)`.
  - Drop redundant `blueprint_flat_materials_blueprint_idx` (prefix of PK).
- **Direct unpooled TCP pool & Upstash timer leak**:
  - Add `idle_timeout: 20` to `directClient` and `getDeletionClient()` ([src/db/index.ts:83-99](../src/db/index.ts#L83-L99)) so warm lambdas handling `after()` asset/blueprint snapshots or map revokes don't pin unpooled Neon TCP connections open.
  - Replace leaked `setTimeout` in `timeoutSignal` ([src/lib/upstash.ts:36-43](../src/lib/upstash.ts#L36-L43)) with native `AbortSignal.timeout(timeoutMs)`.
  - Rewrite `readAuthorizedMapRows` ([src/data/maps/queries.ts:127-160](../src/data/maps/queries.ts#L127-L160)) from `LEFT JOIN ... OR` to a `UNION`/CTE so Postgres uses `maps_user_id_idx` + `map_access_grantee_idx`.
- **Opt-in 30s `useNow` clock in `useLiveDataset`**: [src/components/use-live-dataset.ts:201](../src/components/use-live-dataset.ts#L201) runs `useNow(30_000)` unconditionally even for callers that never read `now` (including `PricingProvider`, `useAvailableStructures`, `useCorpStructuresLive`, `usePlannerProfile`). Make the clock opt-in.

---

### Area C: Home Dashboard (`/`) & Settings (`/settings/*`)

#### C1. Drop Unused Full `owned_assets` Scan on `/api/account/board` (P0)
- **Where**: [src/composition/board/board-view.ts:40-78,206-222](../src/composition/board/board-view.ts#L40-L78).
- **Evidence**: `getBoardForUserOnView` calls `readRaws(linked)` which executes uncached `listCharacterAssetRows(ids)` (every asset row for every linked character!) + `listCharacterAssetSyncStates(ids)`, **stalls `resolveNameBook` (`namesMs`) behind them**, and then `assembleBoard` never touches `raw.assets` (net worth comes from `net_worth_days`). This repeats on every reconcile poll!
- **Fix**: Split `readRaws` into `readBoardRaws` (sheets, skills, jobs only) vs `readValuationRaws` (used by `recordNetWorthSnapshot`), and start `resolveNameBook` as soon as `getCharacterSheets(ids)` resolves (not blocked by skills or jobs).

#### C2. Cache SDE Name-Book Lookups & Decouple Static `skillCatalog` (P1)
- **Where**: [src/composition/board/name-book.ts:15-48](../src/composition/board/name-book.ts#L15-L48), [src/data/eve-data/character-facts.ts:24,47](../src/data/eve-data/character-facts.ts#L24), [src/data/eve-data/queries.ts:104,149](../src/data/eve-data/queries.ts#L104), [board-assemble.ts:446](../src/composition/board/board-assemble.ts#L446).
- **Evidence**: `getNpcStationFacts`, `getSystemFacts`, `getTypeNames`, and `getTypeAttributesBatch` are all uncached Neon queries (with `readPlaces` running 2 sequential hops). Meanwhile, the ~450-skill static SDE `skillCatalog` is embedded into every `/api/account/board` response and Zod-validated on every poll.
- **Fix**: Wrap SDE lookups in `'use cache'; cacheLife('max'); cacheTag(SDE_CACHE_TAG)`; serve `skillCatalog` from a single cacheable static SDE endpoint (`immutable` or long `Cache-Control`) instead of bundling it inside every board fetch/poll.

#### C3. Collapse Signed-In `/` Waterfall & Code-Split Guest `/` Bundle (P1)
- **Guest bundle leakage** ([HomeSignedInBoard.tsx:5](../src/components/composition/board/HomeSignedInBoard.tsx#L5), [src/app/(site)/page.tsx:4,11](../src/app/%28site%29/page.tsx#L4-L11)): `HomeSignedInBoard` statically imports `LiveBoard` → `HomeBoardView` + all 6 dashboard sections + 668-line `board-view-model` + Zod schema; `page.tsx` statically imports `HomeBoardView` and 884-line `demo-board.ts`. Wrap `LiveBoard` in `next/dynamic(..., { loading: () => <BoardSkeleton /> })` and lazy-import `demo-board.ts` only when non-prod `?demo` is set.
- **Eliminate blank gap & hidden hero animations**: Use `<BoardSkeleton />` as `SignedInFold`'s `pendingFallback` instead of `<div className="min-h-104" />`; disable `.home-orbit` (3 infinite SVG rotations) and `.hero-bracket` (non-composited `text-shadow` repaint animation) when `HomeHero` is folded (`SignedInFold.css`).
- **Stream initial board data in RSC `<Suspense>`**: Collapse `GET /` → hydrate → `GET /api/auth/get-session` → `GET /api/account/board` into **1 request (`GET /`)** by streaming initial board data from a `<Suspense>` Server Component when signed in (preserving the instant PPR shell for guests and returning pilots).
- **Chart CLS & 30s tick waste**: Add `minHeight` reservation to `Measured` ([measured.tsx:5-22](../src/components/ui/measured.tsx#L5-L22)) so `@visx` charts don't cause 170–190px CLS and don't wait behind `ResizeObserver` to start chunk download; memoize `groupSkills`, `accountWorthSeries`, `pilotWorthSeries`, `worthShares`, and `recentJournal` against UTC day/data refs instead of 30s `now` ticks.

#### C4. Settings Optimizations (`/settings/characters` & `/settings/corporations`) (P1)
- **`/settings/characters`** ([SwitchCharacterForm.tsx:5](../src/components/composition/account/SwitchCharacterForm.tsx#L5), [UnlinkCharacterForm.tsx:12](../src/components/composition/account/UnlinkCharacterForm.tsx#L12)): Uses plain `<form method="post">` returning HTTP `303 See Other`, forcing a **full document reload** on character switch/unlink. Convert to `apiFetch` + `router.refresh()` + session sync (and pass `accountRowId` in `unlink/route.ts` to skip redundant DB lookup).
- **`/settings/corporations`** ([settings/corporations/page.tsx:16](../src/app/%28site%29/settings/corporations/page.tsx#L16), [corporations-live.tsx:64-65](../src/app/%28site%29/settings/corporations/corporations-live.tsx#L64-L65), [corp-sharing-card.tsx:41-59](../src/app/%28site%29/settings/corporations/corp-sharing-card.tsx#L41-L59)):
  1. SSR runs `getCorpStructuresFirstDraw` (fetching all structures + rigs + freshness even though `deriveCorporationsView` only displays `structures.length`, and potentially blocking SSR on live ESI affiliation/role calls), and then `useCorpStructuresLive` **unconditionally fires `GET /api/account/corp-structures`** on mount repeating the entire 4-wave pipeline!
  2. Fix: Add a lightweight summary read (counts only, no rigs/structure rows), skip immediate duplicate client fetch when SSR `initial` is fresh, and call `refreshCorpStructures()` after toggling sharing so `MembershipsCard` stops showing stale pills.

---

### Area D: Wormhole Sites (`/sites`, `/sites/[id]`, `/api/sites/*`)

#### D1. Sort the loaded Sites catalogue in the browser (P0)
- [SitesPage](../src/app/%28site%29/sites/page.tsx) previously passed a server-rendered table slot to the catalogue. React already shared one serialized copy of the 69 site details across those references.
- [SitesTable](../src/features/wormhole-sites/components/SitesTable.tsx) now reads `sort` and `dir` from the URL and updates browser history on a sort. This removes the request-time sort step and preserves expanded rows.

#### D2. Stop Global `MARKET_PRICES_TAG` `{ expire: 0 }` Cache Thrashing & N×8 Per-Site Queries (P0–P1)
- **Where**: [src/data/market-prices/refresh-on-view.ts:87](../src/data/market-prices/refresh-on-view.ts#L87), [src/lib/cache-expiry.ts:12-14](../src/lib/cache-expiry.ts#L12-L14), [src/features/wormhole-sites/queries.ts:244,257-292](../src/features/wormhole-sites/queries.ts#L244-L292), [live-prices.ts:21-24](../src/features/wormhole-sites/live-prices.ts#L21-L24).
- **Evidence**:
  1. Every on-demand price write anywhere in the app (including `/industry/[id]` refreshing Tritanium or T2 modules) calls `revalidateTag('eve:market_prices', { expire: 0 })` — synchronously hard-expiring `/sites`, all 69 `/sites/[id]` pages (including ~45+ combat/relic/data sites with **zero** live-priced resources!), and `/atlas`'s `getScannerSiteIndex()`.
  2. `getPricedSiteDetail(id)` / `getSiteDetail(id)` maintain 69 separate cache entries executing **~552–600 Neon queries** across 69 sites instead of looking up from one shared `listPricedSiteDetails()` cache (10 queries total).
  3. `overlayLivePrices` queries static SDE `eve_types` (`getTypesByIds`) on every price rebuild solely to check `!!volume`.
- **Fix**:
  - Introduce a narrow `WH_SITE_PRICES_TAG` invalidated only when written `typeId`s intersect the ~15–30 wormhole gas/ore type IDs (or use SWR `revalidateTag(tag, 'max')` since client in-view refresh updates prices live).
  - Move `liveEligible` (`!!volume`) into `assembleSiteDetails()` under `SDE_CACHE_TAG`.
  - Derive `getPricedSiteDetail(id)` from the single shared `listPricedSiteDetails()` cache (and let resource-free combat/relic/data sites depend only on `SDE_CACHE_TAG`).

#### D3. Shrink Payload by ~35–40%, Optimize Client Filtering & Fix `/sites/[id]` Prerender/Prefetch (P1–P2)
- **Trim 11 unused fields** from `SiteDetail` page props (`Npc`: `sig`, `speed`, `velocity`, `alpha`, `ehp`, `orderInWave`; `SiteDetail`: `iskPerEhp`; `SiteResource`: `orderInSite`, `iskPerM3`, `totalIsk`, `liveIsk`) — keeping full fields on `/api/sites/[id]` if external callers need them.
- **Smooth filtering & layout**: Wrap `filters.query` in `useDeferredValue`, memoize `siteCandidates`, `results`, `recent`, `TableView.Provider` value, and `sortSitesForTable`; wrap `SiteCard` in `React.memo`; precompute per-site summary fields once instead of calling `displayableResources` 3× per card; replace `stackCards.ts`'s `grid-auto-rows: 2px` + 5× `ResizeObserver` teardown/recreate with two independent CSS flex columns + `content-visibility: auto; contain-intrinsic-size: auto 180px` (and `auto 44px` on table rows); split `IconKey` out of `EwarRow.tsx` so `/sites/[id]` drops `@base-ui/react/popover`.
- **`/sites/[id]` prerender & prefetch** ([sites/[id]/page.tsx:76-94](../src/app/%28site%29/sites/%5Bid%5D/page.tsx#L76-L94), [RelatedSites.tsx:21](../src/features/wormhole-sites/components/RelatedSites.tsx#L21)): Decouple `getCachedPricesFreshness()` from `await searchParams` (isolate `searchParams` to a tiny `<BackToSitesLink>` Suspense) so `lastPriceUpdate` prerenders into static HTML; add `prefetch={true}` to the 3 `<Link>`s in `RelatedSites` so `partialPrefetching` preloads their full prerendered content.
- **Add HTTP `Cache-Control` to `/api/sites` and `/api/sites/[id]`**, and add a module-level client cache to `SiteCardWidget` ([widget.tsx:76-94](../src/features/wormhole-sites/widget.tsx#L76-L94)).

---

### Area E: Industry Workspace (`/industry`, `/industry/planner`, `/industry/[id]`, `/industry/jobs`)

#### E1. Stop Eagerly Executing Closed `StructuresDrawer` on Every `/industry*` Cold Load (P0)
- **Where**: [src/app/(site)/industry/layout.tsx:24-28](../src/app/%28site%29/industry/layout.tsx#L24-L28), [CustomStructuresContent.tsx:9-33](../src/app/%28site%29/industry/CustomStructuresContent.tsx#L9-L33), [IndustryShell.tsx:120-144](../src/components/composition/industry-workspace/IndustryShell.tsx#L120-L144).
- **Evidence**: `CustomStructuresContent` runs 4 DB queries + optional live ESI `resolveEntityNames` and streams `structureTypes`, `structureRigs`, `initialCustom`, and `initialCorps` into the RSC payload on every cold load of `/industry`, `/industry/planner`, `/industry/[id]`, and `/industry/jobs` — even when `?panel=structures` is closed (`StructuresDrawer` returns `null`). Closing the drawer also unconditionally fires `refreshAvailableStructures()` even if no edits occurred.
- **Fix**: Load structures manager data lazily when `?panel=structures` opens (client fetch / dedicated modal loader) and only call `refreshAvailableStructures()` on close if dirty.

#### E2. Eliminate Eager 8,437-System Download & Optimize Static SDE Search Indexes (P1)
- **Where**: [use-planner-profile.ts:58,106](../src/features/industry-planner/components/use-planner-profile.ts#L58), [FacilitiesPanel.tsx:154](../src/components/composition/industry-workspace/FacilitiesPanel.tsx#L154), [src/app/api/industry/{blueprints,stations,systems}/route.ts](../src/app/api/industry/systems/route.ts), [src/transport/content-etag.ts:8-12](../src/transport/content-etag.ts#L8-L12), [src/platform/search/match.ts:8-31](../src/platform/search/match.ts#L8-L31).
- **Evidence**:
  1. `/industry/[id]` (even signed-out!), `/industry`, and `StructuresManager` eagerly download `GET /api/industry/systems` (~8,437 systems, ~500–600 KB) just to display 1–10 system names/security values.
  2. All three static index endpoints (`/blueprints`, `/stations`, `/systems`) call `withContentEtag` (cloning and SHA-256 hashing the full body) **without setting `Cache-Control` or handling `If-None-Match`**, and the client runs full `z.array(z.object(...))` Zod validation over 4K–8.4K items.
  3. `rankFuzzyResults` calls `fuzzysort.single(query, rawString)` (unprepared) on every keystroke; `matchStations` runs `query.toLowerCase().split(/\s+/)` **inside the 4,000-station loop**!
- **Fix**:
  - Attach `systemName` + `systemSecurity` server-side to `/api/account/structures` and `/api/account/industry-profiles` so `/api/industry/systems` becomes 100% lazy (picker-only).
  - Serve SDE indexes on SDE-versioned immutable URLs (`Cache-Control: public, max-age=31536000, immutable`, matching `/api/universe/assets/[version]/*`) and replace array Zod decoding with zero-allocation `z.custom(...)` validators.
  - Pre-prepare targets once with `fuzzysort.prepare(name)` + `fuzzysort.go(query, prepared, { limit })`; hoist `query.toLowerCase().split(/\s+/)` outside `matchStations`.

#### E3. Flatten `/industry` & `/industry/[id]` Client Waterfalls + Fix Server Over-Fetching (P1)
- **Lift Wave-2 fetches on `/industry`** ([ProfileWorkspace.tsx:209-210](../src/components/composition/industry-workspace/ProfileWorkspace.tsx#L209-L210), [IndustryLanding.tsx:23](../src/app/%28site%29/industry/IndustryLanding.tsx#L23)): Start `useAvailableStructures` and `useSlotsLive` in Wave 1 alongside `industry-profiles` and `characters`; skip `useCorpJobsLive` when `corpEligibleCharacterIds.length === 0`.
- **Flatten `/industry/[id]` waterfalls** ([PricingProvider.tsx:86-89,375,391](../src/features/industry-planner/components/PricingProvider.tsx#L375-L391), [use-component-fee-sources.ts:54](../src/features/industry-planner/components/use-component-fee-sources.ts#L54)):
  - Start `useRefreshOnView` & `useRefreshHistoryOnView` immediately on mount (IDs are already known from `structure`) instead of waiting for `PromiseSeeder`'s `setTimeout(0)`.
  - Deduplicate `useProfileLocation` + `useComponentFeeSources` into **one** `POST /api/industry/cost-indices` call with a client TTL cache (currently fires 2 requests whenever a profile spans 2+ systems).
  - Read `industryProfile` from `localStorage` synchronously (or wait for `usePreferencesReady()`) to avoid fetching cost indices for `profiles[0]` and immediately aborting/refetching when `/api/preferences` arrives.
- **Fix `/api/account/structures` N× `targetFilterSets` duplication & uncached modifiers** ([available-structures.ts:80,97](../src/features/industry-planner/available-structures.ts#L80), [eve-data/queries.ts:403-424](../src/data/eve-data/queries.ts#L403-L424)): Hoist `targetFilterSets` once at top-level of response; wrap `getProductionModifiers` in `'use cache'` + `SDE_CACHE_TAG`.
- **Scope SQL queries for `/api/industry/owned-assets` & `/api/industry/owned-blueprints`** ([owned-assets/queries.ts:29-101](../src/features/owned-assets/queries.ts#L29-L101), [owned-blueprints/queries.ts:22-67](../src/features/owned-blueprints/queries.ts#L22-L67)): Filter by `inArray(typeId, requestedTypeIds)` in Postgres instead of loading 100% of every character's & corporation's inventory into memory (and stop caching raw decrypted corp asset JSON bodies inside `getCorpAssetSnapshot`'s `'use cache: remote'`).
- **Active Jobs (`/industry/jobs`)**: Resolve corp & installer names server-side inside `getCorpJobsForUserOnView` (eliminating the Wave-2 `POST /api/eve/names` waterfall and its 200-ID cap), cache `getTypeNameRecord` under `SDE_CACHE_TAG`, pre-parse `start_date`/`end_date` once per job (avoiding 4× `Date.parse` per job per 30s tick), and fold/virtualize large corp job lists.

#### E4. Blueprint Planner Client Math, Payload & DOM Hotspots (P1–P2)
- **Drop redundant `buildTree` from serialized `BlueprintStructure`** ([prepared-blueprints.ts:154-174](../src/features/industry-planner/prepared-blueprints.ts#L154-L174)): Serializes two full recursive copies of the BOM tree (`tree` and `buildTree`); derive `buildTree` once via `useMemo` on the client.
- **Eliminate `PricingProvider` double-render & `setOverride` no-op cascade**: Short-circuit `setOverride` ([efficiency.ts:62-68](../src/features/industry-planner/efficiency.ts#L62-L68)) when value is unchanged; derive `pricing` via `useMemo` instead of `setTimeout(..., 0)` + `setPricing`; WeakMap-cache flattened `{ recipes, ordered }` per `structure.tree` in [build-batch.ts:11-91](../src/features/industry-planner/build-batch.ts#L11-L91) (currently recomputed 3–5× per interaction).
- **Gate closed panels & lazy-mount `NodeCard` popovers**: Skip `MultibuyPanel` demand/text calculation while closed ([MultibuyPanel.tsx:45-70](../src/features/industry-planner/components/MultibuyPanel.tsx#L45-L70)); stop recomputing `ComponentDrawer` once `stack.length === 0` ([ComponentDrawer.tsx:242-256](../src/features/industry-planner/components/ComponentDrawer.tsx#L242-L256)); mount `NodeCard` popover contents lazily on click instead of instantiating 200–400 Base UI `<Popover>` trees eagerly on deep T2/Capital builds ([NodeCard.tsx:110-161](../src/features/industry-planner/components/NodeCard.tsx#L110-L161)).

---

### Area F: Atlas / Wormhole Mapper (`/atlas`, `src/mapper/**`, `convex/**`, `/api/universe/**`, `/api/maps/**`)

#### F1. Collapse the 7–9 Stage Atlas Initial Load Waterfall (P0)
- **Where**: [AtlasBound.tsx:63-78](../src/app/%28site%29/atlas/AtlasBound.tsx#L63-L78), [map-access.ts:48-82](../src/composition/map-access.ts#L48-L82), [ChainHost.tsx:12-16](../src/mapper/chain/ChainHost.tsx#L12-L16), [use-map-coverage.ts:13-30](../src/mapper/tracking/use-map-coverage.ts#L13-L30).
- **Fixes**:
  1. **Trim `AtlasBound` SSR**: Skip `loadScannerCatalogue()` when `!mapSelected` (catalogue view doesn't mount the scanner); on `/atlas?map=<id>`, defer `deletedMaps` (Trash), `grantsByMapId`, `blocksByMapId`, and their `resolveEntityNames` calls until the user opens Trash or Edit Access; don't block SSR on live ESI affiliation refreshes (`interactive: false` with background refresh).
  2. **Seed `sdeVersion` from SSR** using cached `getCachedSdeVersion()` so the browser loads `/api/universe/assets/[version]/{systems,adjacency,wormholes}` immediately from immutable HTTP disk cache (skipping the `no-store` `/api/universe/assets` manifest round-trip).
  3. **Seed Auth / Convex token from SSR** (or prefetch `/api/auth/token` early) to cut the 2-hop client `get-session` → `/api/auth/token` waterfall before Convex WSS connects.
  4. **Eliminate throwaway React Flow mount in `ChainHost.tsx:15`**: Render a lightweight placeholder while `!authed` instead of mounting an empty `<ChainSurface>` and destroying/re-mounting a brand-new React Flow instance when `authed` flips `true`.
  5. **Remove 2-step `forMap` → `coverage` Convex waterfall**: Make `api.mapTrackingLive.coverage` accept `{ mapId }` alone (it already calls `readMapTracking(ctx, mapId)` at [mapTrackingLive.ts:117](../convex/mapTrackingLive.ts#L117)) so both subscribe in parallel.

#### F2. Eliminate Full-Map Re-Render Storms, Mount Reflows & GPU Blur Jank (P0)
- **Stop O(N) re-render cascades** ([ChainLive.tsx:95,164](../src/mapper/chain/ChainLive.tsx#L95), [SignatureProvider.tsx:115-116](../src/mapper/signatures/SignatureProvider.tsx#L115-L116), [PresenceProvider.tsx:16-24](../src/mapper/tracking/PresenceProvider.tsx#L16-L24), [use-glance-mark-index.tsx:24-56](../src/mapper/signatures/use-glance-mark-index.tsx#L24-L56), [OutboundArrowProvider.tsx:26-55](../src/mapper/tracking/OutboundArrowProvider.tsx#L26-L55)):
  - Move `useTrackedCharacterTargets(mapId)` out of `ChainLive`'s root into scoped leaf consumers so pilot moves don't re-render the entire mapper tree.
  - Replace `MapPresenceContext`, `GlanceMarkIndexContext`, and `OutboundArrowContext` with keyed external stores (`useSyncExternalStore` per `systemId` / `edgeId`) so updates only re-render the 1–2 affected nodes/edges instead of all 30–100+.
  - Memoize `originLeadConnections`, `bindConnectionSetters`, and use a ref for `edges` in `ChainSurface.tsx:100-103`'s `handleEdgeMenu`.
- **Eliminate 2×N forced synchronous reflows on node mount** ([SystemNode.tsx:107-115](../src/mapper/canvas/SystemNode.tsx#L107-L115), [wormhole/host.ts:26-115](../src/mapper/canvas/wormhole/host.ts#L26-L115)):
  - Read theme tokens once at the shared canvas/painter level instead of `getComputedStyle(canvas)` per node; batch `ClassificationChip` width measurements in a single read-then-write pass.
  - Share **one** `IntersectionObserver`, one `matchMedia`, and one `visibilitychange` listener across all wormhole hosts (instead of 100× each), and size backing canvases to actual rendered dimensions.
  - Cache `ResizeObserver` dimensions in [follower-model.ts:227-244](../src/mapper/windows/follower-model.ts#L227-L244) so panning with an open node card doesn't call `offsetWidth`/`clientWidth`/`getAnimations()` on every rAF tick.
- **Restore 60fps GPU pan/zoom** ([MapWindow.tsx:161-162](../src/mapper/windows/MapWindow.tsx#L161-L162), [scanner-window-frame.css:28-29](../src/mapper/signatures/scanner-window-frame.css#L28-L29)):
  - Hide `.page-grain` on canvas (`body:has([data-map-canvas-frame])`) and remove redundant `blur(16px)` `.scanner-scroll-frost` strips inside the already-blurred scanner dock.
  - **Visual review before committing:** Test `backdrop-filter: blur(24px)` **on vs. off** (or reduced blur) on floating node summary cards during active pan/zoom in local dev so we can compare visual appearance against frame rate before locking in the styling.

#### F3. Fix Universe Assets, Duplicate Downloads & Uncached Statics (P1)
- **Replace Zod array cloning on 8,437 systems** ([api-contract.ts:170-177](../src/data/eve-data/api-contract.ts#L170-L177)): Use zero-allocation `z.custom(...)` (already done for `adjacency` right below it!).
- **Compact columnar/tuple encoding for `systems`** ([universe-assets.ts:56-119](../src/data/eve-data/universe-assets.ts#L56-L119)): Region string table + tuple rows (`[id, name, regionIdx, whClassId, sec1000, effectIdx]`), cutting wire size ~55–65% and speeding up `JSON.parse` and GC.
- **Eliminate duplicate `/api/industry/systems` download in Atlas**: Seed `systemsResource` from `universeAssetsResource` so opening `HomePrompt`, `NodeAddMenu`, or the signature system picker never downloads all 8,437 systems a second time.
- **Eliminate uncached `/api/universe/statics/[systemId]` per-click fetches** ([wh-statics/client.ts:7-12](../src/data/wh-statics/client.ts#L7-L12), [statics/[systemId]/route.ts:7-20](../src/app/api/universe/statics/%5BsystemId%5D/route.ts#L7-L20)): Bundle all ~2,600 wormhole statics (~10 KB gzipped!) into one immutable versioned asset (or add `Cache-Control` + client memory cache + O(1) `Map` lookup on server).

#### F4. Speed Up Convex Subscriptions & `/api/maps/jump` by 2–4× (P1)
- **Convex `etagLocation` invalidation storm** ([convex/characterLocationApply.ts:273-286](../convex/characterLocationApply.ts#L273-L286), [convex/mapTrackingLive.ts:59-79](../convex/mapTrackingLive.ts#L59-L79)): Move `etagLocation`/`etagShip` to a separate sync-metadata table (matching `characterLocationOnline`/`characterLocationAccess`) so ETag-only ESI churn doesn't invalidate `mapTrackingLive.forMap` for every viewer on the map.
- **Parallelize multi-alt ESI sync** ([convex/characterLocationSync.ts:103-125](../convex/characterLocationSync.ts#L103-L125)): Replace sequential `for (const characterId of inputs.trackedIds) await syncLocationCharacter(...)` with bounded concurrent `Promise.all`.
- **Slash `/api/maps/jump` from 12–15 serial hops** ([jump-resolver/resolver.ts:147-166,297-394](../src/composition/jump-resolver/resolver.ts#L329-L394), [signature-elimination/resolver.ts:66-70,144-241](../src/composition/signature-elimination/resolver.ts#L144-L241)):
  1. Move `emitAfterCommit` (`insertWhObservation`) and `reconcileWhObservations` into Next.js `after()` (skipping `reconcileWhObservations` when `deductions.length === 0`).
  2. Parallelize `resolveSignatureElimination` across `request.systemIds` with `Promise.all`.
  3. WeakMap-index `getSystemDirectory()`, `getAdjacencyGraph()`, `getWormholeCodex()`, and cached `getSystemStatics()` on the server to replace O(8,437) / O(5,400) `.find()` scans and uncached Neon statics queries with O(1) `Map.get()`.

---

### Area G: Admin Console (`/admin/*`) & Static Content (`/changelog`, `/contact`, `/legal`)

- **Cache Admin JSONB telemetry queries (P1)**: Wrap range-keyed `usage_logs` aggregations (`getCapabilityLatency`, `getCapabilityOutcomeStats`, `getEsiClientErrors`, `getEngagement`, `getPageViewRankings` in [sli-breakdown.ts](../src/data/telemetry/sli-breakdown.ts), [engagement.ts](../src/data/telemetry/engagement.ts)) in `'use cache: remote'` with `cacheLife({ revalidate: 60, expire: 300 })`, and merge `getEsiClientErrors` into `getCapabilityOutcomeStats` to avoid scanning `action = 'capability_outcome'` 3× per page.
- **Fix Admin `AudienceCard` waterfall & user search join (P2)**: Use `getLatestReportDateShared` + single combined `getSearchTrendShared` span in [AudienceCard.tsx:21-29](../src/app/%28site%29/admin/AudienceCard.tsx#L21-L29); replace correlated `NOT EXISTS` in `oldestEveAccountJoin()` ([admin-users.ts:51-73](../src/platform/auth/admin-users.ts#L51-L73)) with `LEFT JOIN LATERAL`; add `loading` skeletons to dynamic Visx charts ([admin/charts.tsx:12-25](../src/app/%28site%29/admin/charts.tsx#L12-L25)); replace bare `<LoadingLabel />` in `AdminLayout` with a console skeleton.
- **Static Content (`/changelog`, `/contact`, `/legal`)**: Already cleanly structured (`'use cache'; cacheLife('max')` + `generateStaticParams` + Server Components). Fixing **A1** (`ConvexClientProvider`), **A2** (`NavServerStatus` + `AnnouncementSlot`), **A3** (`JetBrains_Mono`), and **A4** (`.page-backdrop` + route-split CSS) makes these pages instant, edge-cached static HTML with minimal JS/GPU overhead.

---

## 4. Phased Implementation Plan

Each wave is structured to keep PRs focused, reviewable, and fully compliant with `.fallowrc.json` boundaries, complexity/CRAP gates, and `scripts/assert-route-classification.mjs`.

```mermaid
flowchart LR
    W1["Wave 1<br/>Quick Wins"] --> W2["Wave 2: Auth, DB &<br/>Caching Core"]
    W2 --> W3["Wave 3: Next.js 16.5 &<br/>Waterfall Elimination"]
    W3 --> W4["Wave 4: Atlas 60fps &<br/>Industry Engine"]
```

### Wave 1 — Surgical Quick Wins

Implemented in [PR #801](https://github.com/StorminRH/lgi-tools/pull/801) against `development`.

- [x] Split board reads from net-worth valuation. Start name resolution as soon as character sheets arrive.
- [x] Use the variable JetBrains Mono font.
- [x] Move `ConvexClientProvider` to the [Atlas layout](../src/app/%28site%29/atlas/layout.tsx).
- [x] Schedule background refreshes only when `refreshing === true` for live datasets, owned assets and owned blueprints.
- [x] Remove `SitesTableFromUrl` and sort the loaded catalogue in the browser.
- [x] Convert the three account navigation links to `Link`. Fully prefetch highlighted search destinations and related sites.
- [x] Skip public assets in the proxy, cache backdrops and CCP icons, and compress the logo.
- [x] Use native Upstash timeouts, release idle direct database connections after 20 seconds, limit 30-second clocks to the board and jobs views, and skip unchanged efficiency overrides.
- [x] Load feedback, the live board and demo data on demand. Show the board skeleton while a returning session resolves and pause hidden hero animations.
- [x] Stop backdrop drift, use a static WebP grain tile and hide it over the Atlas canvas. The card blur comparison remains in Wave 4.

#### Local results

- Board views read five roster datasets instead of seven. Database tests confirmed that neither asset query runs and that name lookups can start while skills are still loading.
- Sorting and pressing Back in Chromium made zero document or RSC requests. Embedded Flight scripts on a warm development load of `/sites` went from 324,090 to 321,289 bytes.
- Signed-in cold visits to Sites made zero Convex token requests and opened zero sockets. Atlas opened one socket. Leaving Atlas cleared authentication and kept the socket available for reuse.
- Total font preloads stayed at six. The JetBrains Mono Latin file grew from 31,340 to 40,480 bytes. The logo fell from 3,947,696 to 1,808,356 bytes at its original dimensions.

### Wave 2 — Auth, Database, Caching & Server Offloading

Implemented on top of [PR #801](https://github.com/StorminRH/lgi-tools/pull/801).

- [x] **Remove the per-request Neon read from Better Auth sessions (Option A)**: The active character's name and portrait now live on `user`. The migration backfills them. Sign-in, character switches, unlinks and the five-minute authorization check keep them current. Resolving a session from the cookie cache reads neither Neon nor Redis. Admin routes still confirm the role in Neon.
- [x] **Gate `checkUserCharacterAuthorizations`** behind a five-minute Redis cooldown, so the check after each signed-in response costs one Redis call and reaches Neon once per user per window. Each view lists linked characters once and passes the list to its refresh check. `React.cache()` was not used because it does not memoize in route handlers or `after()`.
- [x] **Database migration and query hardening**: Add the missing indexes, look up stored ESI rows with `unnest(...)`, write market history in one batch, add `getScalarPrices`, limit `getStoredHistory` to its 90-day window and rewrite `readAuthorizedMapRows` as a `UNION`.
- [x] **Scope wormhole site prices** to `WH_SITE_PRICES_TAG`. `getPricedSiteDetail(id)` reads the shared `listPricedSiteDetails()` catalogue, and `liveEligible` is part of the SDE-cached site data.
- [x] **Add missing caching**: Cache the station, system, type name, dogma and production modifier lookups until the next SDE. Share market history inputs whatever order their ids arrive in. Share admin statistics for 60 seconds and derive the ESI 4xx figures from the outcome read instead of a second scan. Send `Cache-Control` on `/api/sites*`. Serve the skill catalogue from a static `/api/eve/skill-catalog`.
- [x] **Versioned catalogues**. Completed with Waves 3 and 4. The public shell seeds content digests for blueprints, stations, systems and skills. Matching URLs are immutable for a year. Missing and stale hints fall back to the original endpoints.
- [x] **Scope the owned assets and blueprints queries** to the requested types, send `targetFilterSets` once per `/api/account/structures` answer and name corporations and installers in `/api/account/corp-industry-jobs`.

#### Local results

- The skill catalogue is 30,269 bytes of JSON (5,838 gzipped) for 513 skills. It was part of every board answer and poll. It became a separate request in Wave 2. Seeded pages now request it by content digest.
- One query now reads the requested blueprint types for all of a viewer's characters. Before, every character's full list was read separately.
- The migration applied to the local database, and `drizzle-kit generate` finds no schema drift. These changes have not been measured against production-sized data.

### Wave 3 — Public pages and signed-in data

- [x] **Public pages**. The TQ chip reads a public status endpoint with a 30-second TTL. An unknown response bypasses caching and the chip retries. Opening the panel starts the separate details read. The browser handles announcement expiry. The route guard expects static contact, legal, changelog, each published changelog detail, card preview, widget preview, Sites and empty planner pages. Next.js also builds a partial shell for unknown changelog slugs. The guard checks that shell separately.
- [x] **Compiler and imports**. Enable the React compiler, the Turbopack Rust compiler and package import optimization for the graph and chart libraries.
- [x] **Shell**. Load route-specific styles with the routes, including styles needed by direct guide visits. Load the site search index on focus or first query.
- [x] **Industry**. Opening the structures manager loads its private data. The server supplies system labels and security. Start independent job and price reads early, combine overlapping cost index requests and fold large jobs lists.
- [x] **Home**. Stream the first board in a separate Suspense boundary. Match its owner and freshness before reuse. Session verification and overdue dataset refreshes still run independently. Reserve chart height and preload chart code.
- [x] **Settings**. Switch and unlink characters in place, retaining native form submissions. Return counts for corporation summaries and synchronize membership pills after changes. Only refreshing summaries and unverified affiliations need an immediate follow-up.
- [x] **Sites**. Separate guide freshness from search parameters. Remove 11 unused page fields while retaining the public API. Defer filtering and keep keyed cards in sorted keyboard order. A shared observer positions the two independent columns from delivered heights. Widget requests share in-flight reads and respect the browser’s original 60-second cache window.
- [x] **Admin**. Share the audience query, bound the oldest-character join and reserve space while the admin gate and charts load.

### Wave 4 — Atlas, search and planner runtime

- [x] **Atlas load**. Skip scanner data on the catalogue. Selected maps defer trash, access lists and name lookups. Keep authorization checks in the request, including an expired affiliation check where applicable. Seed universe and static versions, overlap token minting with session resolution, and start the map and coverage subscriptions together. Show a placeholder before the first real canvas mount.
- [x] **Canvas**. Subscribe to presence, marks and arrows by key, isolate pilot movements, batch chip measurements, share observer and theme work, cache follower dimensions and remove redundant scanner frost.
- [x] **Visual comparison**. Keep the 24px summary card blur. In a local 60-system React Flow fixture with a moving MapWindow and sample summary text, labels behind the card became visible in Chromium without blur. Across two passes per setting, median frame intervals stayed at 16.7 ms in Chromium and 14 ms in WebKit. The respective p95 values were 16.7–16.8 ms and 25 ms. These are local frame callbacks during scripted drags. They do not establish live map frame rates.
- [x] **Assets and search**. Validate catalogue arrays in place. Encode directory rows as tuples with a shared region table and full security precision. Reuse Atlas systems in search. Bundle promoted statics, check their version on demand after a minute and prepare fuzzy targets once per index. Retain compatibility routes for open tabs.
- [x] **Tracking and jumps**. Isolate ETags from viewer documents at the cost of one extra metadata read per fully tracked pilot on cold sync. Poll up to three pilots at a time. Index geography and resolve both systems concurrently from one current statics read. Keep observation writes in order before returning. A deferred write could race a pilot correction and overwrite it. Moving those writes to `after()` needs a revision guard that also handles deletion.
- [x] **Planner**. Derive the display tree locally, remove timer renders from pricing, cache flattened bill-of-materials graphs, defer closed panel calculations and mount detail popovers on demand. Preferences subscribe per key.

---

## 5. Measurement & Guardrails

- **Before/After Benchmarks**:
  - **Real User & Lab Metrics**: Vercel Speed Insights (`TTFB`, `LCP`, `INP`, `CLS`), `/admin/health` `capability_outcome` p95 latency, and `BoardMetrics` (`rosterMs`, `datasetsMs`, `namesMs`, `historyMs`, `freshnessMs`).
  - **Build & Route Guards**: After any layout/PPR change, verify `scripts/route-classification.json` updates in CI (do not run production builds locally per `AGENTS.md`).
  - **Quality Gates**: Every implementation PR runs `pnpm check` (or `pnpm verify` when needed) via `test-runner`, keeping Fallow boundaries, complexity, and CRAP gates green without overrides or suppressions.
