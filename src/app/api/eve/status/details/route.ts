import { connection } from 'next/server';
import { getEsiHealth } from '@/composition/esi-health';
import { eveStatusSections } from '@/composition/eve-status-sections';
import { STATUS_CACHE_CONTROL, statusDetailsEndpoint } from '@/data/eve-status/api-contract';
import { getIngestedSdeBuild, getNavServerStatus } from '@/data/eve-status/queries';
import { apiResponse, withCacheControl } from '@/transport/api-response';

// authz: public
// input: none
export async function GET() {
  await connection();
  const [{ status }, sde, esi] = await Promise.all([getNavServerStatus(), getIngestedSdeBuild(), getEsiHealth()]);
  const sections = eveStatusSections({ status, sde, esi });
  return withCacheControl(apiResponse(statusDetailsEndpoint, 200, sections), STATUS_CACHE_CONTROL);
}
