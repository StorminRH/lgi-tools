import { describe, expect, it } from 'vitest';
import type { WormholeCodexEntry } from './universe-assets';
import {
  destinationHintSoleClassId,
  hintAdmitsClass,
  isAttributableWormholeTypeCode,
  isTypedCodexEntry,
  massObservationPatch,
  type MassObservation,
  remainingMassAfterTravel,
  remainingMassBounds,
} from './wormhole-contract';

describe('wormhole-contract mass and destination math', () => {
  it.each([
    [null, { minKg: 0, maxKg: 2_200_000_000 }],
    ['stable', { minKg: 900_000_000, maxKg: 2_200_000_000 }],
    ['reduced', { minKg: 180_000_000, maxKg: 1_100_000_000 }],
    ['critical', { minKg: 0, maxKg: 220_000_000 }],
  ] as const)('derives honest %s mass bounds', (massState, expected) => {
    expect(
      remainingMassBounds({ totalMass: 2_000_000_000, massRegen: 0 }, massState),
    ).toEqual(expected);
  });

  it('suppresses estimates for missing, malformed, and regenerating facts', () => {
    expect(remainingMassBounds(null, 'stable')).toBeNull();
    expect(remainingMassBounds({ totalMass: 0, massRegen: 0 }, 'stable')).toBeNull();
    expect(
      remainingMassBounds({ totalMass: 2_000_000_000, massRegen: 1 }, 'stable'),
    ).toBeNull();
    expect(
      remainingMassBounds({ totalMass: 2_000_000_000, massRegen: -1 }, 'stable'),
    ).toBeNull();
  });

  it('keeps the full mass ceiling after travel even on the first report and rejects bad counters', () => {
    const entry = { totalMass: 2_000_000_000, massRegen: 0 };
    expect(remainingMassAfterTravel(entry, 'stable', 300_000_000, 100_000_000)).toEqual({
      minKg: 700_000_000,
      maxKg: 1_900_000_000,
    });
    expect(remainingMassAfterTravel(entry, 'critical', 300_000_000, 0)).toEqual({
      minKg: 0,
      maxKg: 0,
    });

    expect(remainingMassAfterTravel(entry, 'stable', 300_000_000, 300_000_000)).toEqual({
      minKg: 900_000_000,
      maxKg: 1_900_000_000,
    });
    expect(remainingMassAfterTravel(entry, 'stable', 350_000_000, 300_000_000)).toEqual({
      minKg: 850_000_000,
      maxKg: 1_850_000_000,
    });

    expect(remainingMassAfterTravel(entry, null, undefined, undefined)).toEqual({
      minKg: 0,
      maxKg: 2_200_000_000,
    });
    expect(remainingMassAfterTravel(entry, 'stable', Number.NaN, 0)).toBeNull();
    expect(remainingMassAfterTravel(entry, 'stable', 1, -1)).toBeNull();
    expect(remainingMassAfterTravel(entry, 'stable', 1, 2)).toBeNull();
    expect(
      remainingMassAfterTravel({ totalMass: 2_000_000_000, massRegen: 1 }, 'stable', 1, 0),
    ).toBeNull();
  });

  it('bounds unknown report timing separately from a known zero baseline', () => {
    const entry = { totalMass: 2_000, massRegen: 0 };
    expect(remainingMassAfterTravel(entry, 'critical', 310, undefined)).toEqual({ minKg: 0, maxKg: 220 });
    expect(remainingMassAfterTravel(entry, 'critical', 310, 0)).toEqual({ minKg: 0, maxKg: 0 });
    expect(remainingMassAfterTravel(entry, 'stable', 310, null)).toEqual({ minKg: 590, maxKg: 1_890 });
    expect(remainingMassAfterTravel(entry, 'reduced', 1_500, undefined)).toEqual({ minKg: 0, maxKg: 700 });
    expect(remainingMassAfterTravel(entry, 'critical', 2_300, undefined)).toEqual({ minKg: 0, maxKg: 0 });
  });

  it.each([
    ['critical', 300_000_000, 300_000_000, 220_000_000],
    ['critical', 310_000_000, 300_000_000, 210_000_000],
    ['critical', 129_000_000, 129_000_000, 91_000_000],
    ['reduced', 1_500_000_000, 1_500_000_000, 700_000_000],
  ] as const)('refines a repeated %s report with %i kg tracked and at most %i kg before it', (state, total, upper, maxKg) => {
    const entry = { totalMass: 2_000_000_000, massRegen: 0 };
    expect(remainingMassAfterTravel(entry, state, total, undefined, [{ state, atKg: 0 }], upper))
      .toEqual({ minKg: 0, maxKg });
  });

  it.each([
    [Number.NaN, 0],
    [Number.POSITIVE_INFINITY, 0],
    [-1, 0],
    [300, 301],
    [200, 201],
  ])('rejects an impossible unknown baseline with upper %s and earlier reading %s', (upper, atKg) => {
    const entry = { totalMass: 2_000, massRegen: 0 };
    expect(remainingMassAfterTravel(entry, 'critical', 300, undefined, [{ state: 'critical', atKg }], upper))
      .toBeNull();
  });

  it('uses the latest reported minimum and keeps the tighter ceiling after travel', () => {
    const entry = { totalMass: 2_000, massRegen: 0 };
    let observation: MassObservation = { massState: 'stable', observedMassAtStateKg: 0 };
    const estimate = (kg: number) => remainingMassAfterTravel(
      entry, observation.massState, kg, observation.observedMassAtStateKg, observation.priorMassReports,
    );
    expect(estimate(300)).toEqual({ minKg: 600, maxKg: 1_900 });
    observation = massObservationPatch(observation, 'reduced', 300)!;
    expect(estimate(300)).toEqual({ minKg: 180, maxKg: 1_100 });
    expect(estimate(400)).toEqual({ minKg: 80, maxKg: 1_000 });
    for (let kg = 400; kg <= 500; kg += 10) {
      observation = massObservationPatch(observation, 'reduced', kg)!;
    }
    expect(massObservationPatch(observation, 'reduced', 500)).toBeNull();
    expect(estimate(500)).toEqual({ minKg: 180, maxKg: 900 });
    observation = massObservationPatch(observation, 'critical', 750)!;
    expect(estimate(750)).toEqual({ minKg: 0, maxKg: 220 });
    expect(estimate(900)).toEqual({ minKg: 0, maxKg: 70 });
  });

  it('bounds repeated saves while retaining the first and recent observation times', () => {
    let observation: MassObservation = { massState: null };
    for (let at = 1; at <= 10_000; at++) {
      observation = massObservationPatch(observation, 'reduced', 0, at)!;
    }
    expect(observation.priorMassReports).toHaveLength(33);
    expect(observation.priorMassReports?.[0]).toEqual({ state: 'reduced', atKg: 0, observedAt: 1 });
    expect(observation.priorMassReports?.at(-1)?.observedAt).toBe(9_999);
    expect(observation.massObservedAt).toBe(10_000);
    expect(massObservationPatch(observation, 'reduced', 0, 10_000)).toBeNull();

    const later = massObservationPatch(observation, 'reduced', 300, 10_001)!;
    const repeated = massObservationPatch(later, 'reduced', 300, 10_002)!;
    expect(repeated.priorMassReports?.[0]?.observedAt).toBe(1);
    expect(repeated.priorMassReports?.slice(-2)).toEqual([
      { state: 'reduced', atKg: 0, observedAt: 10_000 },
      { state: 'reduced', atKg: 300, observedAt: 10_001 },
    ]);
  });

  it('retains the reset ceiling when a later reading confirms the same band', () => {
    const entry = { totalMass: 2_000, massRegen: 0 };
    const initial = { massState: 'reduced' as const, observedMassAtStateKg: 0 };
    const reset = massObservationPatch(initial, 'reduced', 1_000)!;
    const latest = massObservationPatch(reset, 'reduced', 1_050)!;
    expect(remainingMassAfterTravel(entry, 'reduced', 1_050, 1_050, latest.priorMassReports))
      .toEqual({ minKg: 180, maxKg: 1_050 });
  });

  it('retains a critical report that replaced an exhausted ceiling', () => {
    const entry = { totalMass: 2_000_000_000, massRegen: 0 };
    const first = { massState: 'critical' as const, observedMassAtStateKg: 0 };
    const reset = massObservationPatch(first, 'critical', 300_000_000)!;
    const latest = massObservationPatch(reset, 'critical', 400_000_000)!;
    expect(remainingMassAfterTravel(entry, 'critical', 400_000_000, 400_000_000, latest.priorMassReports))
      .toEqual({ minKg: 0, maxKg: 120_000_000 });
  });

  it('never restores spent mass when reports conflict with one another or the type', () => {
    const entry = { totalMass: 2_000_000_000, massRegen: 0 };
    expect(remainingMassAfterTravel(entry, 'reduced', 1_500_000_000, 1_500_000_000, [
      { state: 'reduced', atKg: 0 },
    ])).toEqual({ minKg: 180_000_000, maxKg: 700_000_000 });
    expect(remainingMassAfterTravel(entry, 'stable', 1_500_000_000, 1_500_000_000))
      .toEqual({ minKg: 0, maxKg: 700_000_000 });
  });

  it.each([undefined, null])('shows a scan-linked sighting without a travel total (%s)', (total) => {
    const entry = { totalMass: 2_000_000_000, massRegen: 0 };
    expect(remainingMassAfterTravel(entry, 'stable', total, 1_000_000_000))
      .toEqual({ minKg: 900_000_000, maxKg: 2_200_000_000 });
  });

  it('allows unseen travel between overlapping stable and critical reports', () => {
    const entry = { totalMass: 2_000_000_000, massRegen: 0 };
    // 1.1B remaining minus 750M tracked and 300M untracked leaves only 50M.
    expect(remainingMassAfterTravel(entry, 'critical', 750_000_000, 750_000_000, [
      { state: 'stable', atKg: 0 },
    ])).toEqual({ minKg: 0, maxKg: 220_000_000 });
    expect(remainingMassAfterTravel(entry, 'critical', 1_000_000_000, 1_000_000_000, [
      { state: 'reduced', atKg: 0 },
    ])).toEqual({ minKg: 0, maxKg: 100_000_000 });
  });

  it('uses a contradictory sighting after unseen travel and allows correction or clearing', () => {
    const entry = { totalMass: 2_000, massRegen: 0 };
    const stable = { massState: 'stable' as const, observedMassAtStateKg: 0 };
    const critical = massObservationPatch(stable, 'critical', 10)!;
    expect(remainingMassAfterTravel(entry, 'critical', 50, 10, critical.priorMassReports))
      .toEqual({ minKg: 0, maxKg: 180 });
    expect(massObservationPatch(critical, 'stable', 50)?.priorMassReports).toBeUndefined();
    expect(massObservationPatch(critical, null, 50)?.priorMassReports).toBeUndefined();
    expect(remainingMassAfterTravel(entry, null, 50, 50)).toEqual({ minKg: 0, maxKg: 2_150 });
    expect(remainingMassAfterTravel(entry, 'critical', 50, 10, [{ state: 'stable', atKg: 11 }]))
      .toBeNull();
  });

  it.each([
    ['unknown admits C1', 'unknown', { wormholeClassId: 1, securityStatus: -1 }, true],
    ['unknown admits C13', 'unknown', { wormholeClassId: 13, securityStatus: -1 }, true],
    ['unknown rejects C4', 'unknown', { wormholeClassId: 4, securityStatus: -1 }, false],
    ['dangerous admits C4', 'dangerous', { wormholeClassId: 4, securityStatus: -1 }, true],
    ['deadly admits C6', 'deadly', { wormholeClassId: 6, securityStatus: -1 }, true],
    ['thera admits class 12', 'thera', { wormholeClassId: 12, securityStatus: -1 }, true],
    ['pochven admits class 25', 'pochven', { wormholeClassId: 25, securityStatus: -1 }, true],
    ['null-class highsec uses security band', 'hisec', { wormholeClassId: null, securityStatus: 0.8 }, true],
    ['null-class highsec rejects lowsec', 'lowsec', { wormholeClassId: null, securityStatus: 0.8 }, false],
    ['drifter class fails open', 'hisec', { wormholeClassId: 14, securityStatus: -1 }, true],
    ['future class fails open', 'deadly', { wormholeClassId: 99, securityStatus: -1 }, true],
    ['unresolved class fails open', 'nullsec', { wormholeClassId: null, securityStatus: null }, true],
  ] as const)('%s', (_name, hint, destination, expected) => {
    expect(hintAdmitsClass(hint, destination)).toBe(expected);
  });

  it.each([
    ['hisec', 7],
    ['lowsec', 8],
    ['nullsec', 9],
    ['deadly', 6],
    ['thera', 12],
    ['pochven', 25],
    ['drifter', 14],
  ] as const)('%s names sole class %i', (hint, classId) => {
    expect(destinationHintSoleClassId(hint)).toBe(classId);
  });

  it('leaves C1–C3 and C4–C5 as buckets with no sole class', () => {
    expect(destinationHintSoleClassId('unknown')).toBeNull();
    expect(destinationHintSoleClassId('dangerous')).toBeNull();
  });
});

