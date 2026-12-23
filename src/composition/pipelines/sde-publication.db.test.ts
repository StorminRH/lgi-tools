import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import type { AnyPgDb } from '@/lib/db-types';
import {
  SDE_BLOCKED_FINGERPRINT, SDE_GENERATION, SDE_INSTALLED_RELEASE, SDE_META_KEY_FINGERPRINT,
  SDE_META_KEY_TREE_HASH, SDE_META_KEY_VERSION, SDE_PREVIOUS_RELEASE,
  SDE_STATION_NAMES_CHECKED,
} from '@/data/eve-data/constants';
import { getSdeMetaValue } from '@/data/eve-data/meta';
import { AtlasPreparationError, ensurePlannerAssets, ensureSdeAssets, prepareCandidate, restoreCandidate } from './sde-publication';
import { isLockTimeout } from '@/data/eve-data/sde-failure';
import { recordSdeState } from '@/data/eve-data/sde-state';
import { SDE_REFERENCE_TABLES } from '@/data/eve-data/sde-tables';
import { validateSde } from '@/data/eve-data/sde-validation';
import { prepareBlueprints } from '@/features/industry-planner/prepared-blueprints';
import { ensureUniverseAssets, prepareUniverseAssets } from '@/data/eve-data/universe-assets';

// The validator and Atlas builders have their own full fixtures. Exercise
// publication with tiny real tables, even on CI's reference-only seed.
vi.mock('@/features/industry-planner/prepared-blueprints', () => ({
  prepareBlueprints: vi.fn(async (tx: AnyPgDb) => {
    await tx.execute(sql`
      INSERT INTO sde_universe_assets SELECT 'planner:search', value, '[]'::jsonb
      FROM eve_data_meta WHERE key = ${SDE_INSTALLED_RELEASE}
    `);
    return true;
  }),
}));
// Test files share one database, and an advisory lock covers all of it.
vi.mock('@/db/lock-keys', () => ({ ADVISORY_LOCKS: { sdeIngest: 918_273_703 } }));
vi.mock('@/data/eve-data/sde-validation', () => ({ validateSde: vi.fn() }));
vi.mock('@/data/eve-data/universe-assets', () => ({ prepareUniverseAssets: vi.fn(), ensureUniverseAssets: vi.fn() }));

const candidateTables = [
  ...SDE_REFERENCE_TABLES, 'blueprint_trees', 'blueprint_flat_materials',
  'eve_data_meta', 'sde_universe_assets',
];

async function liveChecksums(db: AnyPgDb) {
  const queries = candidateTables.map(name => sql`
    SELECT ${name}::text AS relation, count(*) AS rows,
      md5(string_agg(to_jsonb(t)::text, ',' ORDER BY to_jsonb(t)::text)) AS checksum
    FROM ${sql.identifier(name)} t
  `);
  return db.execute(sql`${sql.join(queries, sql` UNION ALL `)} ORDER BY relation`);
}

const harness = await createDbTestHarness({
  schema: 'test_sde_publication',
  tables: [...candidateTables, 'sde_rollback_data', 'market_history'],
  resetBetweenTests: 'delete',
});

const first = '20261217T111834Z';
const second = '20261218T111834Z';
const fingerprint = (release: string) => (release === first ? 'a' : 'b').repeat(64);

async function populate(tx: AnyPgDb, release: string) {
  for (const name of SDE_REFERENCE_TABLES) {
    const table = sql.identifier(name);
    await tx.execute(sql`INSERT INTO ${table} SELECT * FROM public.${table} ORDER BY 1 LIMIT 1`);
  }
  await tx.execute(sql`UPDATE eve_types SET id = 42, name = ${release}`);
  await tx.execute(sql`UPDATE eve_npc_stations SET industry_capable = true, name = NULL`);
  await tx.execute(sql`
    INSERT INTO blueprint_trees (blueprint_type_id, tree_json, computed_at)
    SELECT blueprint_type_id, jsonb_build_array(${release}::text), now() FROM industry_blueprints
  `);
  await tx.execute(sql`
    INSERT INTO blueprint_flat_materials
    SELECT blueprint_type_id, 42, ${release === first ? '9007199254740993' : '9'}::bigint FROM industry_blueprints
  `);
  await recordSdeState(tx, {
    [SDE_META_KEY_VERSION]: '3857798',
    [SDE_INSTALLED_RELEASE]: release,
    [SDE_META_KEY_TREE_HASH]: 'tree-' + release,
    [SDE_META_KEY_FINGERPRINT]: fingerprint(release),
  });
}

function install(tx: AnyPgDb) {
  return prepareCandidate(tx, () => populate(tx, second));
}

