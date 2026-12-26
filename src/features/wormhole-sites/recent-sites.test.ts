import { afterEach, expect, test, vi } from 'vitest';
import { readRecent, withVisit, writeRecent } from './recent-sites';

afterEach(() => vi.unstubAllGlobals());

test('a visit goes first, moves up when repeated and pushes out the sixth site', () => {
  expect(withVisit([], 21)).toEqual([21]);
  expect(withVisit([1, 2, 3], 2)).toEqual([2, 1, 3]);
  expect(withVisit([1, 2, 3], 1)).toEqual([1, 2, 3]);
  expect(withVisit([1, 2, 3, 4, 5], 6)).toEqual([6, 1, 2, 3, 4]);
});

test('visits are kept for the tab, and stored text that is not a list of ids reads as none', () => {
  const stored = new Map<string, string>();
  vi.stubGlobal('window', { sessionStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  } });
  expect(readRecent()).toEqual([]);
  writeRecent([51, 21]);
  expect(readRecent()).toEqual([51, 21]);
  for (const text of ['{', '{"id":21}', '["21"]']) {
    stored.set('lgi.sites.recent', text);
    expect(readRecent()).toEqual([]);
  }
});
