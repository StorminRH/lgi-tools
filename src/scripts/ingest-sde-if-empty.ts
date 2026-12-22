import './load-env';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { AtlasPreparationError } from '@/composition/pipelines/sde-publication';
import { bootstrapSde } from './sde-bootstrap';
import { ADVISORY_LOCKS, withAdvisoryLock } from '@/db/advisory-lock';
import { requireSoftFailLockClient, runScript } from './script-runtime';

const client = requireSoftFailLockClient(
  'Skipping SDE auto-ingest (DATABASE_URL is not set).',
  'Skipping SDE auto-ingest (build continues):',
);

async function main() {
  const db = drizzle(client);

  const [metaRow] = await db.execute<{ exists: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'eve_data_meta'
    ) AS exists
  `);
  if (!metaRow) throw new Error('eve_data_meta existence check returned no row');
  if (!metaRow.exists) {
    console.log('Skipping SDE auto-ingest (eve_data_meta does not exist; migration pending).');
    return;
  }

  const outcome = await withAdvisoryLock(client, ADVISORY_LOCKS.sdeIngest, () => bootstrapSde(db));
  if (outcome.busy) {
    console.log('Skipping SDE auto-ingest (advisory lock held — another ingest in flight).');
  } else {
    console.log(JSON.stringify(outcome.result, null, 2));
  }
}

runScript(main, { client, softFail: error => !(error instanceof AtlasPreparationError) });
