import { blueprintsEndpoint } from '@/features/industry-planner/api-contract';
import { getBlueprintSearchIndex } from '@/features/industry-planner/queries';
import { apiResponse } from '@/transport/api-response';
import { withContentEtag } from '@/transport/content-etag';

// authz: public
// input: none
export async function GET(): Promise<Response> {
  const blueprints = await getBlueprintSearchIndex();
  return withContentEtag(apiResponse(blueprintsEndpoint, 200, { blueprints }));
}
