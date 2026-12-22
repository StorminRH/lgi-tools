import { refreshSde } from '@/composition/pipelines/sde-refresh';
import { hasSdeData } from '@/data/eve-data/sde-state';
import { resolveAllTrees } from '@/data/eve-data/tree-resolver';
import type { PostgresJsDb } from '@/lib/db-types';

/** A deployment may update the tree algorithm independently of SDE drift. */
export async function bootstrapSde(db: PostgresJsDb) {
  const { status, storedVersion, remoteVersion, summary } = await refreshSde(db, { policy: 'if-incomplete' });
  if (status === 'remote-unreachable' && !await hasSdeData(db)) {
    throw new Error('CCP SDE manifest unavailable for an incomplete database.');
  }
  const resolve = status === 'reingested' ? undefined : await resolveAllTrees(db);
  return { status, storedVersion, remoteVersion, summary, resolve };
}
