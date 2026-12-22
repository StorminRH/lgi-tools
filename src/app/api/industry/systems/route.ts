import { systemsEndpoint } from '@/data/eve-data/api-contract';
import { getSystemSearchIndex } from '@/data/eve-data/universe-assets';
import { apiResponse } from '@/transport/api-response';
import { withContentEtag } from '@/transport/content-etag';

// authz: public
// input: none
export async function GET(): Promise<Response> {
  const systems = await getSystemSearchIndex();
  return withContentEtag(apiResponse(systemsEndpoint, 200, { systems }));
}
