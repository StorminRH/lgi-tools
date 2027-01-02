# Wave 8: Charts, images and board/workspace adoption

[All waves](README.md#roadmap) · [Merged PR #674](https://github.com/StorminRH/lgi-tools/pull/674) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-08-charts-images-and-board-workspace-adoption.md)

<a id="p004"></a>

## P004: Build TrendChart and AnnotatedDailyChart on TimeSeriesFrame and delete chart/line-chart.tsx

- **Status:** [x] done
- **Depends on:** —

<a id="p037"></a>

## P037: Extract a gap-aware BandSeries and a shared band-chart margin for SplitAxisChart and StackedAreaChart

- **Status:** [x] done
- **Depends on:** [P004](#p004)

<a id="p317"></a>

## P317: Retire the vestigial sparkline module: ChartTone in tones, tests on chart-geometry, cssom tooltip into chart/

- **Status:** [x] done
- **Depends on:** [P004](#p004), [P037](#p037)

<a id="p318"></a>

## P318: Use paddedDomain in board-view-model, add one year-dropping date helper, and export readyData and the missing board data types

- **Status:** [x] done
- **Depends on:** [P317](#p317), [P089](wave-04-formatting-dates-and-names-have-one-home.md#p089)

<a id="p008"></a>

## P008: Route every EVE image URL through lib/eve-image (eveImageSrc) and promote EntityLogo to src/components/entity-logo.tsx as the corp/alliance counterpart of CharacterPortrait

- **Status:** [x] done
- **Depends on:** —

<a id="p009"></a>

## P009: Derive TypeIcon's fallback monogram with initials() and make its size a typed union that includes 30

- **Status:** [x] done
- **Depends on:** [P008](#p008)

<a id="p012"></a>

## P012: Derive the linked-character health label once in platform/auth and render admin character portraits with CharacterPortrait

- **Status:** [x] done
- **Depends on:** [P008](#p008)

<a id="p010"></a>

## P010: Move the security formatter beside the security bands, add SecurityStatus/SystemWithSecurity, and resolve systems by id through one useSystemsById hook

- **Status:** [x] done
- **Depends on:** —

<a id="p011"></a>

## P011: Reuse FacilitySubline in StructureRow, share the placeholder tile, export the structure source groups, and build facility keys with facilityKey

- **Status:** [x] done
- **Depends on:** [P010](#p010)

<a id="p183"></a>

## P183: Derive owned-structure security classes through getSystemFacts

- **Status:** [x] done
- **Depends on:** [P010](#p010)

<a id="p003"></a>

## P003: Share the focus-board rail, grids and view-model helpers between the home board and the industry workspace

- **Status:** [x] done
- **Depends on:** [P018](wave-07-ui-kit-primitives-src-components-ui.md#p018)

<a id="p005"></a>

## P005: Extract a ui ActionForm (plus a client ConfirmActionForm) for hidden-field POST buttons and fix the disabled-reason drift

- **Status:** [x] done
- **Depends on:** —

<a id="p062"></a>

## P062: Share one StatusLevel tone module between EveStatusPanel and admin, keeping each surface's plain colour

- **Status:** [x] done
- **Depends on:** —

<a id="p067"></a>

## P067: Add signOutAndLeave(target) and startEveSignIn(callbackURL) in platform/auth; migrate the four finally-style sign-outs and three EVE sign-ins

- **Status:** [x] done
- **Depends on:** —

<a id="p271"></a>

## P271: Route the industry and site detail pages through buildPageMetadata (with a route-image mode) and loadNumericRouteEntity

- **Status:** [x] done
- **Depends on:** [P247](wave-06-config-env-ids-and-shared-domain-vocabularies.md#p247)
