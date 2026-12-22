import { sql } from 'drizzle-orm';
import type { AnyPgDb } from '@/lib/db-types';
import { InvalidSdeCandidate } from './sde-failure';
import { validateManufacturing } from './manufacturing-validation';
import { FAR_SIDE_WORMHOLE_CODE } from './wormhole-contract';

/**
 * LIKE copies indexes but not foreign keys. Check the candidate's edges
 * before touching the live relations. Unpublished types can be absent
 * from eve_types even when CCP supplies Dogma or a blueprint for them.
 */
export async function validateSde(db: AnyPgDb): Promise<void> {
  const [checks] = await db.execute<Record<string, boolean>>(sql`
    WITH missiles AS (
      SELECT DISTINCT (d.attributes ->> a.id::text)::int AS id
      FROM dgm_attribute_types a JOIN type_dogma d ON d.attributes ? a.id::text
      WHERE a.name = 'entityMissileTypeID' AND (d.attributes ->> a.id::text)::int > 0
    )
    SELECT
      NOT EXISTS (
        SELECT FROM eve_groups g LEFT JOIN eve_categories c ON c.id = g.category_id WHERE c.id IS NULL
      ) AS categories,
      NOT EXISTS (
        SELECT FROM eve_types t LEFT JOIN eve_groups g ON g.id = t.group_id WHERE g.id IS NULL
      ) AS groups,
      NOT EXISTS (
        SELECT FROM eve_constellations c LEFT JOIN eve_regions r ON r.id = c.region_id WHERE r.id IS NULL
      ) AS regions,
      NOT EXISTS (
        SELECT FROM eve_solar_systems s LEFT JOIN eve_constellations c ON c.id = s.constellation_id
        WHERE c.id IS NULL OR c.region_id <> s.region_id
      ) AS systems,
      EXISTS (SELECT FROM eve_solar_systems WHERE wormhole_class_id BETWEEN 1 AND 6)
        AND EXISTS (SELECT FROM eve_types WHERE name = ${'Wormhole ' + FAR_SIDE_WORMHOLE_CODE}) AS wormholes,
      NOT EXISTS (
        SELECT FROM eve_system_jumps j
        LEFT JOIN eve_solar_systems origin ON origin.id = j.from_system_id
        LEFT JOIN eve_solar_systems destination ON destination.id = j.to_system_id
        LEFT JOIN eve_system_jumps back ON back.from_system_id = j.to_system_id AND back.to_system_id = j.from_system_id
        WHERE origin.id IS NULL OR destination.id IS NULL OR j.from_system_id = j.to_system_id
           OR back.from_system_id IS NULL
      ) AS gates,
      NOT EXISTS (
        SELECT FROM eve_npc_stations s
        LEFT JOIN eve_solar_systems system ON system.id = s.solar_system_id
        LEFT JOIN eve_station_operations op ON op.id = s.operation_id
        LEFT JOIN eve_types t ON t.id = s.type_id
        WHERE system.id IS NULL OR op.id IS NULL OR t.id IS NULL
      ) AS stations,
      NOT EXISTS (
        SELECT FROM industry_modifiers i LEFT JOIN industry_target_filters f ON f.id = i.filter_id
        WHERE i.filter_id IS NOT NULL AND f.id IS NULL
      ) AS filters,
      NOT EXISTS (
        SELECT FROM industry_installation_types i CROSS JOIN LATERAL unnest(i.assembly_line_ids) line
        LEFT JOIN industry_assembly_lines l ON l.id = line WHERE l.id IS NULL
      ) AS installations,
      NOT EXISTS (
        SELECT FROM type_dogma WHERE jsonb_typeof(attributes) <> 'object'
      ) AS dogma,
      -- Some NPCs reference cargo via this attribute. Only charges need missile Dogma.
      (
        SELECT coalesce(bool_or(c.name = 'Charge') AND bool_and(
          t.id IS NOT NULL AND (c.name <> 'Charge' OR (d.type_id IS NOT NULL AND d.attributes <> '{}'::jsonb))
        ), false)
        FROM missiles m LEFT JOIN eve_types t ON t.id = m.id
        LEFT JOIN eve_groups g ON g.id = t.group_id
        LEFT JOIN eve_categories c ON c.id = g.category_id
        LEFT JOIN type_dogma d ON d.type_id = m.id
      ) AS missiles,
      NOT EXISTS (
        SELECT FROM industry_blueprints b FULL JOIN blueprint_trees t USING (blueprint_type_id)
        WHERE b.blueprint_type_id IS NULL OR t.blueprint_type_id IS NULL OR jsonb_typeof(t.tree_json) <> 'array'
      ) AS trees,
      NOT EXISTS (
        SELECT FROM blueprint_flat_materials f LEFT JOIN industry_blueprints b USING (blueprint_type_id)
        WHERE b.blueprint_type_id IS NULL OR f.total_quantity <= 0
      ) AS materials
  `);
  if (!checks) throw new Error('Missing SDE validation result');
  const broken = Object.keys(checks).filter(key => !checks[key]);
  if (broken.length) throw new InvalidSdeCandidate(broken.join(', '));
  await validateManufacturing(db);
}
