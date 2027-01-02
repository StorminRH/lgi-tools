import type { NextRequest } from 'next/server';
import type {
  SiteListApiItem,
} from '@/features/wormhole-sites/api-contract';
import { SITE_LIST_CACHE_CONTROL, sitesEndpoint } from '@/features/wormhole-sites/api-contract';
import { listSites } from '@/features/wormhole-sites/queries';
import { parseSitesQuery } from '@/features/wormhole-sites/sites-query';
import type { SiteListItem } from '@/features/wormhole-sites/types';
import { apiResponse, withCacheControl } from '@/transport/api-response';

function toApiShape({ resourceValueIsk, ...rest }: SiteListItem): SiteListApiItem {
  return { ...rest, sheetResourceValueIsk: resourceValueIsk };
}

// authz: public
// input: query
export async function GET(request: NextRequest): Promise<Response> {
  const parsed = parseSitesQuery(request.nextUrl.searchParams);
  if (!parsed.ok) {
    return apiResponse(sitesEndpoint, 400, parsed.failure);
  }

  const result: SiteListItem[] = await listSites({
    type: parsed.data.type,
    wormholeClass: parsed.data.class,
  });

  return withCacheControl(apiResponse(sitesEndpoint, 200, result.map(toApiShape)), SITE_LIST_CACHE_CONTROL);
}
