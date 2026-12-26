import { formatIskShort } from '@/lib/format/isk';
import { peakDps } from '../site-search';
import { isWaveDrivenSiteType } from '../site-type';
import type { SiteDetail, SiteResource } from '../types';
import { SITE_TYPE_LABEL, siteClassPill } from './wormhole-styles';

export function deriveSiteCardHeaderView(site: SiteDetail, resources: SiteResource[]) {
  return {
    peak: peakDps(site),
    ehp: Math.round(site.waves.reduce((n, wave) => n + wave.ehpTotal, 0) / 1000),
    volume: resources.reduce((n, row) => n + (row.volumeM3 ?? 0), 0),
    defenders: site.waves.flatMap(w => w.npcs).reduce((n, npc) => n + npc.quantity, 0),
    waveValue: formatIskShort(site.blueLootIsk, { unit: true }),
    isWaveDriven: isWaveDrivenSiteType(site.siteType),
    classPill: siteClassPill(site),
    type: SITE_TYPE_LABEL[site.siteType],
  };
}
