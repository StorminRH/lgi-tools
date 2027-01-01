import { versionedAssetRoute } from '@/app/api/universe/assets/versioned-asset-route';
import { loadSystemsAsset } from '@/composition/catalogue-assets';
import { versionedSystemsEndpoint } from '@/data/eve-data/api-contract';

// authz: public
// input: path
export const GET = versionedAssetRoute(versionedSystemsEndpoint, loadSystemsAsset);
