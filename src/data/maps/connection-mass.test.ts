import { expect, it } from 'vitest';
import { absorbedMass, massCheckpointsAfterCrossing, type TrackedMass } from './connection-mass';

const jump = (previous: TrackedMass, at: number, kg: number): TrackedMass => ({
  observedMassKg: (previous.observedMassKg ?? 0) + kg,
  firstCrossingAt: Math.min(previous.firstCrossingAt ?? at, at),
  lastCrossingAt: Math.max(previous.lastCrossingAt ?? at, at),
  massCheckpoints: massCheckpointsAfterCrossing(previous, at, kg),
});

it('revises cumulative readings for late and simultaneous crossings', () => {
  const before = jump(jump({}, 10, 300), 30, 10);
  const delayed = jump(jump(before, 20, 50), 20, 25);
  expect(delayed.massCheckpoints).toEqual([
    { at: 10, totalKg: 300 }, { at: 20, totalKg: 375 }, { at: 30, totalKg: 385 },
  ]);
  expect(absorbedMass({ ...delayed, massState: null }, { massState: 'critical', massObservedAt: 20 }))
    .toMatchObject({ observedMassAtStateKg: 375 });
});

it('retains an older known reading across an upgrade and leaves truncated intervals unknown', () => {
  let row: TrackedMass = { observedMassKg: 300, firstCrossingAt: 1, lastCrossingAt: 2 };
  row = jump(row, 4, 10);
  const stub = { massState: 'critical' as const, massObservedAt: 3 };
  expect(absorbedMass({ ...row, massState: null }, stub)?.observedMassAtStateKg).toBe(300);
  for (let at = 5; at <= 150; at++) row = jump(row, at, 10);
  expect(row.massCheckpoints).toHaveLength(128);
  expect(absorbedMass({ ...row, massState: null }, stub)?.observedMassAtStateKg).toBeUndefined();
  expect(absorbedMass({ ...row, massState: null }, { ...stub, massObservedAt: 149 })?.observedMassAtStateKg)
    .toBe(1_760);
});

it('keeps the earlier ceiling even when the survivor has the newest report', () => {
  const row = { ...jump({}, 10, 300), massState: 'reduced' as const, massObservedAt: 12, observedMassAtStateKg: 300 };
  expect(absorbedMass(row, { massState: 'reduced', massObservedAt: 5 })).toMatchObject({
    massObservedAt: 12, observedMassAtStateKg: 300,
    priorMassReports: [{ state: 'reduced', observedAt: 5, atKg: 0 }],
  });
});
