import { getFullSession } from '@/composition/session';
import { getStructureRigs, getStructureTypes } from '@/data/eve-data/queries';
import { structureManagerEndpoint } from '@/features/custom-structures/api-contract';
import { listCustomStructures } from '@/features/custom-structures/queries';
import { unauthenticatedFailure } from '@/lib/failure';
import { apiResponse, withCacheControl } from '@/transport/api-response';

// authz: auth
// input: none
export async function GET(): Promise<Response> {
  const session = await getFullSession();
  if (!session || session.characterId == null) {
    return apiResponse(structureManagerEndpoint, 401, unauthenticatedFailure());
  }
  const [structureTypes, structureRigs, initialCustom] = await Promise.all([
    getStructureTypes(),
    getStructureRigs(),
    listCustomStructures(session.user.id),
  ]);
  return withCacheControl(apiResponse(structureManagerEndpoint, 200, {
    owner: { userId: session.user.id, characterId: session.characterId },
    structureTypes,
    structureRigs,
    initialCustom,
  }), 'private, no-store');
}
