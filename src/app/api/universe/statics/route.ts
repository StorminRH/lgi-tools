import { connection } from 'next/server';
import { staticsVersion } from '@/composition/catalogue-assets';
import { staticsVersionEndpoint } from '@/data/wh-statics/api-contract';
import { apiResponse, withCacheControl } from '@/transport/api-response';

// authz: public
// input: none
export async function GET() {
  await connection();
  const version = await staticsVersion();
  return withCacheControl(apiResponse(staticsVersionEndpoint, 200, { version }), 'no-store');
}
