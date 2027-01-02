import { versionedAssetRoute } from '@/app/api/universe/assets/versioned-asset-route';
import { loadBlueprintsAsset } from '@/composition/catalogue-assets';
import { versionedBlueprintsEndpoint } from '@/features/industry-planner/api-contract';

// authz: public
// input: path
export const GET = versionedAssetRoute(versionedBlueprintsEndpoint, loadBlueprintsAsset);
