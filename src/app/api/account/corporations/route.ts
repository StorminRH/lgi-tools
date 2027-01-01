import { measureOwnedDataRead } from '@/app/api/owned-data-telemetry';
import { getCorporationsOnView } from '@/composition/sync/corp-structures-sync';
import { getCurrentUserId } from '@/composition/session';
import { corporationsEndpoint } from '@/features/owned-structures/api-contract';
import { apiResponse, withCacheControl } from '@/transport/api-response';

// authz: auth
// input: none
export async function GET(): Promise<Response> {
  const userId = await getCurrentUserId();
  const summary = userId ? await measureOwnedDataRead({
    endpoint: corporationsEndpoint,
    read: () => getCorporationsOnView(userId),
    returned: (value) => value.corporations.length,
  }) : { corporations: [], refreshing: false };
  return withCacheControl(apiResponse(corporationsEndpoint, 200, summary), 'private, no-store');
}
