import { expect, onTestFinished, test, vi } from 'vitest';
import type { OpenEntryState } from '@/components/ui/url-sync';
import { siteDetail } from './__tests__/site-fixtures';
import {
  closeRestoredRows, filteredRowHref, followSiteRow, guideAt, nameSiteRow, pushSiteSort, restoreReturnedRow, rowHref, rowReturnHref,
  syncSiteRow, type GuideHistoryState,
} from './site-guide-url';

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

/** A list with rows 21 and 51 over a history that Back and Forward can be sent through. */
function rowsPage(entries: { path: string; state?: GuideHistoryState & OpenEntryState }[]) {
  const rows = [21, 51].map(id => {
    const summary = { focus: vi.fn() };
    return {
      id, open: false, dataset: {} as { restored?: string },
      summary, querySelector: () => summary, scrollIntoView: vi.fn(),
    };
  });
  const page = {
    rows,
    open: () => rows.filter(row => row.open).map(row => row.id),
    entries: entries.map(entry => ({ path: entry.path, state: entry.state ?? null })),
    at: 0,
    go(at: number, shown = [21, 51]) {
      page.at = at;
      followSiteRow(shown);
    },
  };
  const write = (state: OpenEntryState | null, _unused: string, href: string) => {
    const { pathname, search } = new URL(href, 'http://x' + page.entries[page.at]!.path);
    page.entries[page.at] = { path: pathname + search, state };
  };
  onTestFinished(() => { vi.unstubAllGlobals(); });
  vi.stubGlobal('window', {
    get location() { return new URL(page.entries[page.at]!.path, 'http://x'); },
    history: {
      get state() { return page.entries[page.at]!.state; },
      replaceState: write,
      pushState(state: OpenEntryState | null, unused: string, href: string) {
        page.entries.splice(page.at + 1, Infinity, page.entries[page.at]!);
        page.at += 1;
        write(state, unused, href);
      },
    },
  });
  vi.stubGlobal('document', {
    querySelector: (selector: string) => rows.find(row => selector === `[data-sites-row="${row.id}"]`) ?? null,
    querySelectorAll: () => rows.filter(row => row.dataset.restored !== undefined),
  });
  return page;
}

const row = (id: number) => ({ lgiOpenEntry: id });

