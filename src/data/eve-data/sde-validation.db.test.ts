import { sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { validateSde } from './sde-validation';

const harness = await createDbTestHarness({
  schema: 'test_sde_validation',
  tables: [
    'eve_categories', 'eve_groups', 'eve_types', 'dgm_attribute_types', 'type_dogma',
    'industry_blueprints', 'blueprint_trees', 'blueprint_flat_materials',
    'industry_modifiers', 'industry_target_filters', 'industry_installation_types', 'industry_assembly_lines',
    'eve_regions', 'eve_constellations', 'eve_solar_systems', 'eve_system_jumps',
    'eve_station_operations', 'eve_npc_stations',
  ],
});

describe.skipIf(!harness.reachable)('isolated SDE validation', () => {
  beforeAll(async () => {
    const db = harness.sql;
    await db`INSERT INTO eve_categories (id, name, published) VALUES (1, 'Charge', true), (2, 'Other', true)`;
    await db`INSERT INTO eve_groups
        (id, category_id, name, use_base_price, anchored, anchorable, fittable_non_singleton, published)
        VALUES (1, 1, 'Missiles', false, false, false, false, true),
               (2, 2, 'Other', false, false, false, false, true)`;
    await db`INSERT INTO eve_types (id, group_id, name, published)
        VALUES (1, 1, 'Missile', false), (2, 2, 'Wormhole K162', true),
               (3, 2, 'Station', true), (4, 2, 'Cargo', true)`;
    await db`INSERT INTO dgm_attribute_types (id, name, published, stackable, high_is_good)
        VALUES (507, 'entityMissileTypeID', false, true, true)`;
    await db`INSERT INTO type_dogma VALUES (1, '{"114":50}'), (5, '{"507":1}'), (6, '{"507":4}')`;
    await db`INSERT INTO eve_regions VALUES (1, 'Region')`;
    await db`INSERT INTO eve_constellations VALUES (1, 1, 'Constellation')`;
    await db`INSERT INTO eve_solar_systems (id, constellation_id, region_id, name, wormhole_class_id)
        VALUES (1, 1, 1, 'A', 7), (2, 1, 1, 'B', 7), (3, 1, 1, 'J123456', 3)`;
    await db`INSERT INTO eve_system_jumps VALUES (1, 2), (2, 1)`;
    await db`INSERT INTO eve_station_operations VALUES (1, 'Industry')`;
    await db`INSERT INTO eve_npc_stations
        (id, solar_system_id, operation_id, type_id, owner_id, manufacturing_capable, research_capable, industry_capable)
        VALUES (1, 2, 1, 3, 4, true, true, true)`;
    await db`INSERT INTO industry_blueprints (blueprint_type_id, max_production_limit, activities)
        VALUES (1, 5, '{"manufacturing":{"materials":[{"typeID":34,"quantity":5}]}}')`;
    await db`INSERT INTO blueprint_trees (blueprint_type_id, tree_json, computed_at)
        VALUES (1, '[{"typeId":34,"quantity":5,"inputs":[]}]', now())`;
    await db`INSERT INTO blueprint_flat_materials VALUES (1, 34, 5)`;
  });

  it('allows unresolved station names and non-charge cargo references without Dogma', async () => {
    await expect(validateSde(harness.db)).resolves.toBeUndefined();
  });

  it.each([
    ['categories', sql`DELETE FROM eve_categories WHERE id = 1`],
    ['groups', sql`DELETE FROM eve_groups WHERE id = 1`],
    ['regions', sql`DELETE FROM eve_regions`],
    ['systems', sql`UPDATE eve_solar_systems SET region_id = 2`],
    ['wormholes', sql`DELETE FROM eve_types WHERE id = 2`],
    ['gates', sql`DELETE FROM eve_system_jumps WHERE from_system_id = 1`],
    ['stations', sql`DELETE FROM eve_station_operations`],
    ['filters', sql`INSERT INTO industry_modifiers VALUES (1, 'manufacturing', 'time', 2, 99, 1, 1, 1)`],
    ['installations', sql`INSERT INTO industry_installation_types VALUES (1, ARRAY[99])`],
    ['dogma', sql`UPDATE type_dogma SET attributes = '[]' WHERE type_id = 6`],
    ['missiles', sql`DELETE FROM type_dogma WHERE type_id = 1`],
    ['missiles', sql`DELETE FROM type_dogma WHERE type_id = 5`],
    ['missiles', sql`DELETE FROM dgm_attribute_types`],
    ['trees', sql`DELETE FROM blueprint_trees`],
    ['materials', sql`UPDATE blueprint_flat_materials SET blueprint_type_id = 99`],
    ['manufacturing calculation', sql`UPDATE blueprint_flat_materials SET total_quantity = 6`],
    ['manufacturing calculation', sql`UPDATE blueprint_trees SET tree_json = '[{"typeId":34,"quantity":6}]'`],
  ] as const)('rejects a broken candidate before publication (%s)', async (reason, corrupt) => {
    await expect(harness.db.transaction(async tx => {
      await tx.execute(corrupt);
      await validateSde(tx);
    })).rejects.toThrow(reason);
  });
});
