# Wave 4: Formatting, dates and names have one home

[All waves](README.md#roadmap) · [Merged PR #661](https://github.com/StorminRH/lgi-tools/pull/661) · [Original proposals](https://github.com/StorminRH/lgi-tools/blob/5a3467c7c4045a0f08ea6eabe102ec8c6c0434e9/docs/refactoring/wave-04-formatting-dates-and-names-have-one-home.md)

<a id="p088"></a>

## P088: Fix formatRelativeTime's 28-29 day '0mo ago' bug and route the compact elapsed-age ladders through one lib formatter

- **Status:** [x] done
- **Depends on:** —

<a id="p107"></a>

## P107: Make lib/iso-date.ts the home for UTC day math (isoDay, isoDayNumber, isoDayFromNumber, isoDayStartMs, isUtcWeekend, daysBefore, DAY_MS/HOUR_MS) and delete the private copies

- **Status:** [x] done
- **Depends on:** —

<a id="p089"></a>

## P089: Make lib/format/time the single UTC date home: one input type, adopt formatIsoDay everywhere, add formatUtcMinute and stripUtcYear

- **Status:** [x] done
- **Depends on:** [P088](#p088), [P107](#p107)

<a id="p177"></a>

## P177: Fix retention-pruner drift with existing retentionCutoff and formatIsoDay; keep per-owner pruners

- **Status:** [x] done
- **Depends on:** [P107](#p107), [P089](#p089)

<a id="p085"></a>

## P085: Route client-rendered and drifted number grouping through formatQuantity (null-aware), keep unit suffixes local

- **Status:** [x] done
- **Depends on:** —

<a id="p090"></a>

## P090: Move pluralCount to lib/format/number as formatCount and replace the count-and-noun ternaries

- **Status:** [x] done
- **Depends on:** [P085](#p085)

<a id="p091"></a>

## P091: Retire formatBonusPct for formatPct, share the Fuzzwork fallback-share label from data/telemetry, and drop redundant formatIsk null guards

- **Status:** [x] done
- **Depends on:** —

<a id="p095"></a>

## P095: Add formatSigned to lib/format/number and use it for the wallet, the margin and effect modifiers

- **Status:** [x] done
- **Depends on:** —

<a id="p084"></a>

## P084: Fold the wormhole-site ISK formatters into src/lib/format/isk.ts presets (Compact gains a K tier, Short and Compact take a unit option) and reuse the typed SITE_TYPE_LABEL

- **Status:** [x] done
- **Depends on:** —

<a id="p094"></a>

## P094: Add unresolvedName to lib/format/names, retire the '#' and 'Pilot' variants, and give the industry planner one typeName helper

- **Status:** [x] done
- **Depends on:** —

<a id="p108"></a>

## P108: Export the structure-id rule, location labels and public location name from data/corp-holdings/labels.ts, and the unresolved-entity fallback from lib/format/names.ts

- **Status:** [x] done
- **Depends on:** [P094](#p094)

<a id="p272"></a>

## P272: Move formatStationName to lib/format and parseStructureFit to features/custom-structures

- **Status:** [x] done
- **Depends on:** —

<a id="p098"></a>

## P098: Hoist activityLabel to data/eve-data, label activity 9 as a reaction, and unify the planner's production-activity guard

- **Status:** [x] done
- **Depends on:** —

<a id="p118"></a>

## P118: Reuse romanLevel in MemberDetail and give skill-queue one parsed-time and finished-entry rule

- **Status:** [x] done
- **Depends on:** —
