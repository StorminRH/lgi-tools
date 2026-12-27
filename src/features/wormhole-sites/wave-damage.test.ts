import { expect, test } from 'vitest';
import { siteNpc, siteWave } from './__tests__/site-fixtures';
import { drainLabel } from './ewar';
import { groupDamage, wavePressure, withGroupDps } from './wave-damage';

test('group totals match the rounded wave and preserve the mandatory DPS subtotal', () => {
  const groups = [
    siteNpc({ groupDps: 10.6 }),
    siteNpc({ groupDps: 11.8 }),
    siteNpc({ groupDps: 5.4, triggerLabel: 'Opt?' }),
    siteNpc(),
  ];
  const npcs = withGroupDps(groups, 28);
  expect(npcs.map(groupDamage)).toEqual([10, 12, 6, null]);
  expect(groups[0]?.groupDps).toBe(10.6);
  expect(wavePressure(siteWave({ npcs, dpsTotal: 28 }))).toBe('22–28 DPS');
  expect(wavePressure(siteWave({ npcs: npcs.slice(2, 3), dpsTotal: 5 }))).toBe('5 DPS if present');
});

test('older payloads still multiply per-ship DPS by quantity', () => {
  expect(groupDamage(siteNpc({ quantity: 5, dps: 100 }))).toBe(500);
  expect(groupDamage(siteNpc({ quantity: 4, dps: 465, groupDps: 1859 }))).toBe(1859);
});

test('capacitor drain uses quantity, optional spawns, and peak wave rather than site sum', () => {
  const first = siteNpc({ neutGjPerSecond: 18, quantity: 4 });
  const second = siteNpc({ neutGjPerSecond: 0.5, quantity: 3, triggerLabel: 'Opt' });
  const npcs = [first, second];
  expect(drainLabel([first], true)).toBe('−72 GJ/s');
  expect(drainLabel([second], true)).toBe('−1.5 GJ/s');
  expect(drainLabel(npcs, false)).toBe('−72 to −73.5 GJ/s');
  expect(drainLabel(npcs, false, [siteWave({ npcs: [first] }), siteWave({ npcs: [second] })])).toBe('−72 GJ/s peak');
  expect(drainLabel([first, siteNpc({ neut: -3 })], false)).toBeNull();
});
