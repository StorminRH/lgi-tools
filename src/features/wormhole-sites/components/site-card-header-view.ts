import { formatIskShort } from '@/lib/format/isk';
import { displayableResources } from '../resource-display';
import { peakDps } from '../site-search';
import { isWaveDrivenSiteType } from '../site-type';
import type { SiteDetail } from '../types';
import { SITE_TYPE_LABEL, siteClassPill } from './wormhole-styles';

function summary(site: SiteDetail) {
  const resources = displayableResources(site.resources);
  const npcs = site.waves.flatMap(w => w.npcs);
  return {
    peak: peakDps(site),
    ehp: Math.round(site.waves.reduce((n, wave) => n + wave.ehpTotal, 0) / 1000),
    volume: resources.reduce((n, row) => n + (row.volumeM3 ?? 0), 0),
    npcs,
    defenders: npcs.reduce((n, npc) => n + npc.quantity, 0),
    waveValue: formatIskShort(site.blueLootIsk, { unit: true }),
    isWaveDriven: isWaveDrivenSiteType(site.siteType),
    classPill: siteClassPill(site),
    type: SITE_TYPE_LABEL[site.siteType],
  };
}

const summaries = new WeakMap<SiteDetail, ReturnType<typeof summary>>();

/** The immutable card data shared by the header and disclosure button. */
export function deriveSiteCardHeaderView(site: SiteDetail) {
  const cached = summaries.get(site);
  if (cached) return cached;
  const value = summary(site);
  summaries.set(site, value);
  return value;
}
