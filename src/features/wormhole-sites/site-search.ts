import { displayableResources } from './resource-display';
import { matchesClassFilter, siteClassSet } from './site-filter';
import { primarySiteIsk } from './site-type';
import type { SiteDetail, WormholeClass } from './types';

const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

export function matchesSiteText(text: string, query: string): boolean {
  const wanted = normalize(query);
  // A query of symbols alone finds nothing; only a blank one matches everything.
  return wanted ? normalize(text).includes(wanted) : !query.trim();
}

export function orderedResources(site: SiteDetail, query = '') {
  const weight = (name: string) => Number(matchesSiteText(name, query));
  return displayableResources(site.resources).sort((a, b) =>
    weight(b.resourceName) - weight(a.resourceName) ||
    (b.effectiveIsk ?? 0) - (a.effectiveIsk ?? 0));
}

export function scannerSite(sites: SiteDetail[], paste: string) {
  const names = new Set(paste.split(/[\t\r\n]/).map(text => text.trim().toLowerCase()));
  const found = sites.filter(site => names.has(site.name.toLowerCase()));
  return found.length === 1 ? found[0] : undefined;
}

export const peakDps = (site: SiteDetail) => Math.max(0, ...site.waves.map(wave => wave.dpsTotal));

/** Resource totals a card shows after a price refresh, by site id. Absent means it still shows the stored total. */
export type LiveTotals = ReadonlyMap<number, number>;

function shownTotal(site: SiteDetail, totals: LiveTotals): number {
  return totals.get(site.id)
    ?? displayableResources(site.resources).reduce((sum, resource) => sum + (resource.effectiveIsk ?? 0), 0);
}

/** Records the total a card shows, handing back the same map when nothing changed. */
export function withTotal(totals: LiveTotals, site: SiteDetail, total: number): LiveTotals {
  return shownTotal(site, totals) === total ? totals : new Map(totals).set(site.id, total);
}

function sortValue(site: SiteDetail, sort: string, totals: LiveTotals) {
  switch (sort) {
    case 'class': return Number(siteClassSet(site)[0]?.slice(1) ?? 7);
    case 'dps': return -peakDps(site);
    case 'value': return -(primarySiteIsk({ ...site, resourceValueIsk: shownTotal(site, totals) }) ?? -1);
    default: return 0;
  }
}

export function siteCandidates(
  sites: SiteDetail[], classes: WormholeClass[], query: string, sort: string, totals: LiveTotals = new Map(),
) {
  return sites.filter(site => matchesClassFilter(siteClassSet(site), classes)
    && (matchesSiteText(site.name, query)
      || displayableResources(site.resources).some(r => matchesSiteText(r.resourceName, query))))
    .sort((a, b) => sortValue(a, sort, totals) - sortValue(b, sort, totals) || a.name.localeCompare(b.name, 'en'));
}

/** Whether a keydown is a bare "/" pressed outside any editable field. */
export function isSearchShortcut(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'altKey' | 'ctrlKey' | 'target'>,
): boolean {
  if (event.key !== '/' || event.metaKey || event.altKey || event.ctrlKey) return false;
  return !(event.target as HTMLElement | null)?.closest('input,textarea,select,[contenteditable]');
}
