import type { SiteDetail as ApiSiteDetail } from './api-contract';
import type { siteForDisplay } from './site-presentation';

export type { SiteType, WormholeClass } from './site-taxonomy';

/** One site row: the detail contract without its waves and resources. */
export type SiteListItem = Omit<ApiSiteDetail, 'waves' | 'resources'>;

/** Views only consume fields that cross the page's server/client boundary. */
export type SiteDetail = ReturnType<typeof siteForDisplay>;
export type SiteResource = SiteDetail['resources'][number];
export type Wave = SiteDetail['waves'][number];
export type Npc = Wave['npcs'][number];
