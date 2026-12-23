import { connection } from 'next/server';
import { universeAssetManifestEndpoint } from '@/data/eve-data/api-contract';
import { composeUniverseAssetVersion } from '@/data/eve-data/universe-assets';
import { getCachedSdeVersion } from '@/data/eve-data/meta';
import { dependencyUnavailableFailure } from '@/lib/failure';
import {
  apiResponse,
  withCacheControl,
} from '@/transport/api-response';

// authz: public
// input: none
export async function GET(): Promise<Response> {
  await connection();
  const { version, installedRelease, assetIdentity } = await getCachedSdeVersion();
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
    : apiResponse(universeAssetManifestEndpoint, 200, { version: composeUniverseAssetVersion(version, installedRelease, assetIdentity) });
  return withCacheControl(response, 'no-store');
}
