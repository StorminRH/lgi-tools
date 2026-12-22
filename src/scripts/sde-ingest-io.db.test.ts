import { expect, test } from 'vitest';
import { SDE_META_KEY_FINGERPRINT, SDE_META_KEY_VERSION } from '@/data/eve-data/constants';
import { setSdeMetaValue } from '@/data/eve-data/meta';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { seedMatchesManifest } from './sde-ingest-io';
import { SDE_SEED_TABLES } from './sde-seed-cache';

const harness = await createDbTestHarness({
  schema: 'test_sde_sentinel_counts',
  tables: [...SDE_SEED_TABLES, 'blueprint_trees', 'blueprint_flat_materials'],
});

test.skipIf(!harness.reachable)('a restored seed needs the matching fingerprint and every raw dataset', async () => {
  const { db, sql } = harness;
  await setSdeMetaValue(db, SDE_META_KEY_VERSION, '3857798');
  const fingerprint = 'b'.repeat(64);
  const missing = 'industry_modifiers';
  for (const table of SDE_SEED_TABLES) {
    if (table === 'eve_data_meta' || table === missing) continue;
    await sql.unsafe(`INSERT INTO "${table}" SELECT * FROM public."${table}" LIMIT 1`);
  }
  expect(await seedMatchesManifest(db, fingerprint)).toBe(false);
  await setSdeMetaValue(db, SDE_META_KEY_FINGERPRINT, fingerprint);
  expect(await seedMatchesManifest(db, fingerprint)).toBe(false);
  await sql.unsafe(`INSERT INTO "${missing}" SELECT * FROM public."${missing}" LIMIT 1`);
  expect(await seedMatchesManifest(db, fingerprint)).toBe(true);
  expect(await seedMatchesManifest(db, 'c'.repeat(64))).toBe(false);
});
