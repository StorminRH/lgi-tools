import { systemStaticsEndpoint } from '@/data/wh-statics/api-contract';
import { getStaticTypeCodes } from '@/data/wh-statics/system-lookup';
import { apiResponse } from '@/transport/api-response';

// authz: public
// input: path
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ systemId: string }> },
): Promise<Response> {
  const parsed = systemStaticsEndpoint.params.safeParse(await params);
  if (!parsed.success) {
    return apiResponse(systemStaticsEndpoint, 200, { statics: [] });
  }
  const statics = await getStaticTypeCodes(parsed.data.systemId);
  const response = apiResponse(systemStaticsEndpoint, 200, { statics: [...statics] });
  response.headers.set('Cache-Control', 'public, max-age=60');
  return response;
}
