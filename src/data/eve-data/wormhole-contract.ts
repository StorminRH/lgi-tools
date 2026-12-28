import { systemSecurityClass } from './security';

export const WORMHOLE_SIZE_CLASSES = ['S', 'M', 'L', 'XL'] as const;

export type WormholeSizeClass = (typeof WORMHOLE_SIZE_CLASSES)[number];

export function wormholeSizeClass(maxJumpMass: number): WormholeSizeClass {
  if (maxJumpMass <= 5_000_000) return 'S';
  if (maxJumpMass <= 62_000_000) return 'M';
  if (maxJumpMass <= 410_000_000) return 'L';
  return 'XL';
}

export const WORMHOLE_DESTINATION_HINTS = [
  'hisec',
  'lowsec',
  'nullsec',
  'unknown',
  'dangerous',
  'deadly',
  'thera',
  'pochven',
  'drifter',
] as const;

export type WormholeDestinationHint = (typeof WORMHOLE_DESTINATION_HINTS)[number];

export const WORMHOLE_EFFECTS = [
  'pulsar',
  'black-hole',
  'magnetar',
  'red-giant',
  'cataclysmic-variable',
  'wolf-rayet',
] as const;

export type WormholeEffect = (typeof WORMHOLE_EFFECTS)[number];

export const WORMHOLE_EFFECT_NAME: Readonly<Record<WormholeEffect, string>> = {
  pulsar: 'Pulsar',
  'black-hole': 'Black Hole',
  magnetar: 'Magnetar',
  'red-giant': 'Red Giant',
  'cataclysmic-variable': 'Cataclysmic Variable',
  'wolf-rayet': 'Wolf-Rayet',
};

export const CONNECTION_PROVENANCES = [
  'jump-verified',
  'human',
  'confirmed',
  'assumed',
] as const;

export type ConnectionProvenance = (typeof CONNECTION_PROVENANCES)[number];

export interface WormholeSystemClassFacts {
  readonly wormholeClassId: number | null;
  readonly securityStatus: number | null;
}

const HINT_CLASSES = {
  hisec: [7],
  lowsec: [8],
  nullsec: [9],
  unknown: [1, 2, 3, 13],
  dangerous: [4, 5],
  deadly: [6],
  thera: [12],
  pochven: [25],
} as const satisfies Record<
  Exclude<WormholeDestinationHint, 'drifter'>,
  readonly number[]
>;

const COVERED_DESTINATION_CLASSES = new Set<number>(
  Object.values(HINT_CLASSES).flat(),
);

export function effectiveWormholeClassId(
  facts: WormholeSystemClassFacts,
): number | null {
  if (facts.wormholeClassId !== null) return facts.wormholeClassId;
  if (facts.securityStatus === null) return null;
  return {
    high: 7,
    low: 8,
    null: 9,
    wormhole: null,
  }[systemSecurityClass(facts.securityStatus, null)];
}

export function hintAdmitsClass(
  hint: WormholeDestinationHint,
  destination: WormholeSystemClassFacts,
): boolean {
  const effectiveClassId = effectiveWormholeClassId(destination);

  if (effectiveClassId === null || !COVERED_DESTINATION_CLASSES.has(effectiveClassId)) {
    return true;
  }
  if (hint === 'drifter') return false;
  return (HINT_CLASSES[hint] as readonly number[]).includes(effectiveClassId);
}

export function destinationHintSoleClassId(
  hint: WormholeDestinationHint,
): number | null {
  if (hint === 'drifter') return 14;
  const classes = HINT_CLASSES[hint];
  return classes.length === 1 ? classes[0]! : null;
}

export const CONNECTION_MASS_STATES = ['stable', 'reduced', 'critical'] as const;

export type ConnectionMassState = (typeof CONNECTION_MASS_STATES)[number];

export interface MassReport {
  state: ConnectionMassState;
  atKg: number;
  observedAt?: number;
}

export interface MassObservation {
  massState: ConnectionMassState | null;
  observedMassAtStateKg?: number;
  // Maximum possible counter at a sighting whose exact timing is unknown.
  massBaselineUpperKg?: number;
  massObservedAt?: number;
  priorMassReports?: MassReport[];
}

