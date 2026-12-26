import { expect, test } from 'vitest';
import { siteDetail, siteResource, siteWave } from './__tests__/site-fixtures';
import { isSearchShortcut, matchesSiteText, orderedResources, scannerSite, siteCandidates, withTotal } from './site-search';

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

test('value order follows the totals cards show after a refresh and leaves blue loot alone', () => {
  const reservoir = (id: number, name: string, effectiveIsk: number) => siteDetail({
    id, name, siteType: 'gas', wormholeClass: null, resourceValueIsk: effectiveIsk,
    resources: [siteResource({ resourceKind: 'gas', units: 1, effectiveIsk })],
  });
  const minor = reservoir(52, 'Minor Perimeter Reservoir', 50_000_000);
  const ordinary = reservoir(53, 'Ordinary Perimeter Reservoir', 69_500_000);
  const priced = [minor, ordinary, solar];
  const byValue = (totals?: Parameters<typeof siteCandidates>[4]) =>
    siteCandidates(priced, [], '', 'value', totals).map(site => site.id);
  expect(byValue()).toEqual([53, 52, 21]);

  const stored: ReadonlyMap<number, number> = new Map();
  expect(withTotal(stored, minor, 50_000_000)).toBe(stored);
  const refreshed = withTotal(withTotal(stored, minor, 600_000_000_000), ordinary, 120_000_000);
  expect(byValue(refreshed)).toEqual([52, 53, 21]);
  expect(byValue(withTotal(refreshed, solar, 900_000_000_000))).toEqual([52, 53, 21]);
  expect(byValue(withTotal(refreshed, minor, 50_000_000))).toEqual([53, 52, 21]);
});

test('value order skips resources a card leaves out', () => {
  const priced = siteDetail({ id: 70, name: 'Priced', siteType: 'ore', resources: [siteResource({ units: 1, effectiveIsk: 5 })] });
  const hidden = siteDetail({
    id: 71, name: 'Hidden', siteType: 'ore', resourceValueIsk: 100,
    resources: [siteResource({ units: 0, effectiveIsk: 100 })],
  });
  expect(siteCandidates([hidden, priced], [], '', 'value')).toEqual([priced, hidden]);
});

test('a bare slash focuses search unless a modifier is held or the visitor is typing in a field', () => {
  const target = (editable: boolean) =>
    ({ closest: () => (editable ? {} : null) }) as unknown as EventTarget;
  const press = { key: '/', metaKey: false, altKey: false, ctrlKey: false, target: target(false) };
  expect(isSearchShortcut(press)).toBe(true);
  expect(isSearchShortcut({ ...press, target: null })).toBe(true);
  expect(isSearchShortcut({ ...press, key: 'a' })).toBe(false);
  for (const modifier of ['metaKey', 'altKey', 'ctrlKey']) {
    expect(isSearchShortcut({ ...press, [modifier]: true }), modifier).toBe(false);
  }
  expect(isSearchShortcut({ ...press, target: target(true) })).toBe(false);
});

test('a query of symbols alone matches nothing, and a blank one matches everything', () => {
  expect(siteCandidates(sites, [], '???', 'class')).toEqual([]);
  expect(matchesSiteText('Bistot', '???')).toBe(false);
  expect(siteCandidates(sites, [], '  ', 'class')).toHaveLength(3);
  expect(matchesSiteText('Fullerite-C320', 'c-320')).toBe(true);
});
