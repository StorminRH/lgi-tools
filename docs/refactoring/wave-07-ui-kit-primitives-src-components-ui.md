# Wave 7: UI kit primitives (src/components/ui)

[All waves](README.md#roadmap) · [Merged PR #672](https://github.com/StorminRH/lgi-tools/pull/672) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-07-ui-kit-primitives-src-components-ui.md)

<a id="p319"></a>

## P319: Remove the single-value tone variants from Menu, PointerMenu, NavigationMenu, Dialog and SegmentedControl, and split ChipToggle into ChipToggle and ToggleRow

- **Status:** [x] done
- **Depends on:** —

<a id="p022"></a>

## P022: Delete Chip, render every tinted label with Pill, and build ChipToggle on pillVariants

- **Status:** [x] done
- **Depends on:** [P319](#p319)

<a id="p041"></a>

## P041: Draw every check and close mark with ui/icons CheckIcon and CloseIcon

- **Status:** [x] done
- **Depends on:** —

<a id="p053"></a>

## P053: Route the ui chip glass through a globals.css glass-chip utility and the --glass-* knobs

- **Status:** [x] done
- **Depends on:** —

<a id="p001"></a>

## P001: Complete the ui/dialog kit (DialogBody, DialogFooter, DialogCloseButton, closeDisabled, displayTitle) and route hand-built dialog chrome through it

- **Status:** [x] done
- **Depends on:** [P319](#p319), [P041](#p041)

<a id="p019"></a>

## P019: Portal every Base UI popup into the enclosing dialog, and share the pop-in transition

- **Status:** [x] done
- **Depends on:** —

<a id="p021"></a>

## P021: Give Checkbox and Switch a visible-label row, and let the existing Field label Select and PercentInput

- **Status:** [x] done
- **Depends on:** —

<a id="p006"></a>

## P006: Export CollapsibleChevron from ui/collapsible and make it the only data-chevron owner (fixes 4 missing aria-hidden)

- **Status:** [x] done
- **Depends on:** —

<a id="p018"></a>

## P018: Make Skeleton decorative unless labelled, and add a SkeletonGroup status region for composite fallbacks

- **Status:** [x] done
- **Depends on:** —

<a id="p020"></a>

## P020: Render SegmentedControl's link mode with next/link and drop Pagination's unused href mode

- **Status:** [x] done
- **Depends on:** —

<a id="p007"></a>

## P007: Promote KpiHelp to ui/help-popover.tsx as HelpPopover and replace NetWorthHelp and the AccountDangerZone (?) trigger

- **Status:** [x] done
- **Depends on:** —

<a id="p016"></a>

## P016: Move StatFigure to ui and replace ComponentDrawer's private Stat and AttributesSection's inline copy with it

- **Status:** [x] done
- **Depends on:** —

<a id="p002"></a>

## P002: Promote board SectionPanel to ui and use it for the 40 hand-built Card + SectionHeader cards

- **Status:** [x] done
- **Depends on:** —

<a id="p017"></a>

## P017: Expose SectionBody's note as SectionNote for board and workspace panels, and use EmptyState and LoadingLabel where they are bypassed

- **Status:** [x] done
- **Depends on:** [P002](#p002)

<a id="p034"></a>

## P034: Move CardLink to ui, add ui ExternalLink and an inlineLink class, and make MultiplesCell children optional

- **Status:** [x] done
- **Depends on:** —

<a id="p036"></a>

## P036: Render the admin GSC top-term lists with DistributionBars plus a new subline field

- **Status:** [x] already done (see commit)
- **Depends on:** —

<a id="p023"></a>

## P023: Extract SwitcherMenu and a shared float icon trigger for the profile and map switchers

- **Status:** [x] done
- **Depends on:** —

<a id="p057"></a>

## P057: Move the document-wide view-transition reduced-motion rule to globals.css and share the board/industry view-transition fade keyframes

- **Status:** [x] done
- **Depends on:** —

<a id="p039"></a>

## P039: Standardise search-field picks on Base UI's item-press change with one ui helper, and drop the redundant input attributes

- **Status:** [x] done
- **Depends on:** —

<a id="p123"></a>

## P123: Route tool-nav activation and page-settings resolution through sectionMatches

- **Status:** [x] done
- **Depends on:** —

<a id="p320"></a>

## P320: Use lib/section-path for every route-segment match, add a longest-match helper, and merge the telemetry payload helper into the client

- **Status:** [x] done
- **Depends on:** [P123](#p123), [P066](wave-03-src-lib-primitives-collections-math-async.md#p066)

<a id="p024"></a>

## P024: Add NavRailLayout beside NavRailFrame and one longest-prefix matchSection in lib/section-path

- **Status:** [x] done
- **Depends on:** [P123](#p123)

<a id="p013"></a>

## P013: Extract PreferenceControl, the MenuControlModel-bound control, and use it in the settings page and the page menu

- **Status:** [x] done
- **Depends on:** [P128](wave-03-src-lib-primitives-collections-math-async.md#p128)

<a id="p015"></a>

## P015: Extract a StatusPanel for the error and 404 route states, and use LoadFailed for the map catalogue failure

- **Status:** [x] done
- **Depends on:** —

<a id="p043"></a>

## P043: Share one static Base Dialog stub for markup tests and drop redundant Button stubs

- **Status:** [x] done
- **Depends on:** [P001](#p001)

<a id="p056"></a>

## P056: Move the confirm gate next to ConfirmDialog in ui with a retained target, and adopt it for the map confirmations (drop useAsyncAction)

- **Status:** [x] done
- **Depends on:** [P001](#p001)
