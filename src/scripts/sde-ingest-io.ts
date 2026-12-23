import { SDE_META_KEY_FINGERPRINT } from '@/data/eve-data/constants';
import { getSdeMetaValue } from '@/data/eve-data/meta';
import { hasSdeData } from '@/data/eve-data/sde-state';
import type { PostgresJsDb } from '@/lib/db-types';

/** Restores can be incomplete even when their filename is correct. */
export async function seedMatchesManifest(db: PostgresJsDb, fingerprint: string): Promise<boolean> {
  const stored = await getSdeMetaValue(db, SDE_META_KEY_FINGERPRINT);
  return stored === fingerprint && await hasSdeData(db, true);
}
