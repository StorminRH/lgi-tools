import { connection } from 'next/server';
import { universeAssetManifestEndpoint } from '@/data/eve-data/api-contract';
import { getCachedUniverseVersion } from '@/data/eve-data/universe-assets';
import { dependencyUnavailableFailure } from '@/lib/failure';
import {
  apiResponse,
  withCacheControl,
} from '@/transport/api-response';

// authz: public
// input: none
export async function GET(): Promise<Response> {
  await connection();
  const version = await getCachedUniverseVersion();
  const response = version === null
    ? apiResponse(
        universeAssetManifestEndpoint,
        503,
        dependencyUnavailableFailure(
          'sde_unavailable',
          503,
          { detail: 'Universe assets are unavailable until the SDE is ingested.' },
        ),
      )
    : apiResponse(universeAssetManifestEndpoint, 200, { version });
  return withCacheControl(response, 'no-store');
}