async function snapshot(db: AnyPgDb) {
  // Scalar subqueries enforce singleton fixtures and keep one statement
  // snapshot without planning a six-way Cartesian product on unanalyzed tables.
  const [row] = await db.execute(sql`
    SELECT (SELECT id FROM eve_types) AS id,
           (SELECT name FROM eve_types) AS name,
           (SELECT version FROM sde_universe_assets WHERE name = 'systems') AS version,
           (SELECT version FROM sde_universe_assets WHERE name = 'planner:search') AS planner,
           (SELECT payload FROM sde_universe_assets WHERE name = 'systems') AS payload,
           (SELECT tree_json FROM blueprint_trees) AS tree_json,
           (SELECT computed_at::text FROM blueprint_trees) AS computed_at,
           (SELECT total_quantity::text FROM blueprint_flat_materials) AS total_quantity,
           (SELECT name FROM eve_npc_stations) AS station,
           (SELECT average FROM market_history) AS average,
           (SELECT updated_at::text FROM eve_data_meta WHERE key = 'sde_version') AS imported,
           (SELECT jsonb_object_agg(key, value) FROM eve_data_meta
            WHERE key IN ('sde_installed_release', 'tree_resolver_hash', 'sde_table_fingerprint', 'other')) AS meta
  `);
  return row;
}

