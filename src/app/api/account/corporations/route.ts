import { getCorporationsOnView } from '@/composition/sync/corp-structures-sync';
import { getCurrentUserId } from '@/composition/session';
import { corporationsEndpoint } from '@/features/owned-structures/api-contract';
import { apiResponse, withCacheControl } from '@/transport/api-response';

// authz: auth
// input: none
export async function GET(): Promise<Response> {
  const userId = await getCurrentUserId();
  const summary = userId ? await getCorporationsOnView(userId) : { corporations: [], refreshing: false };
  return withCacheControl(apiResponse(corporationsEndpoint, 200, summary), 'private, no-store');
}