it('attributes named wormhole type codes but not the K162 exit or malformed codes', () => {
  expect(isAttributableWormholeTypeCode('C247')).toBe(true);
  expect(isAttributableWormholeTypeCode('P060')).toBe(true);
  expect(isAttributableWormholeTypeCode('K162')).toBe(false);
  expect(isAttributableWormholeTypeCode(null)).toBe(false);
  expect(isAttributableWormholeTypeCode(undefined)).toBe(false);
  expect(isAttributableWormholeTypeCode('c247')).toBe(false);
  expect(isAttributableWormholeTypeCode('K16')).toBe(false);
  expect(isAttributableWormholeTypeCode('C2470')).toBe(false);
});

it('narrows a codex lookup to the typed near-side entry and refuses the K162 exit or a miss', () => {
  const lookups: Record<string, WormholeCodexEntry | null> = {
    B274: {
      code: 'B274',
      typeId: 1,
      farSide: false,
      totalMass: 2_000_000_000,
      maxJumpMass: 300_000_000,
      massRegen: 0,
      lifetimeMinutes: 1_440,
      sizeClass: 'L',
      targetClass: 7,
    },
    K162: { code: 'K162', typeId: 2, farSide: true },
    MISSING: null,
  };
  const typed = lookups.B274;
  expect(isTypedCodexEntry(typed)).toBe(true);
  expect(isTypedCodexEntry(typed) ? typed.sizeClass : null).toBe('L');
  expect(isTypedCodexEntry(lookups.K162)).toBe(false);
  expect(isTypedCodexEntry(lookups.MISSING)).toBe(false);
  expect(isTypedCodexEntry(undefined)).toBe(false);
});
