import { ensureSdeAssets } from '@/composition/pipelines/sde-publication';
import { refreshSde } from '@/composition/pipelines/sde-refresh';
import { classifySdeFailure } from '@/data/eve-data/sde-failure';
import { hasSdeData } from '@/data/eve-data/sde-state';
import { resolveAllTrees } from '@/data/eve-data/tree-resolver';
import { withSdeWrite } from '@/db/sde-session';
import type { PostgresJsDb } from '@/lib/db-types';

// A complete installation never imports here, so only the release check can
// fail. A malformed manifest must not skip the tree and asset checks.
async function checkRelease(db: PostgresJsDb) {
  try {
    return await refreshSde(db, { policy: 'if-incomplete' });
  } catch (error) {
    if (!await hasSdeData(db)) throw error;
    console.warn('[sde] release check failed:', classifySdeFailure(error).reason);
    return { status: 'check-failed' as const, storedVersion: null, remoteVersion: null, summary: undefined };
  }
}

/** A deployment may update the tree algorithm independently of SDE drift. */
export async function bootstrapSde(db: PostgresJsDb) {
  const { status, storedVersion, remoteVersion, summary } = await checkRelease(db);
  if (status === 'remote-unreachable' && !await hasSdeData(db)) {
    throw new Error('CCP SDE manifest unavailable for an incomplete database.');
  }
  const resolve = status === 'reingested' ? undefined : await withSdeWrite(db, resolveAllTrees);
  const assets = status === 'reingested' ? undefined : await ensureSdeAssets(db);
  return { status, storedVersion, remoteVersion, summary, resolve, assets };
}
