import { mapEditorData } from '@/composition/map-access';
import { checkUserId } from '@/composition/route-guards';
import { mapEditorEndpoint } from '@/data/maps/api-contract';
import { forbiddenFailure } from '@/lib/failure';
import { apiResponse, withCacheControl } from '@/transport/api-response';

// authz: auth
// input: path
export async function GET(_request: Request, { params }: { params: Promise<{ mapId: string }> }) {
  const viewer = await checkUserId();
  if (!viewer.ok) return apiResponse(mapEditorEndpoint, 401, viewer.failure);
  const parsed = mapEditorEndpoint.params.safeParse(await params);
  const editor = parsed.success ? await mapEditorData(viewer.userId, parsed.data.mapId) : null;
  if (!editor) return apiResponse(mapEditorEndpoint, 403, forbiddenFailure('map_admin_required', 'Map admin access is required'));
  return withCacheControl(apiResponse(mapEditorEndpoint, 200, editor), 'private, no-store');
}
