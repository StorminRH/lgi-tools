import { versionedAssetRoute } from '@/app/api/universe/assets/versioned-asset-route';
import { loadGroupsAsset } from '@/composition/catalogue-assets';
import { versionedGroupsEndpoint } from '@/data/eve-data/api-contract';

// authz: public
// input: path
export const GET = versionedAssetRoute(versionedGroupsEndpoint, loadGroupsAsset);
