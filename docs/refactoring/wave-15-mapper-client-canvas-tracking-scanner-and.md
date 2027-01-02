# Wave 15: Mapper client: canvas, tracking, scanner and authoring

[All waves](README.md#roadmap) · [Merged PR #683](https://github.com/StorminRH/lgi-tools/pull/683) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-15-mapper-client-canvas-tracking-scanner-and.md)

<a id="p307"></a>

## P307: Delete dead camera flight state and collapse mapper camera-fit, window and edge pass-throughs

- **Status:** [x] done
- **Depends on:** —

<a id="p308"></a>

## P308: Pass kernel positions straight to reconcileChain and trim stub-layout and syncNodes duplication

- **Status:** [x] done
- **Depends on:** —

<a id="p309"></a>

## P309: Share one tree-link claim between map edge drawing and the layout crossing report

- **Status:** [x] done
- **Depends on:** —

<a id="p310"></a>

## P310: Hoist compass ring-slot arithmetic per ring and make compassKernel async

- **Status:** [x] done
- **Depends on:** —

<a id="p055"></a>

## P055: Declare the measured-node shape once in edge-geometry and pass React Flow internal nodes to it directly for camera focus

- **Status:** [x] done
- **Depends on:** —

<a id="p109"></a>

## P109: Merge pointOnRayAtRadius and leader-path's toward into one pointToward in src/mapper/lib/geometry.ts, with shared Point and Box types; leave layout trig and coordinate-space types alone

- **Status:** [x] done
- **Depends on:** [P055](#p055)

<a id="p111"></a>

## P111: Extract a frame coalescer and guarded size observer into src/mapper/lib

- **Status:** [x] done
- **Depends on:** [P109](#p109)

<a id="p044"></a>

## P044: Add one commit-time style-ref hook for CSS custom properties (ui zone)

- **Status:** [x] done
- **Depends on:** [P277](wave-01-quick-wins-delete-dead-code-fix-small.md#p277)

<a id="p051"></a>

## P051: Move the open-popup check to ui and share one Escape-dismiss hook between the board and the mapper

- **Status:** [x] done
- **Depends on:** —

<a id="p027"></a>

## P027: Drive the dev dial panel from dial tables with one clamped commit helper

- **Status:** [x] done
- **Depends on:** —

<a id="p217"></a>

## P217: Decode ConvexError payloads in one helper and route every setTracking call through one failure path

- **Status:** [x] done
- **Depends on:** —

<a id="p028"></a>

## P028: Route HomePrompt's tracking portraits through the trackable roster, a shared toggle hook and CharacterPortraitPicker

- **Status:** [x] done
- **Depends on:** [P217](#p217), [P059](wave-01-quick-wins-delete-dead-code-fix-small.md#p059)

<a id="p038"></a>

## P038: Render HomePrompt's tracking portraits with CharacterPortraitPicker and share TrackingControls' tracking toggle

- **Status:** [x] already done (see commit)
- **Depends on:** [P028](#p028)

<a id="p029"></a>

## P029: Extract SystemTerminalSearch for the mapper's system pickers and stop NodeAddMenu offering a self-loop

- **Status:** [x] done
- **Depends on:** [P028](#p028)

<a id="p269"></a>

## P269: Derive HomePrompt's current system from dockCharacters and resolvePasteTarget

- **Status:** [x] done
- **Depends on:** [P028](#p028)

<a id="p032"></a>

## P032: Resolve Friendlies names through useCharacterIdentities and share the tracked-character row content between the dock picker and the scanner prompt

- **Status:** [x] done
- **Depends on:** [P075](wave-12-market-data-search-and-client-data-reads.md#p075)

<a id="p033"></a>

## P033: Extract a MapPromptCard shell for the scanner prompt rail and give every prompt group semantics

- **Status:** [x] done
- **Depends on:** [P032](#p032)

<a id="p030"></a>

## P030: Move wormhole field labels into one module, give OptionalSelectField a children slot for mass/life/leads, and add a memoised useWormholeTypeSearch

- **Status:** [x] done
- **Depends on:** —

<a id="p092"></a>

## P092: Single-source the wormhole connection labels in mapper/authoring, share one leads readout, and fold the twin scanner selects

- **Status:** [x] done
- **Depends on:** [P030](#p030)

<a id="p031"></a>

## P031: Extract a controlled ScannerCombo shell, a shared wormhole combo-item mapper and class chip, and one ScannerOptionalSelect for scanner mass and life

- **Status:** [x] done
- **Depends on:** [P030](#p030), [P092](#p092), [P039](wave-07-ui-kit-primitives-src-components-ui.md#p039)

<a id="p139"></a>

## P139: Grow signature-toast.ts into signature-removal.ts with removeSignaturesWithUndo/restoreSignaturesAndInvalidate and route the missing-flow, stub and event-log paths through it

- **Status:** [x] done
- **Depends on:** —

<a id="p298"></a>

## P298: Make a scanner row's open action the ScannerPanelTarget and remove the dead trigger/clientX/clientY plumbing

- **Status:** [x] done
- **Depends on:** [P072](wave-13-industry-planner-and-wormhole-sites-verticals.md#p072)

<a id="p218"></a>

## P218: Factor the connection-query and loaded-page helpers inside optimistic-authoring.ts, and make branch restore patch unresolved holes too

- **Status:** [x] done
- **Depends on:** [P082](wave-06-config-env-ids-and-shared-domain-vocabularies.md#p082), [P329](wave-06-config-env-ids-and-shared-domain-vocabularies.md#p329), [P262](wave-06-config-env-ids-and-shared-domain-vocabularies.md#p262), [P139](#p139)
