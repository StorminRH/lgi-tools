import { expect, onTestFinished, test, vi } from 'vitest';
import { siteDetail } from './__tests__/site-fixtures';
import { filteredRowHref, guideAt, rowHref, syncSiteRow, type GuideHistoryState } from './site-guide-url';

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

test('Back restores a closed row but leaves a guide alone and clears a filtered address', () => {
  const row = { open: false };
  const querySelector = vi.fn(() => row);
  const replaceState = vi.fn();
  const location = { pathname: '/sites/21', search: '?sort=name&dir=asc' };
  const history = { state: { lgiSiteGuide: 21 } as GuideHistoryState, replaceState };
  onTestFinished(() => { vi.unstubAllGlobals(); });
  vi.stubGlobal('window', { location, history });
  vi.stubGlobal('document', { querySelector });

  syncSiteRow([21]);
  expect(querySelector).not.toHaveBeenCalled();
  history.state = null;
  syncSiteRow([51]);
  expect(replaceState).toHaveBeenCalledExactlyOnceWith(null, '', '/sites?sort=name&dir=asc');
  expect(row.open).toBe(false);
  syncSiteRow([21]);
  expect(querySelector).toHaveBeenCalledExactlyOnceWith('[data-sites-row="21"]');
  expect(row.open).toBe(true);
});
