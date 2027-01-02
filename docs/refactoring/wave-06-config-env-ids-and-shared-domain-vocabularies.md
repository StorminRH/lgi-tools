# Wave 6: Config, env, ids and shared domain vocabularies

[All waves](README.md#roadmap) · [Merged PR #666](https://github.com/StorminRH/lgi-tools/pull/666) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-06-config-env-ids-and-shared-domain-vocabularies.md)

<a id="p134"></a>

## P134: Own the public Convex URL in one config-zone reader and fix SITE_URL's empty-string fallback

- **Status:** [x] done
- **Depends on:** —

<a id="p209"></a>

## P209: Give the 'Convex is not configured' check one owner and report the door's reason

- **Status:** [x] done
- **Depends on:** [P134](#p134)

<a id="p210"></a>

## P210: Share one runtime-portable bearerMatches between Next and Convex, and make Convex answer 500 when its service secret is unset

- **Status:** [x] done
- **Depends on:** —

<a id="p211"></a>

## P211: Read SITE_URL through one Convex reader and CONVEX_SERVICE_SECRET through readEnv, then lint convex for raw env reads

- **Status:** [x] done
- **Depends on:** [P210](#p210), [P134](#p134)

<a id="p212"></a>

## P212: Fetch system statics from Convex through the service-client with the systemStaticsEndpoint contract

- **Status:** [x] done
- **Depends on:** [P211](#p211)

<a id="p247"></a>

## P247: Add src/lib/id-schemas.ts (positive id, int4 id, path id) and bound the int4 reads that currently 500

- **Status:** [x] done
- **Depends on:** —

<a id="p248"></a>

## P248: Validate public map ids as UUIDs in data/maps/api-contract.ts; optionally share the owned-row text-id bound

- **Status:** [x] done
- **Depends on:** —

<a id="p187"></a>

## P187: Move EVE_SCOPES into src/config/eve-scopes.ts with an EveScope type, type every sync scope list against it, and gloss every requested scope

- **Status:** [x] done
- **Depends on:** —

<a id="p350"></a>

## P350: Turn corp-context-sync.test.ts into a table-driven EVE_SCOPES membership test for every sync scope set, then delete the scope pins

- **Status:** [x] done
- **Depends on:** [P187](#p187)

<a id="p186"></a>

## P186: Replace the ten canSyncX copies with one hasScopes predicate in src/lib and one scopeHolderOf projection in platform/auth

- **Status:** [x] done
- **Depends on:** [P187](#p187)

<a id="p252"></a>

## P252: Export a syncEligibility projection from scope-health and use it wherever the canSync input is built

- **Status:** [x] already done (see commit)
- **Depends on:** [P186](#p186), [P303](wave-01-quick-wins-delete-dead-code-fix-small.md#p303)

<a id="p258"></a>

## P258: Add one unnamed-entity fallback label helper and define the ESI owner-type vocabulary once in platform/owner-sync

- **Status:** [x] done
- **Depends on:** [P094](wave-04-formatting-dates-and-names-have-one-home.md#p094)

<a id="p260"></a>

## P260: Reuse the existing CostBasis, modifier-kind, roman-level, map-create-role and admin-query vocabularies instead of restating them

- **Status:** [x] done
- **Depends on:** —

<a id="p266"></a>

## P266: Name the 'attributable (non-K162) wormhole type code' predicate once in wormhole-contract

- **Status:** [x] done
- **Depends on:** —

<a id="p265"></a>

## P265: Parse PercentInput drafts with one grammar and name the 99% entered-bonus bound

- **Status:** [x] done
- **Depends on:** —

<a id="p262"></a>

## P262: Use ConnectionDoorSide and a CONNECTION_DOOR_SIDES tuple instead of 36 inline 'from' | 'to' unions and the ConnectionDoor alias

- **Status:** [x] done
- **Depends on:** —

<a id="p261"></a>

## P261: Derive Convex TS types from their validators and build every enum validator from its data-zone tuple

- **Status:** [x] done
- **Depends on:** [P262](#p262)

<a id="p124"></a>

## P124: Give the wormhole codex one code index (lowest typeId wins, conflicts exposed) shared by client, hole-matching, emission and the eliminator

- **Status:** [x] done
- **Depends on:** —

<a id="p125"></a>

## P125: Share the system-code-set comparison between wh-statics diff and cross-check

- **Status:** [x] done
- **Depends on:** —

<a id="p082"></a>

## P082: Anchor the typed lifetime ceiling on firstSeenAt through one connection-lifetime helper, make isCodexSizeLocked a type guard, and reuse staticClassForCode

- **Status:** [x] done
- **Depends on:** [P124](#p124), [P266](#p266)

<a id="p329"></a>

## P329: Make deathWindowFrom the single death-window constructor (mapper optimistic args, convex validation) and delete test-only data wrappers

- **Status:** [x] done
- **Depends on:** [P082](#p082)
