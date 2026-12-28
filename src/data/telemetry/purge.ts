import { db } from '@/db';
import { characterCacheContributor } from '@/platform/purge/contributors';
import { usageLogs } from './schema';

export const telemetryPurgeContributor = characterCacheContributor(db, {
  name: 'telemetry',
  tables: [{ table: usageLogs, characterId: usageLogs.characterId }],
  // Only the admin statistics are cached: totals that name no character and expire within minutes.
  cacheTags: () => [],
});
