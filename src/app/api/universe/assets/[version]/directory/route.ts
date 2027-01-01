import { versionedAssetRoute } from '@/app/api/universe/assets/versioned-asset-route';
import { compactDirectoryEndpoint } from '@/data/eve-data/api-contract';
import { packDirectory } from '@/data/eve-data/compact-directory';
import { getSystemDirectory } from '@/data/eve-data/universe-assets';

// authz: public
// input: path
export const GET = versionedAssetRoute(compactDirectoryEndpoint, async () => packDirectory(await getSystemDirectory()));
