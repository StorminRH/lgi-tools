import { versionedAssetRoute } from '@/app/api/universe/assets/versioned-asset-route';
import { loadStationsAsset } from '@/composition/catalogue-assets';
import { versionedStationsEndpoint } from '@/data/eve-data/api-contract';

// authz: public
// input: path
export const GET = versionedAssetRoute(versionedStationsEndpoint, loadStationsAsset);
