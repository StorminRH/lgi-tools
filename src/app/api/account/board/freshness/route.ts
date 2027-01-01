import { measureOwnedDataRead } from '@/app/api/owned-data-telemetry';
import { boardFreshnessEndpoint } from '@/composition/board/api-contract';
import { type BoardMetrics, getBoardFreshnessOnView } from '@/composition/board/board-view';
import { getCurrentUserId } from '@/composition/session';
import { unauthenticatedFailure } from '@/lib/failure';
import { apiResponse, withCacheControl } from '@/transport/api-response';

// authz: auth
// input: none
export async function GET(): Promise<Response> {
  const userId = await getCurrentUserId();
  if (!userId) return apiResponse(boardFreshnessEndpoint, 401, unauthenticatedFailure());
  const metrics: BoardMetrics = {};
  const refreshing = await measureOwnedDataRead({
    endpoint: boardFreshnessEndpoint,
    read: () => getBoardFreshnessOnView(userId, metrics),
    details: (state) => ({ ...metrics, refreshing: state }),
    returned: () => 0,
  });
  return withCacheControl(apiResponse(boardFreshnessEndpoint, 200, refreshing), 'private, no-store');
}
