import { getCapitalShipyardHullIds, getIndustryTargetFilterSets, getProductionModifiers, getStructureTypes } from '@/data/eve-data/queries';
import { getAvailableCorpStructuresForUser } from '@/composition/sync/corp-structures-sync';
import { listCustomStructures } from '@/features/custom-structures/queries';
import { availableStructuresEndpoint } from '@/features/industry-planner/api-contract';
import {
  buildAvailableStructures,
  collectModifierSourceTypeIds,
} from '@/features/industry-planner/available-structures';
import { getCurrentUserId } from '@/composition/session';
import { apiResponse } from '@/transport/api-response';
import { COMPACT_RESPONSE_HEADER } from '@/transport/endpoint';

// authz: auth
// input: none
export async function GET(request: Request): Promise<Response> {
  const userId = await getCurrentUserId();
  if (!userId) return apiResponse(availableStructuresEndpoint, 200, { structures: [], targetFilterSets: [], refreshing: false });

  const [custom, { structures: corp, refreshing }, structureTypes, capitalHulls] = await Promise.all([
    listCustomStructures(userId),
    getAvailableCorpStructuresForUser(userId),
    getStructureTypes(),
    getCapitalShipyardHullIds(),
  ]);
  if (custom.length === 0 && corp.length === 0) {
    return apiResponse(availableStructuresEndpoint, 200, { structures: [], targetFilterSets: [], refreshing });
  }

  const [modifiers, targetFilterSets] = await Promise.all([
    getProductionModifiers(collectModifierSourceTypeIds(custom, corp)),
    getIndustryTargetFilterSets(),
  ]);
  const hulls = structureTypes.map((t) => ({ ...t, hostsCapitals: capitalHulls.includes(t.typeId) }));
  const rows = buildAvailableStructures(custom, corp, hulls, modifiers);
  const structures = request.headers.get(COMPACT_RESPONSE_HEADER) === '1'
    ? rows
    : rows.map((row) => ({ ...row, targetFilterSets }));
  return apiResponse(availableStructuresEndpoint, 200, { structures, targetFilterSets, refreshing });
}