export function copyMassObservation(source: MassObservation): MassObservation | undefined {
  if (source.massState === null) return undefined;
  return {
    massState: source.massState,
    observedMassAtStateKg: source.observedMassAtStateKg,
    massBaselineUpperKg: source.massBaselineUpperKg,
    massObservedAt: source.massObservedAt,
    priorMassReports: source.priorMassReports,
  };
}

const RECENT_MASS_REPORTS = 32;

// A report at a new odometer reading can reset an earlier ceiling even in
// the same band. Only the reader knows the type and can detect that reset.
function earlierReports(previous: MassObservation, state: ConnectionMassState | null, repeated: boolean) {
  const last = previous.massState;
  // A missing anchor is an observation with unknown timing. Display it
  // conservatively, but never promote it to a lasting zero-counter ceiling.
  if (state === null || last === null) return undefined;
  // A correction to a healthier state starts a new series.
  if (CONNECTION_MASS_STATES.indexOf(state) < CONNECTION_MASS_STATES.indexOf(last)) {
    return undefined;
  }
  if (previous.observedMassAtStateKg === undefined) return previous.priorMassReports;
  // Several delayed crossings can split reports recorded at one reading.
  // Retain recent times plus the first observation at each distinct reading.
  const history = previous.priorMassReports ?? [];
  const recent = history.length + 1 - RECENT_MASS_REPORTS;
  const retained = repeated && recent > 0
    ? history.filter((item, i) => i >= recent || item.state !== history[i - 1]?.state || item.atKg !== history[i - 1]?.atKg)
    : history;
  const report = {
    state: last,
    atKg: previous.observedMassAtStateKg,
    observedAt: previous.massObservedAt,
  };
  return [...retained, report];
}

export function massObservationPatch(
  previous: MassObservation,
  state: ConnectionMassState | null,
  trackedKg = 0,
  observedAt?: number,
): MassObservation | null {
  const repeated = previous.massState === state && previous.observedMassAtStateKg === trackedKg;
  if (repeated && (state === null || observedAt === undefined || previous.massObservedAt === observedAt)) return null;
  return {
    massState: state,
    observedMassAtStateKg: trackedKg,
    massBaselineUpperKg: undefined,
    massObservedAt: state === null ? undefined : observedAt,
    priorMassReports: (previous.observedMassAtStateKg ?? 0) > trackedKg
      ? undefined
      : earlierReports(previous, state, repeated),
  };
}

const WORMHOLE_MASS_VARIANCE = 0.1;

const WORMHOLE_MASS_STATE_THRESHOLDS = {
  stable: { minFraction: 0.5, maxFraction: 1 },
  reduced: { minFraction: 0.1, maxFraction: 0.5 },
  critical: { minFraction: 0, maxFraction: 0.1 },
  unset: { minFraction: 0, maxFraction: 1 },
} as const satisfies Record<
  ConnectionMassState | 'unset',
  { readonly minFraction: number; readonly maxFraction: number }
>;

export interface WormholeMassFacts {
  readonly totalMass: number;
  readonly massRegen: number;
}

export interface RemainingMassBounds {
  readonly minKg: number;
  readonly maxKg: number;
}

export function remainingMassBounds(
  entry: WormholeMassFacts | null | undefined,
  massState: ConnectionMassState | null,
): RemainingMassBounds | null {
  if (
    entry === null ||
    entry === undefined ||
    !Number.isFinite(entry.totalMass) ||
    entry.totalMass <= 0 ||
    !Number.isFinite(entry.massRegen) ||
    entry.massRegen !== 0
  ) {
    return null;
  }

  const threshold = WORMHOLE_MASS_STATE_THRESHOLDS[massState ?? 'unset'];
  return {
    minKg: Math.round(
      threshold.minFraction *
        (1 - WORMHOLE_MASS_VARIANCE) *
        entry.totalMass,
    ),
    maxKg: Math.round(
      threshold.maxFraction *
        (1 + WORMHOLE_MASS_VARIANCE) *
        entry.totalMass,
    ),
  };
}

