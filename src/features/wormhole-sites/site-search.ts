import { displayableResources } from './resource-display';
import { matchesClassFilter, siteClassSet } from './site-filter';
import { primarySiteIsk } from './site-type';
import type { SiteDetail, WormholeClass } from './types';

const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

export function matchesSiteText(text: string, query: string): boolean {
  return normalize(text).includes(normalize(query));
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

function sortValue(site: SiteDetail, sort: string) {
  switch (sort) {
    case 'class': return Number(siteClassSet(site)[0]?.slice(1) ?? 7);
    case 'dps': return -peakDps(site);
    case 'value': return -(primarySiteIsk(site) ?? -1);
    default: return 0;
  }
}

export function siteCandidates(sites: SiteDetail[], classes: WormholeClass[], query: string, sort: string) {
  return sites.filter(site => matchesClassFilter(siteClassSet(site), classes)
    && (matchesSiteText(site.name, query)
      || displayableResources(site.resources).some(r => matchesSiteText(r.resourceName, query))))
    .sort((a, b) => sortValue(a, sort) - sortValue(b, sort) || a.name.localeCompare(b.name, 'en'));
}

/** Whether a keydown is a bare "/" pressed outside any editable field. */
export function isSearchShortcut(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'altKey' | 'ctrlKey' | 'target'>,
): boolean {
  if (event.key !== '/' || event.metaKey || event.altKey || event.ctrlKey) return false;
  return !(event.target as HTMLElement | null)?.closest('input,textarea,select,[contenteditable]');
}
