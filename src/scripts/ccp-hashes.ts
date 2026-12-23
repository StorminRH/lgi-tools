import './load-env';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { resolveLockConnectionUrl } from '@/db';
import { SDE_META_KEY_VERSION } from '@/data/eve-data/constants';
import { getSdeMetaValue } from '@/data/eve-data/meta';
import { listTrackedTypeIds } from '@/data/eve-data/queries';
import { readAdjacencyGraph, readSystemDirectory, readWormholeCodex } from '@/data/eve-data/universe-assets';
import type { PostgresJsDb } from '@/lib/db-types';
import { isLocalUrl } from '@/lib/url-safety';
import { createScriptClient, runScript } from './script-runtime';
import { SDE_SEED_TABLES } from './sde-seed-cache';

const url = resolveLockConnectionUrl();
if (!isLocalUrl(url, ['postgres:', 'postgresql:'])) throw new Error('Use a local PostgreSQL database.');
const client = createScriptClient(url, { max: 1 });

async function tableHash(db: PostgresJsDb, table: string) {
  // Station names are ESI enrichment. Keep the SDE operation names and all IDs.
  const omit = table === 'eve_npc_stations' ? 'name' : 'computed_at';
  // Sort fixed-width digests, preserving duplicates and PostgreSQL numeric precision.
  const [row] = await db.execute<{ count: number; hash: string }>(sql`
    SELECT count(*)::int AS count,
      encode(sha256(string_agg(digest, ''::bytea ORDER BY digest)), 'hex') AS hash
    FROM (
      SELECT sha256(convert_to((to_jsonb(t) - ${omit}::text)::text, 'UTF8')) AS digest
      FROM ${sql.identifier(table)} t
    ) rows
  `);
  if (!row?.count) throw new Error(`Missing baseline data in ${table}`);
  return `${table} ${row.count} ${row.hash}`;
}

function payloadHash(name: string, count: number, payload: unknown) {
  return `${name} ${count} ${createHash('sha256').update(JSON.stringify(payload)).digest('hex')}`;
}

async function snapshot(db: PostgresJsDb) {
  const lines = [`SDE ${await getSdeMetaValue(db, SDE_META_KEY_VERSION)}`];
  for (const table of [...SDE_SEED_TABLES, 'blueprint_trees', 'blueprint_flat_materials']) {
    if (table !== 'eve_data_meta') lines.push(await tableHash(db, table));
  }
  const { systems } = await readSystemDirectory(db);
  const { adjacency } = await readAdjacencyGraph(db);
  const { types, effects } = await readWormholeCodex(db);
  const ids = (await listTrackedTypeIds(db)).sort((a, b) => a - b);
  lines.push(
    payloadHash('systems', systems.length, { systems }),
    payloadHash('adjacency', adjacency.length, { adjacency }),
    payloadHash('wormholes', types.length + effects.length, { types, effects }),
    payloadHash('tracked_types', ids.length, ids),
  );
  return lines.join('\n');
}

async function main() {
  const report = await drizzle(client).transaction(snapshot, {
    isolationLevel: 'repeatable read', accessMode: 'read only',
  });
  console.log(report);
  const guide = await readFile('docs/ccp-regression.md', 'utf8');
  if (!guide.includes(`\n${report}\n`)) throw new Error('Build or content differs from docs/ccp-regression.md');
}

runScript(main, { client });
