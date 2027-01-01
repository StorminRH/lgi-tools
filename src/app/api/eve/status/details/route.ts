import { connection } from 'next/server';
import { getEsiHealth } from '@/composition/esi-health';
import { eveStatusSections } from '@/composition/eve-status-sections';
import { statusCacheControl, statusDetailsEndpoint } from '@/data/eve-status/api-contract';
import { getPublicServerStatus } from '@/data/eve-status/on-view';
import { getIngestedSdeBuild } from '@/data/eve-status/queries';
import { apiResponse, withCacheControl } from '@/transport/api-response';

// authz: public
// input: none
export async function GET() {
  await connection();
  const asOf = Date.now();
  const [status, sde, esi] = await Promise.all([getPublicServerStatus(), getIngestedSdeBuild(), getEsiHealth()]);
  const sections = eveStatusSections({ status, sde, esi });
  return withCacheControl(apiResponse(statusDetailsEndpoint, 200, { status, asOf, sections }), statusCacheControl(status));
}
