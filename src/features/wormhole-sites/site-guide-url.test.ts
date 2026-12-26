import { expect, test } from 'vitest';
import { siteDetail } from './__tests__/site-fixtures';
import { filteredRowHref, guideAt, rowHref } from './site-guide-url';

const solar = siteDetail({ id: 21 });
const gas = siteDetail({ id: 51 });
const sites = [solar, gas];

test('a guide opens only from its own marked entry, and closes once the address leaves it', () => {
  expect(guideAt('/sites/21', { lgiSiteGuide: 21 }, null, sites)).toBe(solar);
  expect(guideAt('/sites/21', null, null, sites)).toBeNull();
  expect(guideAt('/sites', null, solar, sites)).toBeNull();
  expect(guideAt('/industry', null, solar, sites)).toBeNull();
  expect(guideAt('/sites/51', { lgiSiteGuide: 51 }, solar, sites)).toBe(gas);
  expect(guideAt('/sites/99', { lgiSiteGuide: 99 }, null, sites)).toBeNull();
});

test('an open guide survives a router refresh that drops the entry mark', () => {
  expect(guideAt('/sites/21', null, solar, sites)).toBe(solar);
});

test('only a row the list no longer shows gives up its address, and the sort stays', () => {
  const at = (pathname: string) => ({ pathname, search: '?sort=isk&dir=asc' });
  expect(filteredRowHref(at('/sites/21'), null, [51, 57])).toBe('/sites?sort=isk&dir=asc');
  expect(filteredRowHref(at('/sites/21'), null, [])).toBe('/sites?sort=isk&dir=asc');
  expect(filteredRowHref(at('/sites/51'), null, [51, 57])).toBeNull();
  expect(rowHref(21, '?sort=isk&dir=asc')).toBe('/sites/21?sort=isk&dir=asc');
  expect(filteredRowHref(at('/sites'), null, [])).toBeNull();
  expect(filteredRowHref(at('/sites/21'), { lgiSiteGuide: 21 }, [])).toBeNull();
});
