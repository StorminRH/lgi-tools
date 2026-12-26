import { isWaveDrivenSiteType } from '../site-type';
import type { SiteDetail, SiteType } from '../types';

const RESOURCE_SECTION_COPY = {
  ore:    { label: 'Ore deposits', footer: 'Total ore value' },
  gas:    { label: 'Gas clouds', footer: 'Total gas value' },
  relic:  { label: 'Hackable containers', footer: 'Total container value' },
  data:   { label: 'Hackable containers', footer: 'Total container value' },
  combat: { label: 'Resources', footer: 'Total value' },
} satisfies Record<SiteType, { label: string; footer: string }>;

export type SiteDetailsView = {
  isWaveDriven: boolean;
  hasWaves: boolean;
  sectionLabel: string;
  footerLabel: string;
};

export function deriveSiteDetailsView(site: SiteDetail): SiteDetailsView {
  const copy = RESOURCE_SECTION_COPY[site.siteType];
  return {
    isWaveDriven: isWaveDrivenSiteType(site.siteType),
    hasWaves: site.waves.length > 0,
    sectionLabel: copy.label,
    footerLabel: copy.footer,
  };
}
