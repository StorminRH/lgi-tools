import { siteEwarTotals } from './ewar';
import { siteClassRange, wormholeClassRank } from './site-class';
import { primarySiteIsk, SITE_TYPE_DISPLAY_ORDER } from './site-type';
import type { SiteDetail } from './types';

const SORTABLE_KEYS = [
  'name',
  'type',
  'isk',
  'blueLoot',
  'scrams',
  'class',
] as const;

export type SortableKey = (typeof SORTABLE_KEYS)[number];
export type SortDir = 'asc' | 'desc';

export function parseTableSort(params: Pick<URLSearchParams, 'getAll'>): {
  sortKey: SortableKey | null;
  sortDir: SortDir;
} {
  const keys = params.getAll('sort');
  const dirs = params.getAll('dir');
  const sortKey = keys.length === 1 ? SORTABLE_KEYS.find(key => key === keys[0]) ?? null : null;
  const sortDir = dirs.length === 1 && dirs[0] === 'asc' ? 'asc' : 'desc';
  return { sortKey, sortDir };
}

export function defaultDirFor(key: SortableKey): SortDir {
  if (key === 'name' || key === 'type' || key === 'class') return 'asc';
  return 'desc';
}

/** The Scrams column value, shared by the table cell and its sort. */
export function siteScramTotal(s: SiteDetail): number {
  return siteEwarTotals(s).scram;
}

function valueFor(s: SiteDetail, key: SortableKey): string | number | null {
  switch (key) {
    case 'name':     return s.name;
    case 'type':     return SITE_TYPE_DISPLAY_ORDER.indexOf(s.siteType);
    case 'isk':      return primarySiteIsk(s);
    case 'blueLoot': return s.blueLootIsk;
    case 'scrams':   return siteScramTotal(s);
    case 'class': {
      const range = siteClassRange(s);
      return range ? wormholeClassRank(range.min) : null;
    }
  }
}

export function sortSitesForTable(
  sites: SiteDetail[],
  sortKey: SortableKey | null,
  sortDir: SortDir,
): SiteDetail[] {
  if (sortKey === null) return sites;
  const mult = sortDir === 'asc' ? 1 : -1;
  return [...sites].sort((a, b) => {
    const av = valueFor(a, sortKey);
    const bv = valueFor(b, sortKey);
    if (av === null && bv === null) return 0;
    if (av === null) return 1;
    if (bv === null) return -1;
    if (typeof av === 'string' && typeof bv === 'string') {
      return av.localeCompare(bv, 'en') * mult;
    }
    return ((av as number) - (bv as number)) * mult;
  });
}
