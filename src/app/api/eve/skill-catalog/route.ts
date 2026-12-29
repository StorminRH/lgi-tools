import { skillCatalogEndpoint } from '@/data/eve-data/api-contract';
import { getSkillCatalog } from '@/data/eve-data/character-facts';
import { apiResponse } from '@/transport/api-response';
import { withContentEtag } from '@/transport/content-etag';

// authz: public
// input: none
export async function GET(): Promise<Response> {
  const groups = await getSkillCatalog();
  return withContentEtag(apiResponse(skillCatalogEndpoint, 200, { groups }));
}
