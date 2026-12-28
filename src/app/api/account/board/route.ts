import { boardEndpoint } from '@/composition/board/api-contract';
import { type BoardMetrics, getBoardForUserOnView } from '@/composition/board/board-view';
import { getCurrentUserId } from '@/composition/session';
import { measureOwnedDataRead } from '@/app/api/owned-data-telemetry';
import { apiResponse } from '@/transport/api-response';
import { COMPACT_RESPONSE_HEADER } from '@/transport/endpoint';
import { getSkillCatalog } from '@/data/eve-data/character-facts';

// authz: auth
// input: none
export async function GET(request: Request): Promise<Response> {
  const userId = await getCurrentUserId();
  const compact = request.headers.get(COMPACT_RESPONSE_HEADER) === '1';
  if (!userId) {
    const empty = { characters: [], history: [], refreshing: false };
    const body = compact ? empty : { ...empty, skillCatalog: [] };
    return apiResponse(boardEndpoint, 200, body);
  }
  const metrics: BoardMetrics = {};
  const board = await measureOwnedDataRead({
    endpoint: boardEndpoint,
    read: () => getBoardForUserOnView(userId, metrics),
    details: ({ refreshing }) => ({ ...metrics, refreshing }),
    returned: (value) => value.characters.length,
  });
  const body = compact ? board : { ...board, skillCatalog: await getSkillCatalog() };
  return apiResponse(boardEndpoint, 200, body);
}
