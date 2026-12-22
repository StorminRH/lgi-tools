import { stationsEndpoint } from '@/data/eve-data/api-contract';
import { getManufacturingStationIndex } from '@/data/eve-data/queries';
import { apiResponse } from '@/transport/api-response';
import { withContentEtag } from '@/transport/content-etag';

// authz: public
// input: none
export async function GET(): Promise<Response> {
  const stations = await getManufacturingStationIndex();
  return withContentEtag(apiResponse(stationsEndpoint, 200, { stations }));
}