// Compare reports at the same point in travel by adding back tracked mass.
// Untracked crossings can consume the old minimum even when the bands overlap.
// Only the old ceiling still applies, unless the new report contradicts it.
function refineMass(ceiling: number, previous: RemainingMassBounds, band: RemainingMassBounds, atKg: number) {
  const minKg = band.minKg + atKg;
  // An impossible sighting cannot restore mass already spent on known jumps.
  if (minKg > ceiling) return { minKg: 0, maxKg: ceiling };
  const limit = minKg > previous.maxKg ? ceiling : previous.maxKg;
  return { minKg, maxKg: Math.min(limit, band.maxKg + atKg) };
}

function boundsFromReports(
  entry: WormholeMassFacts | null | undefined,
  reports: readonly MassReport[],
): RemainingMassBounds | null {
  let bounds = remainingMassBounds(entry, null);
  if (bounds === null) return null;
  const ceiling = bounds.maxKg;
  let last = 0;
  for (const { state, atKg } of reports) {
    if (!Number.isFinite(atKg) || atKg < last) return null;
    const band = remainingMassBounds(entry, state);
    if (band === null) return null;
    bounds = refineMass(ceiling, bounds, band, atKg);
    last = atKg;
  }
  return bounds;
}

// At most the travel already recorded when we linked could precede the
// sighting. Later crossings and compatible earlier ceilings still count.
function unknownMassBaseline(
  entry: WormholeMassFacts | null | undefined,
  state: ConnectionMassState,
  total: number,
  reports: readonly MassReport[],
  upper = total,
): RemainingMassBounds | null {
  if (!Number.isFinite(upper) || upper < 0) return null;
  const band = remainingMassBounds(entry, state);
  // Replay the latest possible reading for the maximum only. The minimum
  // must still allow for all tracked travel occurring after the sighting.
  const bounds = boundsFromReports(entry, [...reports, { state, atKg: Math.min(upper, total) }]);
  if (!band || !bounds) return null;
  return {
    minKg: Math.max(0, Math.round(band.minKg - total)),
    maxKg: Math.max(0, Math.round(bounds.maxKg - total)),
  };
}

export function remainingMassAfterTravel(
  entry: WormholeMassFacts | null | undefined,
  massState: ConnectionMassState | null,
  observedMassKg: number | null | undefined,
  observedMassAtStateKg: number | null | undefined,
  priorMassReports: readonly MassReport[] = [],
  massBaselineUpperKg?: number,
): RemainingMassBounds | null {
  const anchor = observedMassAtStateKg ?? 0;
  if (!Number.isFinite(anchor) || anchor < 0) return null;
  // A scan-linked report can survive without the odometer it was based on.
  if (observedMassKg == null) return remainingMassBounds(entry, massState);
  if (!Number.isFinite(observedMassKg) || observedMassKg < anchor) return null;
  if (massState !== null && observedMassAtStateKg == null) {
    return unknownMassBaseline(entry, massState, observedMassKg, priorMassReports, massBaselineUpperKg);
  }
  const reports = massState === null ? [] : [...priorMassReports, { state: massState, atKg: anchor }];
  const bounds = boundsFromReports(entry, reports);
  if (bounds === null) return null;
  return {
    minKg: Math.max(0, Math.round(bounds.minKg - observedMassKg)),
    maxKg: Math.max(0, Math.round(bounds.maxKg - observedMassKg)),
  };
}

export const WORMHOLE_LIFE_STAGES = [
  'under_1_day',
  'under_4_hours',
  'under_1_hour',
  'expired',
] as const;

export type WormholeLifeStage = (typeof WORMHOLE_LIFE_STAGES)[number];

export const FAR_SIDE_WORMHOLE_CODE = 'K162';

export const WORMHOLE_TYPE_CODE = /^[A-Z]\d{3}$/;

export function isWormholeTypeCode(value: string): boolean {
  return WORMHOLE_TYPE_CODE.test(value);
}

/**
 * A near-side codex entry: the hole's own type, carrying its mass, lifetime,
 * size and target class. Structural so the server-only universe-assets types
 * need not be imported here.
 */
export function isTypedCodexEntry<Entry extends { readonly farSide: boolean }>(
  entry: Entry | null | undefined,
): entry is Extract<Entry, { farSide: false }> {
  return entry != null && !entry.farSide;
}

/** A well-formed type code other than the K162 exit, so it names the hole's type. */
export function isAttributableWormholeTypeCode(code: string | null | undefined): boolean {
  return code != null && code !== FAR_SIDE_WORMHOLE_CODE && isWormholeTypeCode(code);
}
