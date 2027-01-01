import { readEnv } from '@/lib/env';
import { siteClassSet } from './site-filter';
import type { ApiSiteDetail } from './api-contract';

function samplePairKeys(site: ApiSiteDetail): string[] {
  const classes = siteClassSet(site);
  return classes.length === 0
    ? [`${site.siteType}:none`]
    : classes.map((wormholeClass) => `${site.siteType}:${wormholeClass}`);
}

export function selectDevSampleSites(sites: ApiSiteDetail[]): ApiSiteDetail[] | null {
  if (process.env.NODE_ENV !== 'development' || readEnv('LGI_SITES_SAMPLE') !== '1') {
    return null;
  }

  const selectedIds = new Set<number>();
  const coveredPairs = new Set<string>();
  const canonicalSites = sites.toSorted((left, right) => left.id - right.id);

  for (const site of canonicalSites) {
    const pairKeys = samplePairKeys(site);
    if (pairKeys.some((key) => !coveredPairs.has(key))) selectedIds.add(site.id);
    for (const key of pairKeys) coveredPairs.add(key);
  }

  return sites.filter((site) => selectedIds.has(site.id));
}
