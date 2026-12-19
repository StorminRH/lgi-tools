import { boardEndpoint } from '@/composition/board/api-contract';
import { type BoardMetrics, getBoardForUserOnView } from '@/composition/board/board-view';
import { getCurrentUserId } from '@/composition/session';
import { measureOwnedDataRead } from '@/app/api/owned-data-telemetry';
import { apiResponse } from '@/transport/api-response';

// authz: auth
// input: none
export async function GET(): Promise<Response> {
  const userId = await getCurrentUserId();
  if (!userId) {
    return apiResponse(boardEndpoint, 200, { characters: [], skillCatalog: [], history: [], refreshing: false });
  }
  const metrics: BoardMetrics = {};
  const board = await measureOwnedDataRead({
    endpoint: boardEndpoint,
    read: () => getBoardForUserOnView(userId, metrics),
    details: ({ refreshing }) => ({ ...metrics, refreshing }),
    returned: (value) => value.characters.length,
  });
  return apiResponse(boardEndpoint, 200, board);
}
