import { eq, inArray } from 'drizzle-orm';
import { cacheLife, cacheTag } from 'next/cache';
import { db } from '@/db';
import { withColdStartRetry } from '@/lib/neon-cold-start-retry';
import {
  SDE_ASSET_IDENTITY,
  SDE_CACHE_TAG,
  SDE_INSTALLED_RELEASE,
  SDE_STATUS,
  SDE_META_KEY_LATEST_PUBLISHED,
  SDE_META_KEY_VERSION,
  SDE_VERSION_CACHE_TAG,
} from './constants';
import { eveDataMeta } from './schema';
import type { AnyPgDb } from '@/lib/db-types';

export async function getSdeMetaValue(db: AnyPgDb, key: string): Promise<string | null> {
  const [row] = await db
    .select({ value: eveDataMeta.value })
    .from(eveDataMeta)
    .where(eq(eveDataMeta.key, key))
    .limit(1);
  return row?.value ?? null;
}

/**
 * The SDE build LGI has ingested and when, plus the newest build CCP had
 * published when the cron last checked, so a reader can tell the two apart.
 */
export async function getCachedSdeVersion() {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG, SDE_VERSION_CACHE_TAG);
  return withColdStartRetry(() => readSdeVersion(db));
}

export async function readSdeVersion(database: AnyPgDb) {
  const rows = await database.select().from(eveDataMeta).where(inArray(eveDataMeta.key, [
    SDE_META_KEY_VERSION, SDE_META_KEY_LATEST_PUBLISHED, SDE_INSTALLED_RELEASE, SDE_ASSET_IDENTITY, SDE_STATUS,
  ]));
  const meta = new Map(rows.map(row => [row.key, row]));
  const ingested = meta.get(SDE_META_KEY_VERSION);
  const status = meta.get(SDE_STATUS)?.value;
  return {
    version: ingested?.value ?? null,
    ingestedAt: ingested?.updatedAt ?? null,
    latestPublished: meta.get(SDE_META_KEY_LATEST_PUBLISHED)?.value ?? null,
    installedRelease: meta.get(SDE_INSTALLED_RELEASE)?.value,
    assetIdentity: meta.get(SDE_ASSET_IDENTITY)?.value,
    current: status === undefined ? undefined : status === 'current',
  };
}

export async function setSdeMetaValue(db: AnyPgDb, key: string, value: string): Promise<void> {
  await db
    .insert(eveDataMeta)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: eveDataMeta.key,
      set: { value, updatedAt: new Date() },
    });
}
