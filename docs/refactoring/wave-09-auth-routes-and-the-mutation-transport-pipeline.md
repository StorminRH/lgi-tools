# Wave 9: Auth, routes and the mutation/transport pipeline

[All waves](README.md#roadmap) · [Merged PR #676](https://github.com/StorminRH/lgi-tools/pull/676) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-09-auth-routes-and-the-mutation-transport-pipeline.md)

<a id="p251"></a>

## P251: Make parseFormBody take a field list and own the form-field failure

- **Status:** [x] done
- **Depends on:** —

<a id="p141"></a>

## P141: Move the four admin form routes, account/delete and feedback onto runMutationRoute; delete adminMutationGate and checkAdminMutation

- **Status:** [x] done
- **Depends on:** —

<a id="p146"></a>

## P146: Add a seeOther 303 helper in transport that stashes the failure for capability telemetry, and use it in all eight form-post routes

- **Status:** [x] done
- **Depends on:** [P251](#p251)

<a id="p167"></a>

## P167: Parse SUPERADMIN_CHARACTER_ID once and keep one admin predicate in platform/auth

- **Status:** [x] done
- **Depends on:** —

<a id="p254"></a>

## P254: Add requireSessionPage and a typed auth_error vocabulary so login_required shows a notice

- **Status:** [x] done
- **Depends on:** [P167](#p167)

<a id="p255"></a>

## P255: Resolve query-string notices with one own-key typed resolver and type each flow's notice codes

- **Status:** [x] done
- **Depends on:** [P146](#p146), [P254](#p254)

<a id="p256"></a>

## P256: Share the not_linked failure, make setActiveCharacter ownership-checked, and use accountBelongsToUser where only membership is asked

- **Status:** [x] done
- **Depends on:** [P255](#p255)

<a id="p250"></a>

## P250: Check runMutationRoute stage failures against the endpoint contract, and derive status only where it varies

- **Status:** [x] done
- **Depends on:** [P142](wave-01-quick-wins-delete-dead-code-fix-small.md#p142), [P141](#p141)

<a id="p306"></a>

## P306: Collapse pass-through helpers in platform (scoreboard dispatch, token reflection, auth form schemas, rate-limit preflight)

- **Status:** [x] done
- **Depends on:** [P142](wave-01-quick-wins-delete-dead-code-fix-small.md#p142), [P136](wave-01-quick-wins-delete-dead-code-fix-small.md#p136)

<a id="p143"></a>

## P143: Key measureOwnedDataRead by the endpoint contract, measure corp-structures, and guard every OnView route

- **Status:** [x] done
- **Depends on:** —

<a id="p160"></a>

## P160: Rebuild measureOwnedDataRead on observeCostPromise with a result-metadata hook

- **Status:** [x] done
- **Depends on:** [P143](#p143)

<a id="p153"></a>

## P153: Serve the three versioned universe-asset routes from one versionedAssetRoute shell parsed with endpoint.params, and teach the route-contract test the shell

- **Status:** [x] done
- **Depends on:** —

<a id="p149"></a>

## P149: Generalise loadSection into readOr(message, load, fallback) for app-zone degrade reads and use it in AtlasBound and jobCharacterIds

- **Status:** [x] done
- **Depends on:** —

<a id="p068"></a>

## P068: Add isCurrentReadIdentity and sameReadIdentity to platform/auth/read-identity and replace the hand-written staleness guards

- **Status:** [x] done
- **Depends on:** —

<a id="p337"></a>

## P337: Read the EVE SSO client credentials inside eve-sso's token-request builder and drop clientId/clientSecret from the three token inputs

- **Status:** [x] done
- **Depends on:** —

<a id="p222"></a>

## P222: Reuse the eve-account-shared predicates, import EVE_PROVIDER_ID only from @/lib/eve-provider, and add signInWithEve beside startCharacterLink

- **Status:** [x] done
- **Depends on:** [P067](wave-08-charts-images-and-board-workspace-adoption.md#p067)

<a id="p257"></a>

## P257: Route linked-account-to-characterId conversions through parseLinkedAccountId and one ids helper

- **Status:** [x] done
- **Depends on:** [P222](#p222)

<a id="p176"></a>

## P176: Resolve every guard through getFullSession, reuse the get-session response for the background check, and coalesce the opportunistic affiliation drain

- **Status:** [x] done
- **Depends on:** [P287](wave-01-quick-wins-delete-dead-code-fix-small.md#p287), [P167](#p167)

<a id="p161"></a>

## P161: Route user unlink, admin unlink and reassign through one unlinkCharacter that ends in reconcileAfterCharacterRemoval

- **Status:** [x] done
- **Depends on:** [P141](#p141), [P146](#p146), [P256](#p256), [P257](#p257)
