import { expect, test } from 'vitest';
import { siteDetail, siteResource, siteWave } from './__tests__/site-fixtures';
import { orderedResources, scannerSite, siteCandidates } from './site-search';

const solar = siteDetail({ id: 21, name: 'Solar Cell', wormholeClass: 'C3', blueLootIsk: 43_000_000 });
const gas = siteDetail({
  id: 51, name: 'Instrumental Core Reservoir', siteType: 'gas', wormholeClass: null,
  resources: [
    siteResource({ resourceKind: 'gas', resourceName: 'Fullerite-C540', totalIsk: 3 }),
    siteResource({ resourceKind: 'gas', resourceName: 'Fullerite-C320', totalIsk: 1 }),
  ],
  waves: [siteWave({ dpsTotal: 1859 })],
});
const ore = siteDetail({
  id: 64, name: 'Rarified Core Deposit', siteType: 'ore', wormholeClass: null,
  resources: [siteResource({ units: 0, resourceName: 'Bistot' })],
});
const sites = [ore, gas, solar];

test('identifies a single exact scanner field and rejects ambiguous or partial pastes', () => {
  expect(scannerSite(sites, 'ABC-123\tCombat Site\tSolar Cell\t100%\r\n')).toBe(solar);
  expect(scannerSite(sites, 'Solar Cell\nInstrumental Core Reservoir')).toBeUndefined();
  expect(scannerSite(sites, 'Solar')).toBeUndefined();
});

test('search respects gas class ranges and visible resources, moving a match to the top', () => {
  expect(siteCandidates(sites, ['C3'], 'c320', 'class')).toEqual([]);
  expect(siteCandidates(sites, ['C6'], 'fullerite c320', 'class')).toEqual([gas]);
  expect(siteCandidates(sites, [], 'Bistot', 'name')).toEqual([]);
  expect(orderedResources(gas, 'c320')[0]?.resourceName).toBe('Fullerite-C320');
});

test('orders by class, damage, value or name without reordering the source', () => {
  expect(siteCandidates(sites, [], '', 'class')).toEqual([solar, gas, ore]);
  expect(siteCandidates(sites, [], '', 'value')[0]).toBe(solar);
  expect(siteCandidates(sites, [], '', 'dps')[0]).toBe(gas);
  expect(siteCandidates(sites, [], '', 'name')).toEqual([gas, ore, solar]);
  expect(sites[0]).toBe(ore);
});
