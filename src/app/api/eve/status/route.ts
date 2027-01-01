import { connection } from 'next/server';
import { statusCacheControl, statusEndpoint } from '@/data/eve-status/api-contract';
import { getPublicServerStatus } from '@/data/eve-status/on-view';
import { apiResponse, withCacheControl } from '@/transport/api-response';

// authz: public
// input: none
export async function GET() {
  await connection();
  const asOf = Date.now();
  const status = await getPublicServerStatus();
  return withCacheControl(apiResponse(statusEndpoint, 200, { status, asOf }), statusCacheControl(status));
}
