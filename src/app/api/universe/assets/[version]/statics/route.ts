import { versionedAssetRoute } from '@/app/api/universe/assets/versioned-asset-route';
import { loadStaticsAsset } from '@/composition/catalogue-assets';
import { staticsAssetEndpoint } from '@/data/wh-statics/api-contract';

// authz: public
// input: path
export const GET = versionedAssetRoute(staticsAssetEndpoint, loadStaticsAsset);