describe.skipIf(!harness.reachable)('SDE publication', () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    vi.mocked(prepareUniverseAssets).mockImplementation(async db => {
      await db.execute(sql`
        INSERT INTO sde_universe_assets
        SELECT 'systems', value, jsonb_build_object('release', value)
        FROM eve_data_meta WHERE key = ${SDE_INSTALLED_RELEASE}
      `);
    });
    const { db } = harness;
    await populate(db, first);
    await prepareUniverseAssets(db);
    await prepareBlueprints(db);
    await recordSdeState(db, { other: 'preserved' });
    await db.execute(sql`UPDATE eve_npc_stations SET name = 'Known station'`);
    await db.execute(sql`INSERT INTO market_history VALUES (42, '2026-01-01', 50, 60, 40, 100, 5)`);
  });

  it('commits each format upgrade once and keeps prior pages if the planner builder fails', async () => {
    const { db } = harness;
    const previous = await snapshot(db);
    vi.mocked(ensureUniverseAssets).mockImplementation(async tx => {
      await tx.execute(sql`UPDATE sde_universe_assets SET version = 'upgraded' WHERE name = 'systems'`);
      return true;
    });
    vi.mocked(prepareBlueprints).mockRejectedValueOnce(new Error('interrupted'));
    const error = silenceConsolePrefixes('error', ['[sde] planner preparation failed']);
    await expect(ensureSdeAssets(db)).resolves.toEqual({ universe: true, planner: false });
    error.mockRestore();
    expect(await snapshot(db)).toEqual({ ...previous, version: 'upgraded' });
    expect(await getSdeMetaValue(db, SDE_GENERATION)).toBe('1');

    vi.mocked(prepareBlueprints).mockResolvedValue(false);
    const geography = new Error('geography');
    vi.mocked(ensureUniverseAssets).mockRejectedValueOnce(new Error('payload', { cause: geography }));
    const failure = await ensureSdeAssets(db).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AtlasPreparationError);
    expect(failure).toMatchObject({ message: 'Atlas preparation failed', cause: geography });
    // Another run's long write is not a preparation failure, so the build goes on.
    vi.mocked(ensureUniverseAssets).mockImplementationOnce(async tx => {
      await tx.execute(sql`SET LOCAL lock_timeout = '50ms'`);
      await harness.withIsolatedSession(async client => {
        await client`SELECT pg_advisory_lock(918273799)`;
        await tx.execute(sql`SELECT pg_advisory_xact_lock(918273799)`);
      });
      return true;
    });
    const waited = await ensureSdeAssets(db).catch((error: unknown) => error);
    expect(isLockTimeout(waited)).toBe(true);
    expect(waited).not.toBeInstanceOf(AtlasPreparationError);
    vi.mocked(ensureUniverseAssets).mockResolvedValue(false);
    await expect(ensureSdeAssets(db)).resolves.toEqual({ universe: false, planner: false });
    expect(await getSdeMetaValue(db, SDE_GENERATION)).toBe('1');
    vi.mocked(prepareBlueprints).mockResolvedValueOnce(true);
    await expect(ensureSdeAssets(db)).resolves.toEqual({ universe: false, planner: true });
    expect(await getSdeMetaValue(db, SDE_GENERATION)).toBe('2');
  });

  it('removes the replaced release pages and rolls back partial pages when preparation fails', async () => {
    const { db } = harness;
    const error = silenceConsolePrefixes('error', ['[sde] planner preparation failed']);
    vi.mocked(prepareBlueprints).mockImplementationOnce(async tx => {
      await tx.execute(sql`INSERT INTO sde_universe_assets VALUES ('planner:42', 'partial', '{}'::jsonb)`);
      throw new Error('interrupted');
    });
    await db.transaction(install);
    expect(await ensurePlannerAssets(db)).toBe(false);
    error.mockRestore();
    expect(await snapshot(db)).toMatchObject({ name: second, version: second, planner: null });
    expect(await db.execute(sql`SELECT FROM sde_universe_assets WHERE name LIKE 'planner:%'`)).toHaveLength(0);
    expect(await getSdeMetaValue(db, SDE_GENERATION)).toBe('1');

    expect(await ensurePlannerAssets(db)).toBe(true);
    expect(await snapshot(db)).toMatchObject({ planner: second });
    expect(await getSdeMetaValue(db, SDE_GENERATION)).toBe('2');
  });

  it('stops planner preparation at its deadline, between steps or inside a slow statement', async () => {
    const { db } = harness;
    const before = await snapshot(db);
    const reasons: unknown[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation((_tag, reason) => { reasons.push(reason); });
    vi.mocked(prepareBlueprints).mockImplementation(async (tx, checkpoint) => {
      await tx.execute(sql`DELETE FROM sde_universe_assets WHERE name LIKE 'planner:%'`);
      await checkpoint?.();
      await tx.execute(sql`SELECT pg_sleep(5)`);
      return true;
    });
    expect(await ensurePlannerAssets(db, performance.now() - 1)).toBe(false);
    const start = performance.now();
    expect(await ensurePlannerAssets(db, start + 200)).toBe(false);
    expect(performance.now() - start).toBeLessThan(4_000);
    error.mockRestore();
    expect(reasons).toEqual([
      expect.objectContaining({ message: 'Planner preparation ran out of time' }),
      expect.objectContaining({ code: '57014' }),
    ]);
    expect(await snapshot(db)).toEqual(before);
    expect(await getSdeMetaValue(db, SDE_GENERATION)).toBeNull();
  });

  it('isolates preparation and drops the temporary relation at commit', async () => {
    const { db } = harness;
    const oid = await db.transaction(tx => prepareCandidate(tx, async () => {
      await populate(tx, second);
      expect(await snapshot(db)).toMatchObject({ name: first });
      const [candidate] = await tx.execute<{ oid: number }>(sql`
        SELECT 'eve_types'::regclass::oid AS oid WHERE to_regclass('market_history') IS NULL
      `);
      return candidate?.oid;
    }));
    expect(oid).toBeTruthy();
    expect(await db.execute(sql`SELECT FROM pg_class WHERE oid = ${oid}`)).toHaveLength(0);
  });

  it('rolls back partial preparation and removes every temporary table', async () => {
    const { db } = harness;
    const before = await liveChecksums(db);
    let oids: number[] = [];
    await expect(db.transaction(tx => prepareCandidate(tx, async () => {
      await tx.execute(sql`INSERT INTO eve_types SELECT * FROM public.eve_types LIMIT 1`);
      await recordSdeState(tx, { [SDE_META_KEY_VERSION]: 'partial' });
      const tables = await tx.execute<{ oid: number }>(sql`
        SELECT oid FROM pg_class WHERE relnamespace = pg_my_temp_schema() AND relkind = 'r'
      `);
      oids = tables.map(row => row.oid);
      throw new Error('Interrupted preparation');
    }))).rejects.toThrow('Interrupted preparation');
    expect(oids).toHaveLength(candidateTables.length);
    expect(await liveChecksums(db)).toEqual(before);
    const ids = sql.join(oids.map(id => sql`${id}`), sql`, `);
    expect(await db.execute(sql`SELECT FROM pg_class WHERE oid IN (${ids})`)).toHaveLength(0);
  });

  it('preserves concurrent snapshots and restores the original identity and derived data', async () => {
    const { db } = harness;
    const original = await snapshot(db);
    expect(original).toMatchObject({
      name: first, version: first, total_quantity: '9007199254740993', station: 'Known station', average: 50,
    });
    await db.transaction(async reader => {
      expect(await snapshot(reader)).toEqual(original);
      await db.transaction(async writer => {
        await writer.execute(sql`SET LOCAL lock_timeout = '1s'`);
        await install(writer);
        expect(await snapshot(db)).toEqual(original);
      });
      expect(await snapshot(reader)).toEqual(original);
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    expect(await snapshot(db)).toMatchObject({
      name: second, version: second, planner: null, tree_json: [second], total_quantity: '9', station: 'Known station', average: 50,
    });

    expect(await getSdeMetaValue(db, SDE_GENERATION)).toBe('1');
    expect(await getSdeMetaValue(db, SDE_PREVIOUS_RELEASE)).toBe(first);
    await recordSdeState(db, { [SDE_STATION_NAMES_CHECKED]: new Date().toISOString() });
    await db.transaction(restoreCandidate);
    expect(await snapshot(db)).toEqual({ ...original, planner: null });
    // The restored names predate that check, so the next run reads them back.
    expect(await getSdeMetaValue(db, SDE_STATION_NAMES_CHECKED)).toBe('');
    expect(await getSdeMetaValue(db, SDE_BLOCKED_FINGERPRINT)).toBe(fingerprint(second));
    expect(await getSdeMetaValue(db, SDE_GENERATION)).toBe('2');
    expect(await db.execute(sql`SELECT FROM sde_rollback_data`)).toHaveLength(0);
    await expect(db.transaction(restoreCandidate)).rejects.toThrow('No retained');
  });

  it.each(['zip', second])('restores the immediate predecessor after replacing %s', async release => {
    const { db } = harness;
    await db.transaction(tx => prepareCandidate(tx, async () => {
      await populate(tx, release);
      if (release === 'zip') await recordSdeState(tx, { [SDE_META_KEY_FINGERPRINT]: '' });
      await tx.execute(sql`UPDATE eve_types SET name = 'Before reimport'`);
    }));
    const previous = await snapshot(db);
    expect(previous).toMatchObject({ name: 'Before reimport', version: release });
    await db.transaction(install);
    expect(await getSdeMetaValue(db, SDE_PREVIOUS_RELEASE)).toBe(release);
    await db.transaction(restoreCandidate);
    expect(await snapshot(db)).toEqual(previous);
  });

  it('discards an older backup when repairing an incomplete installation', async () => {
    const { db } = harness;
    await db.transaction(install);
    await db.execute(sql`DELETE FROM blueprint_trees`);
    await db.transaction(install);
    expect(await getSdeMetaValue(db, SDE_PREVIOUS_RELEASE)).toBeNull();
    expect(await db.execute(sql`SELECT FROM sde_rollback_data`)).toHaveLength(0);
  });

  it.each(['incomplete', 'invalid', 'asset failure', 'foreign key', 'late failure'])(
    'keeps the active release and discards the candidate on %s', async stage => {
      const { db } = harness;
      const original = await snapshot(db);
      if (stage === 'invalid') vi.mocked(validateSde).mockRejectedValueOnce(new Error(stage));
      if (stage === 'asset failure') vi.mocked(prepareUniverseAssets).mockRejectedValueOnce(new Error(stage));
      await expect(db.transaction(async tx => {
        if (stage === 'foreign key') {
          await tx.execute(sql`ALTER TABLE market_history ADD FOREIGN KEY (type_id) REFERENCES eve_types(id) ON DELETE CASCADE`);
        }
        if (stage === 'incomplete') return prepareCandidate(tx, async () => undefined);
        await install(tx);
        if (stage === 'late failure') throw new Error(stage);
      })).rejects.toThrow(stage === 'incomplete' ? 'Incomplete SDE' : stage);
      expect(await snapshot(db)).toEqual(original);
      expect(await getSdeMetaValue(db, SDE_PREVIOUS_RELEASE)).toBeNull();
      expect(await getSdeMetaValue(db, SDE_GENERATION)).toBeNull();
    },
  );

  it('refuses a rollback whose saved identity no longer matches the retained release', async () => {
    const { db } = harness;
    await db.transaction(install);
    const active = await snapshot(db);
    await recordSdeState(db, { [SDE_PREVIOUS_RELEASE]: 'different' });
    await expect(db.transaction(restoreCandidate)).rejects.toThrow('identity mismatch');
    expect(await snapshot(db)).toEqual(active);
  });

  it('retains the backup and active release if rollback is interrupted', async () => {
    const { db } = harness;
    await db.transaction(install);
    const active = await snapshot(db);
    const generation = await getSdeMetaValue(db, SDE_GENERATION);
    await expect(db.transaction(async tx => {
      await restoreCandidate(tx);
      throw new Error('interrupted');
    })).rejects.toThrow('interrupted');
    expect(await snapshot(db)).toEqual(active);
    expect(await getSdeMetaValue(db, SDE_GENERATION)).toBe(generation);
    expect(await getSdeMetaValue(db, SDE_PREVIOUS_RELEASE)).toBe(first);
    expect(await getSdeMetaValue(db, SDE_BLOCKED_FINGERPRINT)).toBeNull();
  });
});
