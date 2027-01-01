import { connection } from 'next/server';
import { atlasVersions } from '@/composition/catalogue-assets';
import { staticsVersionEndpoint } from '@/data/wh-statics/api-contract';
import { apiResponse, withCacheControl } from '@/transport/api-response';

// authz: public
// input: none
export async function GET() {
  await connection();
  const { statics } = await atlasVersions();
  return withCacheControl(apiResponse(staticsVersionEndpoint, 200, { version: statics }), 'no-store');
}
