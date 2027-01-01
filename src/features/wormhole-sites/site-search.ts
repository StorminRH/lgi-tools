import { fuzzyMatch } from '@/platform/search/match';
import { displayableResources } from './resource-display';
import { matchesClassFilter, siteClassSet } from './site-filter';
import { primarySiteIsk } from './site-type';
import type { SiteDetail, WormholeClass } from './types';

/** Whether a site or resource name is one the current search found. */
export type TextMatch = (text: string) => boolean;

/** A name scoring under this share of the best one only shares scattered letters with the search. */
const LOOSE_MATCH_SHARE = 0.5;

/**
 * The names a search finds, or undefined for a blank one. Loose matches show
 * only while nothing fits clearly better, so a typo still finds its site and
 * "C50" leaves C540 out. Scoring covers every site whatever the class filter,
 * so filtering the best match away never lets a loose one in.
 */
export function siteTextMatch(sites: SiteDetail[], query: string): TextMatch | undefined {
  if (!query.trim()) return undefined;
  // "c-320" has to find Fullerite-C320, and a query of symbols alone finds nothing.
  const wanted = query.replace(/[^a-z0-9\s]/gi, '').trim();
  if (!wanted) return () => false;
  const names = new Set(sites.flatMap(site =>
    [site.name, ...displayableResources(site.resources).map(r => r.resourceName)]));
  const scored = [...names].flatMap(name => {
    const match = fuzzyMatch(wanted, name);
    return match ? [{ name, score: match.score }] : [];
  });
  const cutoff = LOOSE_MATCH_SHARE * Math.max(...scored.map(({ score }) => score));
  const found = new Set(scored.filter(({ score }) => score >= cutoff).map(({ name }) => name));
  return text => found.has(text);
}

export function orderedResources(site: SiteDetail, matches?: TextMatch) {
  const weight = (name: string) => Number(matches?.(name) ?? false);
  return displayableResources(site.resources).toSorted((a, b) =>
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
  sites: SiteDetail[], classes: WormholeClass[], matches: TextMatch | undefined, sort: string, totals: LiveTotals = new Map(),
) {
  return sites.filter(site => matchesClassFilter(siteClassSet(site), classes)
    && (!matches || matches(site.name) || displayableResources(site.resources).some(r => matches(r.resourceName))))
    .sort((a, b) => sortValue(a, sort, totals) - sortValue(b, sort, totals) || a.name.localeCompare(b.name, 'en'));
}

/** Whether a keydown is a bare "/" pressed outside any editable field. */
export function isSearchShortcut(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'altKey' | 'ctrlKey' | 'target'>,
): boolean {
  if (event.key !== '/' || event.metaKey || event.altKey || event.ctrlKey) return false;
  return !(event.target as HTMLElement | null)?.closest('input,textarea,select,[contenteditable]');
}