test('returning from a standalone guide restores only its marked table row and preserves sort and Forward', () => {
  const at = { pathname: '/sites/21', search: '?sort=name', hash: '' };
  expect(rowReturnHref(at, null)).toBeNull();
  expect(rowReturnHref(at, { lgiSiteGuide: 21 })).toBeNull();
  expect(rowReturnHref(at, row(51))).toBeNull();
  expect(rowReturnHref({ ...at, hash: '#related-sites' }, row(21))).toBeNull();
  const path = rowReturnHref(at, row(21))!;
  expect(path).toBe('/sites?sort=name#lgi-sites-row-21');
  const guide = { path: '/sites/21', state: { lgiSiteGuide: 21 } };
  const page = rowsPage([{ path }, guide]);
  restoreReturnedRow(new Set([21, 51]));
  expect(page.entries).toEqual([{ path: '/sites/21?sort=name', state: row(21) }, guide]);
  expect(page.open()).toEqual([21]);
  expect(page.rows[0]!.summary.focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(page.rows[0]!.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' });
  page.go(1);
  expect(page.open()).toEqual([]);
});

test('an unavailable row loses its return fragment permanently, keeping the sort and unrelated anchors', () => {
  const page = rowsPage([
    { path: '/sites?sort=name#lgi-sites-row-21' },
    { path: '/sites#related-sites' },
  ]);
  restoreReturnedRow(new Set([51]));
  expect(page.entries[0]!.path).toBe('/sites?sort=name');
  restoreReturnedRow(new Set([21, 51]));
  expect(page.open()).toEqual([]);
  page.go(1);
  restoreReturnedRow(new Set());
  expect(page.entries[1]!.path).toBe('/sites#related-sites');
});

test('a fresh table reveals its marked row without a fragment, but leaves a retained row alone', () => {
  const page = rowsPage([{ path: '/sites/21', state: row(21) }]);
  const solarRow = page.rows[0]!;
  syncSiteRow([21]);
  expect(solarRow.open).toBe(true);
  expect(solarRow.summary.focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(solarRow.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' });
  syncSiteRow([21]);
  expect(solarRow.summary.focus).toHaveBeenCalledOnce();
  expect(solarRow.scrollIntoView).toHaveBeenCalledOnce();
});

test('a table mounted while the browser handles Back scrolls to its row after the browser restores the old scroll', () => {
  vi.useFakeTimers();
  onTestFinished(() => { vi.useRealTimers(); });
  const page = rowsPage([{ path: '/sites/21', state: row(21) }]);
  Object.assign(window, { event: { type: 'popstate' } });
  const solarRow = page.rows[0]!;
  syncSiteRow([21]);
  expect(solarRow.summary.focus).toHaveBeenCalledOnce();
  expect(solarRow.scrollIntoView).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(solarRow.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' });
});

test('a table hidden by Forward closes its restored row, so the next Back focuses it again', () => {
  const page = rowsPage([
    { path: '/sites/21', state: row(21) },
    { path: '/sites/21', state: { lgiSiteGuide: 21 } },
  ]);
  const solarRow = page.rows[0]!;
  syncSiteRow([21]);
  expect(closeRestoredRows()).toBe(true);
  expect(page.open()).toEqual([21]);
  page.at = 1;
  expect(closeRestoredRows()).toBe(false);
  expect(page.open()).toEqual([]);
  page.at = 0;
  syncSiteRow([21]);
  expect(page.open()).toEqual([21]);
  expect(solarRow.summary.focus).toHaveBeenCalledTimes(2);
});

test('Back opens the row an entry names and Forward closes it again, leaving the reader’s own rows open', () => {
  const page = rowsPage([
    { path: '/sites/21?sort=name', state: row(21) },
    { path: '/sites/51?sort=isk', state: row(51) },
    { path: '/sites?sort=type' },
  ]);
  const written = structuredClone(page.entries);
  page.go(1);
  expect(page.open()).toEqual([51]);
  expect(page.rows[1]!.summary.focus).not.toHaveBeenCalled();
  expect(page.rows[1]!.scrollIntoView).not.toHaveBeenCalled();
  page.go(0);
  expect(page.open()).toEqual([21]);
  page.go(1);
  expect(page.open()).toEqual([51]);
  page.rows[0]!.open = true;
  page.go(2);
  expect(page.open()).toEqual([21]);
  page.go(0);
  page.go(2);
  expect(page.open()).toEqual([21]);
  expect(page.entries).toEqual(written);
});

test('a guide page’s own entry keeps its address, and a filtered row gives its up', () => {
  const page = rowsPage([
    { path: '/sites' }, { path: '/sites/21' }, { path: '/sites/21', state: { lgiSiteGuide: 21 } },
    { path: '/sites/21?sort=isk', state: row(21) },
  ]);
  for (const at of [1, 2]) {
    page.go(at, []);
    page.go(at);
  }
  expect(page.open()).toEqual([]);
  expect(page.entries[1]).toEqual({ path: '/sites/21', state: null });
  page.go(3, [51]);
  expect(page.entries[3]).toEqual({ path: '/sites?sort=isk', state: null });
  expect(page.open()).toEqual([]);
});

test('a sort keeps the open row’s address and its place in both entries', () => {
  const page = rowsPage([{ path: '/sites/21?sort=name', state: row(21) }]);
  page.go(0);
  pushSiteSort('/sites?sort=isk&dir=asc');
  expect(page.entries[1]).toEqual({ path: '/sites/21?sort=isk&dir=asc', state: row(21) });
  page.rows[1]!.open = true;
  nameSiteRow(51);
  expect(page.entries[1]).toEqual({ path: '/sites/51?sort=isk&dir=asc', state: row(51) });
  page.go(0);
  page.go(1);
  expect(page.open()).toEqual([21, 51]);

  page.entries[1] = { path: '/sites', state: null };
  pushSiteSort('/sites?sort=type&dir=asc');
  expect(page.entries[2]).toEqual({ path: '/sites?sort=type&dir=asc', state: null });
});

test('the list opens the row its address names when it first shows', () => {
  const page = rowsPage([{ path: '/sites/21' }, { path: '/sites/21', state: { lgiSiteGuide: 21 } }]);
  page.at = 1;
  syncSiteRow([21]);
  expect(page.open()).toEqual([]);
  page.at = 0;
  syncSiteRow([21]);
  expect(page.open()).toEqual([21]);
  syncSiteRow([51]);
  expect(page.entries[0]!.path).toBe('/sites');
});
